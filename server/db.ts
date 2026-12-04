import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AiAnalysisPayload,
  AiAnalysisRecord,
  AuthUser,
  DailySalesPoint,
  ProductInput,
  ProductRecord,
  ProductSalesSummary,
  SaleInput,
  SaleRecord,
  SalesAggregateStats,
} from '../shared/types.ts';
import { addDaysToDateString, getTodayDateString, round2, round3 } from './riskEngine.ts';

const rawDbPath = process.env.DB_PATH?.trim();
const configuredDbPath = rawDbPath
  ? rawDbPath === ':memory:'
    ? ':memory:'
    : path.resolve(rawDbPath)
  : path.resolve(process.cwd(), 'data', 'inventory.db');
if (configuredDbPath !== ':memory:') {
  fs.mkdirSync(path.dirname(configuredDbPath), { recursive: true });
}

const db = new Database(configuredDbPath);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (datetime('now')),
    description TEXT NOT NULL,
    backup_path TEXT
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    quantity REAL NOT NULL CHECK (quantity >= 0),
    unit TEXT NOT NULL DEFAULT 'packet',
    purchase_price REAL NOT NULL CHECK (purchase_price >= 0),
    selling_price REAL NOT NULL CHECK (selling_price >= 0),
    expiry_date TEXT NOT NULL,
    avg_daily_sales REAL NOT NULL CHECK (avg_daily_sales >= 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER,
    product_name TEXT NOT NULL,
    category TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'packet',
    quantity_sold REAL NOT NULL CHECK (quantity_sold > 0),
    unit_price REAL NOT NULL CHECK (unit_price >= 0),
    regular_unit_price REAL NOT NULL DEFAULT 0 CHECK (regular_unit_price >= 0),
    is_discounted INTEGER NOT NULL DEFAULT 0 CHECK (is_discounted IN (0, 1)),
    total_revenue REAL NOT NULL CHECK (total_revenue >= 0),
    sale_date TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reversed')),
    reversal_reason TEXT NOT NULL DEFAULT '',
    reversed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS ai_analyses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    generated_at TEXT NOT NULL DEFAULT (datetime('now')),
    product_count_analyzed INTEGER NOT NULL,
    total_risk_value REAL NOT NULL,
    data_fingerprint TEXT NOT NULL DEFAULT '',
    today_date TEXT NOT NULL DEFAULT '',
    analysis_json TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_products_expiry ON products(expiry_date);
  CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
  CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
  CREATE INDEX IF NOT EXISTS idx_sales_product_id ON sales(product_id);
`);

function ensureUnitColumns(): void {
  const productCols = db.prepare('PRAGMA table_info(products)').all() as { name: string }[];
  if (!productCols.some((c) => c.name === 'unit')) {
    db.exec("ALTER TABLE products ADD COLUMN unit TEXT NOT NULL DEFAULT 'packet'");
  }
  const saleCols = db.prepare('PRAGMA table_info(sales)').all() as { name: string }[];
  if (!saleCols.some((c) => c.name === 'unit')) {
    db.exec("ALTER TABLE sales ADD COLUMN unit TEXT NOT NULL DEFAULT 'packet'");
  }
}

export function createDatabaseBackup(label = 'manual'): string {
  if (configuredDbPath === ':memory:') {
    return ':memory:';
  }
  const backupDir = path.join(path.dirname(configuredDbPath), 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '-');
  const backupPath = path.join(backupDir, `inventory-${safeLabel}-${stamp}.db`);

  db.pragma('wal_checkpoint(TRUNCATE)');
  const escaped = backupPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  return backupPath;
}

const MIGRATION_001_ID = '001_sales_preserve_history_on_product_delete';
const MIGRATION_002_ID = '002_stage2_fractional_clearance_reversal_freshness';
const MIGRATION_003_ID = '003_stage3_auth_and_sessions';

function needsSalesForeignKeyMigration(): boolean {
  const fkList = db.prepare('PRAGMA foreign_key_list(sales)').all() as {
    from: string;
    table: string;
    on_delete: string;
  }[];
  const productCol = (db.prepare('PRAGMA table_info(sales)').all() as { name: string; notnull: number }[]).find(
    (c) => c.name === 'product_id',
  );
  const hasCascade = fkList.some((fk) => fk.from === 'product_id' && fk.on_delete.toUpperCase() !== 'SET NULL');
  const isNotNull = productCol?.notnull === 1;
  return hasCascade || isNotNull;
}

function needsStage2Migration(): boolean {
  const productCols = db.prepare('PRAGMA table_info(products)').all() as { name: string; type: string }[];
  const saleCols = db.prepare('PRAGMA table_info(sales)').all() as { name: string; type: string }[];
  const aiCols = db.prepare('PRAGMA table_info(ai_analyses)').all() as { name: string }[];

  const prodQtyCol = productCols.find((c) => c.name === 'quantity');
  const saleQtyCol = saleCols.find((c) => c.name === 'quantity_sold');
  const hasSaleStatus = saleCols.some((c) => c.name === 'status');
  const hasRegularPrice = saleCols.some((c) => c.name === 'regular_unit_price');
  const hasAiFingerprint = aiCols.some((c) => c.name === 'data_fingerprint');

  return (
    prodQtyCol?.type.toUpperCase() !== 'REAL' ||
    saleQtyCol?.type.toUpperCase() !== 'REAL' ||
    !hasSaleStatus ||
    !hasRegularPrice ||
    !hasAiFingerprint
  );
}

function runDatabaseMigrations(): void {
  ensureUnitColumns();

  if (needsSalesForeignKeyMigration()) {
    const backupPath = createDatabaseBackup('pre-001');
    const preStats = db.prepare('SELECT COUNT(*) AS cnt FROM sales').get() as { cnt: number };

    db.pragma('foreign_keys = OFF');
    try {
      const migrateTx = db.transaction(() => {
        db.exec('DROP TABLE IF EXISTS sales_migrated');
        db.exec(`
          CREATE TABLE sales_migrated (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_id INTEGER,
            product_name TEXT NOT NULL,
            category TEXT NOT NULL,
            unit TEXT NOT NULL DEFAULT 'packet',
            quantity_sold INTEGER NOT NULL CHECK (quantity_sold > 0),
            unit_price REAL NOT NULL CHECK (unit_price >= 0),
            total_revenue REAL NOT NULL CHECK (total_revenue >= 0),
            sale_date TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
          );
        `);

        db.exec(`
          INSERT INTO sales_migrated (
            id, product_id, product_name, category, unit,
            quantity_sold, unit_price, total_revenue, sale_date, notes, created_at
          )
          SELECT
            id, product_id, product_name, category, unit,
            quantity_sold, unit_price, total_revenue, sale_date, notes, created_at
          FROM sales;
        `);

        const postStats = db.prepare('SELECT COUNT(*) AS cnt FROM sales_migrated').get() as { cnt: number };
        if (postStats.cnt !== preStats.cnt) {
          throw new Error(`Migration 001 row count mismatch on sales (${postStats.cnt} vs ${preStats.cnt}).`);
        }

        db.exec('DROP TABLE sales');
        db.exec('ALTER TABLE sales_migrated RENAME TO sales');
        db.exec('CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date)');
        db.exec('CREATE INDEX IF NOT EXISTS idx_sales_product_id ON sales(product_id)');

        db.prepare(
          `INSERT OR REPLACE INTO schema_migrations (id, description, backup_path)
           VALUES (?, ?, ?)`,
        ).run(
          MIGRATION_001_ID,
          'Make sales.product_id nullable with ON DELETE SET NULL to preserve historical sales records',
          backupPath,
        );
      });

      migrateTx();
    } finally {
      db.pragma('foreign_keys = ON');
    }

    const fkErrors = db.prepare('PRAGMA foreign_key_check(sales)').all();
    if (fkErrors.length > 0) {
      throw new Error(`Foreign key check failed after migration 001: ${JSON.stringify(fkErrors)}`);
    }
  } else {
    db.prepare(
      `INSERT OR IGNORE INTO schema_migrations (id, description, backup_path)
       VALUES (?, ?, NULL)`,
    ).run(
      MIGRATION_001_ID,
      'Make sales.product_id nullable with ON DELETE SET NULL to preserve historical sales records',
    );
  }

  if (needsStage2Migration()) {
    const backupPath = createDatabaseBackup('pre-002');
    const preProdCount = (db.prepare('SELECT COUNT(*) AS cnt FROM products').get() as { cnt: number }).cnt;
    const preSaleCount = (db.prepare('SELECT COUNT(*) AS cnt FROM sales').get() as { cnt: number }).cnt;

    const saleCols = db.prepare('PRAGMA table_info(sales)').all() as { name: string }[];
    const aiCols = db.prepare('PRAGMA table_info(ai_analyses)').all() as { name: string }[];
    const hasRegular = saleCols.some((c) => c.name === 'regular_unit_price');
    const hasDiscounted = saleCols.some((c) => c.name === 'is_discounted');
    const hasStatus = saleCols.some((c) => c.name === 'status');
    const hasReason = saleCols.some((c) => c.name === 'reversal_reason');
    const hasReversedAt = saleCols.some((c) => c.name === 'reversed_at');

    db.pragma('foreign_keys = OFF');
    try {
      const migrate002Tx = db.transaction(() => {
        db.exec('DROP TABLE IF EXISTS products_migrated');
        db.exec(`
          CREATE TABLE products_migrated (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            quantity REAL NOT NULL CHECK (quantity >= 0),
            unit TEXT NOT NULL DEFAULT 'packet',
            purchase_price REAL NOT NULL CHECK (purchase_price >= 0),
            selling_price REAL NOT NULL CHECK (selling_price >= 0),
            expiry_date TEXT NOT NULL,
            avg_daily_sales REAL NOT NULL CHECK (avg_daily_sales >= 0),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
        `);

        db.exec(`
          INSERT INTO products_migrated (
            id, name, category, quantity, unit, purchase_price, selling_price,
            expiry_date, avg_daily_sales, created_at, updated_at
          )
          SELECT
            id, name, category, quantity, unit, purchase_price, selling_price,
            expiry_date, avg_daily_sales, created_at, updated_at
          FROM products;
        `);

        const postProdCount = (
          db.prepare('SELECT COUNT(*) AS cnt FROM products_migrated').get() as { cnt: number }
        ).cnt;
        if (postProdCount !== preProdCount) {
          throw new Error(`Migration 002 row count mismatch on products (${postProdCount} vs ${preProdCount}).`);
        }

        db.exec('DROP TABLE products');
        db.exec('ALTER TABLE products_migrated RENAME TO products');
        db.exec('CREATE INDEX IF NOT EXISTS idx_products_expiry ON products(expiry_date)');
        db.exec('CREATE INDEX IF NOT EXISTS idx_products_category ON products(category)');

        db.exec('DROP TABLE IF EXISTS sales_migrated_s2');
        db.exec(`
          CREATE TABLE sales_migrated_s2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_id INTEGER,
            product_name TEXT NOT NULL,
            category TEXT NOT NULL,
            unit TEXT NOT NULL DEFAULT 'packet',
            quantity_sold REAL NOT NULL CHECK (quantity_sold > 0),
            unit_price REAL NOT NULL CHECK (unit_price >= 0),
            regular_unit_price REAL NOT NULL DEFAULT 0 CHECK (regular_unit_price >= 0),
            is_discounted INTEGER NOT NULL DEFAULT 0 CHECK (is_discounted IN (0, 1)),
            total_revenue REAL NOT NULL CHECK (total_revenue >= 0),
            sale_date TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reversed')),
            reversal_reason TEXT NOT NULL DEFAULT '',
            reversed_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
          );
        `);

        db.exec(`
          INSERT INTO sales_migrated_s2 (
            id, product_id, product_name, category, unit, quantity_sold,
            unit_price, regular_unit_price, is_discounted, total_revenue,
            sale_date, notes, status, reversal_reason, reversed_at, created_at
          )
          SELECT
            id, product_id, product_name, category, unit, quantity_sold,
            unit_price,
            ${hasRegular ? 'regular_unit_price' : 'unit_price'},
            ${hasDiscounted ? 'is_discounted' : '0'},
            total_revenue,
            sale_date, notes,
            ${hasStatus ? 'status' : "'active'"},
            ${hasReason ? 'reversal_reason' : "''"},
            ${hasReversedAt ? 'reversed_at' : 'NULL'},
            created_at
          FROM sales;
        `);

        const postSaleCount = (
          db.prepare('SELECT COUNT(*) AS cnt FROM sales_migrated_s2').get() as { cnt: number }
        ).cnt;
        if (postSaleCount !== preSaleCount) {
          throw new Error(`Migration 002 row count mismatch on sales (${postSaleCount} vs ${preSaleCount}).`);
        }

        db.exec('DROP TABLE sales');
        db.exec('ALTER TABLE sales_migrated_s2 RENAME TO sales');
        db.exec('CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date)');
        db.exec('CREATE INDEX IF NOT EXISTS idx_sales_product_id ON sales(product_id)');
        db.exec('CREATE INDEX IF NOT EXISTS idx_sales_status ON sales(status)');

        if (!aiCols.some((c) => c.name === 'data_fingerprint')) {
          db.exec("ALTER TABLE ai_analyses ADD COLUMN data_fingerprint TEXT NOT NULL DEFAULT ''");
        }
        if (!aiCols.some((c) => c.name === 'today_date')) {
          db.exec("ALTER TABLE ai_analyses ADD COLUMN today_date TEXT NOT NULL DEFAULT ''");
        }

        db.prepare(
          `INSERT OR REPLACE INTO schema_migrations (id, description, backup_path)
           VALUES (?, ?, ?)`,
        ).run(
          MIGRATION_002_ID,
          'Support REAL decimal quantities, clearance pricing metadata, sale void/reversal audit columns, and AI freshness fingerprinting',
          backupPath,
        );
      });

      migrate002Tx();
    } finally {
      db.pragma('foreign_keys = ON');
    }

    const fkErrors = db.prepare('PRAGMA foreign_key_check').all();
    if (fkErrors.length > 0) {
      throw new Error(`Foreign key check failed after migration 002: ${JSON.stringify(fkErrors)}`);
    }
  } else {
    db.exec('CREATE INDEX IF NOT EXISTS idx_sales_status ON sales(status)');
    db.prepare(
      `INSERT OR IGNORE INTO schema_migrations (id, description, backup_path)
       VALUES (?, ?, NULL)`,
    ).run(
      MIGRATION_002_ID,
      'Support REAL decimal quantities, clearance pricing metadata, sale void/reversal audit columns, and AI freshness fingerprinting',
    );
  }

  const usersTableExists = Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get(),
  );
  const sessionsTableExists = Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sessions'").get(),
  );

  if (!usersTableExists || !sessionsTableExists) {
    const backupPath = createDatabaseBackup('pre-003');
    const migrate003Tx = db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE COLLATE NOCASE,
          display_name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner')),
          password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          last_login_at TEXT
        );

        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          csrf_token TEXT NOT NULL,
          ip_address TEXT NOT NULL DEFAULT '',
          user_agent TEXT NOT NULL DEFAULT '',
          expires_at TEXT NOT NULL,
          revoked_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
      `);

      db.prepare(
        `INSERT OR REPLACE INTO schema_migrations (id, description, backup_path)
         VALUES (?, ?, ?)`,
      ).run(
        MIGRATION_003_ID,
        'Add single store-owner users table and server-side revocable sessions with CSRF tokens',
        backupPath,
      );
    });
    migrate003Tx();
  } else {
    db.prepare(
      `INSERT OR IGNORE INTO schema_migrations (id, description, backup_path)
       VALUES (?, ?, NULL)`,
    ).run(
      MIGRATION_003_ID,
      'Add single store-owner users table and server-side revocable sessions with CSRF tokens',
    );
  }
}

export function rollbackSalesMigration001(options?: { allowDropOrphans?: boolean }): { backupPath: string } {
  const orphanRow = db.prepare('SELECT COUNT(*) AS cnt FROM sales WHERE product_id IS NULL').get() as { cnt: number };
  if (orphanRow.cnt > 0 && !options?.allowDropOrphans) {
    throw new Error(
      `Cannot rollback migration 001 safely: ${orphanRow.cnt} historical sale(s) have NULL product_id. Restore from backup or pass allowDropOrphans: true.`,
    );
  }

  const backupPath = createDatabaseBackup('pre-rollback-001');
  db.pragma('foreign_keys = OFF');
  try {
    const rollbackTx = db.transaction(() => {
      db.exec('DROP TABLE IF EXISTS sales_rollback');
      db.exec(`
        CREATE TABLE sales_rollback (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          product_id INTEGER NOT NULL,
          product_name TEXT NOT NULL,
          category TEXT NOT NULL,
          unit TEXT NOT NULL DEFAULT 'packet',
          quantity_sold INTEGER NOT NULL CHECK (quantity_sold > 0),
          unit_price REAL NOT NULL CHECK (unit_price >= 0),
          total_revenue REAL NOT NULL CHECK (total_revenue >= 0),
          sale_date TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
        );
      `);
      db.exec(`
        INSERT INTO sales_rollback (
          id, product_id, product_name, category, unit,
          quantity_sold, unit_price, total_revenue, sale_date, notes, created_at
        )
        SELECT
          id, product_id, product_name, category, unit,
          quantity_sold, unit_price, total_revenue, sale_date, notes, created_at
        FROM sales
        WHERE product_id IS NOT NULL;
      `);
      db.exec('DROP TABLE sales');
      db.exec('ALTER TABLE sales_rollback RENAME TO sales');
      db.exec('CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_sales_product_id ON sales(product_id)');
      db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(MIGRATION_001_ID);
    });
    rollbackTx();
  } finally {
    db.pragma('foreign_keys = ON');
  }
  return { backupPath };
}

runDatabaseMigrations();

const LEGACY_US_DEMO_NAMES = [
  'Organic Whole Milk 1L',
  'Greek Yogurt Plain 500g',
  'Artisan Sourdough Loaf',
  'Fresh Strawberries 400g',
  'Baby Spinach Pre-Washed 250g',
  'Free-Range Chicken Breast 500g',
  'Cold-Pressed Orange Juice 1L',
  'Smoked Turkey Slices 200g',
  'Hass Avocados (4-Pack)',
  'Brioche Burger Buns (6-Pack)',
  'Cheddar Cheese Block 400g',
  'Extra Virgin Olive Oil 750ml',
];

function seedIndianGroceryInventoryIfNeeded(): void {
  const alreadySeeded = db.prepare('SELECT value FROM app_meta WHERE key = ?').get('indian_market_seeded_v1') as
    | { value: string }
    | undefined;
  if (alreadySeeded) {
    return;
  }

  const today = getTodayDateString();

  const indianSampleProducts: ProductInput[] = [
    // Dairy & Refrigerated
    {
      name: 'Amul Taaza Milk (500 ml)',
      category: 'Dairy & Refrigerated',
      quantity: 28,
      unit: 'packet',
      purchase_price: 25,
      selling_price: 29,
      expiry_date: addDaysToDateString(today, 2),
      avg_daily_sales: 9,
    },
    {
      name: 'Amul Butter (100 g)',
      category: 'Dairy & Refrigerated',
      quantity: 22,
      unit: 'packet',
      purchase_price: 52,
      selling_price: 60,
      expiry_date: addDaysToDateString(today, 18),
      avg_daily_sales: 3.5,
    },
    {
      name: 'Amul Paneer (200 g)',
      category: 'Dairy & Refrigerated',
      quantity: 16,
      unit: 'packet',
      purchase_price: 78,
      selling_price: 92,
      expiry_date: addDaysToDateString(today, 2),
      avg_daily_sales: 3,
    },
    {
      name: 'Mother Dairy Curd (400 g)',
      category: 'Dairy & Refrigerated',
      quantity: 24,
      unit: 'packet',
      purchase_price: 32,
      selling_price: 38,
      expiry_date: addDaysToDateString(today, 3),
      avg_daily_sales: 4.5,
    },
    {
      name: 'Nandini GoodLife Milk (500 ml)',
      category: 'Dairy & Refrigerated',
      quantity: 20,
      unit: 'packet',
      purchase_price: 26,
      selling_price: 30,
      expiry_date: addDaysToDateString(today, 12),
      avg_daily_sales: 5,
    },
    {
      name: 'Nandini Curd (500 g)',
      category: 'Dairy & Refrigerated',
      quantity: 14,
      unit: 'packet',
      purchase_price: 36,
      selling_price: 42,
      expiry_date: addDaysToDateString(today, -1),
      avg_daily_sales: 3,
    },

    // Fresh Produce
    {
      name: 'Tomatoes (Local)',
      category: 'Fresh Produce',
      quantity: 25,
      unit: 'kg',
      purchase_price: 28,
      selling_price: 40,
      expiry_date: addDaysToDateString(today, 2),
      avg_daily_sales: 6.5,
    },
    {
      name: 'Onions (Nashik Red)',
      category: 'Fresh Produce',
      quantity: 45,
      unit: 'kg',
      purchase_price: 32,
      selling_price: 44,
      expiry_date: addDaysToDateString(today, 14),
      avg_daily_sales: 8,
    },
    {
      name: 'Potatoes (Agra)',
      category: 'Fresh Produce',
      quantity: 50,
      unit: 'kg',
      purchase_price: 22,
      selling_price: 32,
      expiry_date: addDaysToDateString(today, 20),
      avg_daily_sales: 7,
    },
    {
      name: 'Bananas (Robusta)',
      category: 'Fresh Produce',
      quantity: 18,
      unit: 'dozen',
      purchase_price: 44,
      selling_price: 60,
      expiry_date: addDaysToDateString(today, 2),
      avg_daily_sales: 4,
    },
    {
      name: 'Apples (Shimla Kinnaur)',
      category: 'Fresh Produce',
      quantity: 15,
      unit: 'kg',
      purchase_price: 135,
      selling_price: 175,
      expiry_date: addDaysToDateString(today, 6),
      avg_daily_sales: 2,
    },
    {
      name: 'Spinach (Fresh Palak)',
      category: 'Fresh Produce',
      quantity: 20,
      unit: 'packet',
      purchase_price: 14,
      selling_price: 22,
      expiry_date: addDaysToDateString(today, 1),
      avg_daily_sales: 8,
    },
    {
      name: 'Coriander Leaves (Dhania)',
      category: 'Fresh Produce',
      quantity: 22,
      unit: 'packet',
      purchase_price: 8,
      selling_price: 15,
      expiry_date: addDaysToDateString(today, 1),
      avg_daily_sales: 9,
    },

    // Packaged Food & Snacks
    {
      name: 'Britannia Good Day Cashew (100 g)',
      category: 'Packaged Food & Snacks',
      quantity: 36,
      unit: 'packet',
      purchase_price: 21,
      selling_price: 25,
      expiry_date: addDaysToDateString(today, 75),
      avg_daily_sales: 4,
    },
    {
      name: 'Parle-G Gold Biscuits (100 g)',
      category: 'Packaged Food & Snacks',
      quantity: 60,
      unit: 'packet',
      purchase_price: 8,
      selling_price: 10,
      expiry_date: addDaysToDateString(today, 90),
      avg_daily_sales: 8,
    },
    {
      name: 'Sunfeast Dark Fantasy Choco Fills (75 g)',
      category: 'Packaged Food & Snacks',
      quantity: 24,
      unit: 'packet',
      purchase_price: 32,
      selling_price: 40,
      expiry_date: addDaysToDateString(today, 8),
      avg_daily_sales: 1.5,
    },
    {
      name: "Haldiram's Bhujia Sev (200 g)",
      category: 'Packaged Food & Snacks',
      quantity: 30,
      unit: 'packet',
      purchase_price: 46,
      selling_price: 55,
      expiry_date: addDaysToDateString(today, 45),
      avg_daily_sales: 2.5,
    },
    {
      name: "Lay's Classic Salted (50 g)",
      category: 'Packaged Food & Snacks',
      quantity: 40,
      unit: 'packet',
      purchase_price: 16,
      selling_price: 20,
      expiry_date: addDaysToDateString(today, 35),
      avg_daily_sales: 5,
    },
    {
      name: 'Maggi 2-Minute Noodles (70 g)',
      category: 'Packaged Food & Snacks',
      quantity: 65,
      unit: 'packet',
      purchase_price: 11.5,
      selling_price: 14,
      expiry_date: addDaysToDateString(today, 110),
      avg_daily_sales: 10,
    },
    {
      name: 'Bingo! Mad Angles Achaari Masti (72.5 g)',
      category: 'Packaged Food & Snacks',
      quantity: 28,
      unit: 'packet',
      purchase_price: 16,
      selling_price: 20,
      expiry_date: addDaysToDateString(today, 5),
      avg_daily_sales: 2,
    },

    // Staples & Grocery
    {
      name: 'Aashirvaad Shudh Chakki Atta (5 kg)',
      category: 'Staples & Grocery',
      quantity: 24,
      unit: 'packet',
      purchase_price: 235,
      selling_price: 275,
      expiry_date: addDaysToDateString(today, 60),
      avg_daily_sales: 2.5,
    },
    {
      name: 'Fortune Sunlite Sunflower Oil (1 litre)',
      category: 'Staples & Grocery',
      quantity: 30,
      unit: 'litre',
      purchase_price: 122,
      selling_price: 145,
      expiry_date: addDaysToDateString(today, 120),
      avg_daily_sales: 3,
    },
    {
      name: 'India Gate Basmati Rice Classic (1 kg)',
      category: 'Staples & Grocery',
      quantity: 26,
      unit: 'kg',
      purchase_price: 118,
      selling_price: 145,
      expiry_date: addDaysToDateString(today, 150),
      avg_daily_sales: 2,
    },
    {
      name: 'Tata Salt Iodised (1 kg)',
      category: 'Staples & Grocery',
      quantity: 45,
      unit: 'kg',
      purchase_price: 23,
      selling_price: 28,
      expiry_date: addDaysToDateString(today, 240),
      avg_daily_sales: 5,
    },
    {
      name: 'Tata Sampann Toor Dal (1 kg)',
      category: 'Staples & Grocery',
      quantity: 22,
      unit: 'kg',
      purchase_price: 148,
      selling_price: 179,
      expiry_date: addDaysToDateString(today, 95),
      avg_daily_sales: 1.8,
    },
    {
      name: 'Everest Turmeric Powder (200 g)',
      category: 'Staples & Grocery',
      quantity: 18,
      unit: 'packet',
      purchase_price: 58,
      selling_price: 72,
      expiry_date: addDaysToDateString(today, 10),
      avg_daily_sales: 0.8,
    },
    {
      name: 'MDH Chana Masala (100 g)',
      category: 'Staples & Grocery',
      quantity: 16,
      unit: 'packet',
      purchase_price: 66,
      selling_price: 82,
      expiry_date: addDaysToDateString(today, 6),
      avg_daily_sales: 0.5,
    },

    // Beverages
    {
      name: 'Real Fruit Power Mixed Fruit (1 litre)',
      category: 'Beverages',
      quantity: 22,
      unit: 'bottle',
      purchase_price: 95,
      selling_price: 120,
      expiry_date: addDaysToDateString(today, 4),
      avg_daily_sales: 2,
    },
    {
      name: 'Paper Boat Aam Panna (250 ml)',
      category: 'Beverages',
      quantity: 26,
      unit: 'packet',
      purchase_price: 22,
      selling_price: 30,
      expiry_date: addDaysToDateString(today, 5),
      avg_daily_sales: 2.5,
    },
    {
      name: 'Bisleri Mineral Water (1 litre)',
      category: 'Beverages',
      quantity: 48,
      unit: 'bottle',
      purchase_price: 14,
      selling_price: 20,
      expiry_date: addDaysToDateString(today, 180),
      avg_daily_sales: 8,
    },
    {
      name: 'Coca-Cola (750 ml)',
      category: 'Beverages',
      quantity: 32,
      unit: 'bottle',
      purchase_price: 34,
      selling_price: 40,
      expiry_date: addDaysToDateString(today, 40),
      avg_daily_sales: 4,
    },
    {
      name: 'Thums Up (750 ml)',
      category: 'Beverages',
      quantity: 28,
      unit: 'bottle',
      purchase_price: 34,
      selling_price: 40,
      expiry_date: addDaysToDateString(today, 42),
      avg_daily_sales: 3.5,
    },
  ];

  const tx = db.transaction(() => {
    const existingRows = db.prepare('SELECT id, name FROM products').all() as { id: number; name: string }[];
    const legacyNameSet = new Set(LEGACY_US_DEMO_NAMES);
    const userEnteredNames = new Set(
      existingRows.filter((r) => !legacyNameSet.has(r.name)).map((r) => r.name.toLowerCase()),
    );

    // Remove only legacy US demo products (cascade deletes their demo sales) without touching user-entered products
    const deleteLegacyStmt = db.prepare('DELETE FROM products WHERE name = ?');
    for (const legacyName of LEGACY_US_DEMO_NAMES) {
      deleteLegacyStmt.run(legacyName);
    }

    // Clear stale legacy AI analysis if it referenced US demo items
    const latestAi = db.prepare('SELECT id, analysis_json FROM ai_analyses ORDER BY id DESC LIMIT 1').get() as
      | { id: number; analysis_json: string }
      | undefined;
    if (latestAi && LEGACY_US_DEMO_NAMES.some((n) => latestAi.analysis_json.includes(n))) {
      db.prepare('DELETE FROM ai_analyses WHERE id = ?').run(latestAi.id);
    }

    const insertProductStmt = db.prepare(`
      INSERT INTO products (name, category, quantity, unit, purchase_price, selling_price, expiry_date, avg_daily_sales)
      VALUES (@name, @category, @quantity, @unit, @purchase_price, @selling_price, @expiry_date, @avg_daily_sales)
    `);

    const insertSaleStmt = db.prepare(`
      INSERT INTO sales (product_id, product_name, category, unit, quantity_sold, unit_price, regular_unit_price, is_discounted, total_revenue, sale_date, notes)
      VALUES (@product_id, @product_name, @category, @unit, @quantity_sold, @unit_price, @regular_unit_price, 0, @total_revenue, @sale_date, @notes)
    `);

    const insertedProducts: { id: number; item: ProductInput }[] = [];
    for (const item of indianSampleProducts) {
      if (userEnteredNames.has(item.name.toLowerCase())) {
        continue;
      }
      const info = insertProductStmt.run(item);
      insertedProducts.push({ id: Number(info.lastInsertRowid), item });
    }

    // Seed realistic historical Indian grocery sales matching daily demand rates
    const byName = new Map(insertedProducts.map((entry) => [entry.item.name, entry]));
    const sampleSalesSpec = [
      { name: 'Amul Taaza Milk (500 ml)', qty: 10, daysAgo: 4, notes: 'Morning dairy counter' },
      { name: 'Tomatoes (Local)', qty: 7, daysAgo: 4, notes: 'Morning vegetable crate' },
      { name: 'Maggi 2-Minute Noodles (70 g)', qty: 11, daysAgo: 3, notes: 'Evening snack rush' },
      { name: 'Aashirvaad Shudh Chakki Atta (5 kg)', qty: 3, daysAgo: 3, notes: 'Monthly household staple' },
      { name: 'Amul Taaza Milk (500 ml)', qty: 9, daysAgo: 2, notes: 'Regular milk sales' },
      { name: 'Onions (Nashik Red)', qty: 8, daysAgo: 2, notes: 'Regular loose produce' },
      { name: 'Parle-G Gold Biscuits (100 g)', qty: 9, daysAgo: 2, notes: 'Tea-time counter sales' },
      { name: 'Fortune Sunlite Sunflower Oil (1 litre)', qty: 3, daysAgo: 1, notes: 'Grocery billing' },
      { name: 'Mother Dairy Curd (400 g)', qty: 5, daysAgo: 1, notes: 'Chiller dairy sales' },
      { name: 'Bananas (Robusta)', qty: 4, daysAgo: 1, notes: 'Fresh fruit counter' },
      { name: 'Amul Paneer (200 g)', qty: 3, daysAgo: 0, notes: 'Today paneer off-take' },
      { name: 'Spinach (Fresh Palak)', qty: 8, daysAgo: 0, notes: 'Today morning greens' },
      { name: 'Bisleri Mineral Water (1 litre)', qty: 9, daysAgo: 0, notes: 'Walk-in beverage sales' },
      { name: 'Tata Salt Iodised (1 kg)', qty: 5, daysAgo: 0, notes: 'Regular daily staple' },
    ];

    for (const spec of sampleSalesSpec) {
      const target = byName.get(spec.name);
      if (!target) continue;
      const unitPrice = round2(target.item.selling_price);
      insertSaleStmt.run({
        product_id: target.id,
        product_name: target.item.name,
        category: target.item.category,
        unit: target.item.unit,
        quantity_sold: spec.qty,
        unit_price: unitPrice,
        regular_unit_price: unitPrice,
        total_revenue: round2(spec.qty * unitPrice),
        sale_date: addDaysToDateString(today, -spec.daysAgo),
        notes: spec.notes,
      });
    }

    db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run('seeded_initial_data', '1');
    db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run('indian_market_seeded_v1', '1');
  });

  tx();
}

seedIndianGroceryInventoryIfNeeded();

export function listProducts(): ProductRecord[] {
  return db
    .prepare(
      `SELECT id, name, category, quantity, unit, purchase_price, selling_price, expiry_date, avg_daily_sales, created_at, updated_at
       FROM products
       ORDER BY expiry_date ASC, id ASC`,
    )
    .all() as ProductRecord[];
}

export function getProductById(id: number): ProductRecord | undefined {
  return db
    .prepare(
      `SELECT id, name, category, quantity, unit, purchase_price, selling_price, expiry_date, avg_daily_sales, created_at, updated_at
       FROM products
       WHERE id = ?`,
    )
    .get(id) as ProductRecord | undefined;
}

function touchDataChangeTimestamp(): void {
  db.prepare(
    `INSERT OR REPLACE INTO app_meta (key, value)
     VALUES ('last_data_change_at', datetime('now'))`,
  ).run();
}

export function getLastDataChangeAt(): string | null {
  const row = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get('last_data_change_at') as { value: string } | undefined;
  return row?.value ?? null;
}

export function computeInventoryDataFingerprint(todayDate: string = getTodayDateString()): string {
  const products = db
    .prepare(
      `SELECT id, name, category, quantity, unit, purchase_price, selling_price, expiry_date, avg_daily_sales
       FROM products
       ORDER BY id ASC`,
    )
    .all() as {
    id: number;
    name: string;
    category: string;
    quantity: number;
    unit: string;
    purchase_price: number;
    selling_price: number;
    expiry_date: string;
    avg_daily_sales: number;
  }[];

  const activeSalesTotals = db
    .prepare(
      `SELECT
         COALESCE(CAST(product_id AS TEXT), 'deleted:' || product_name) AS key,
         COALESCE(SUM(quantity_sold), 0) AS unitsSold,
         COALESCE(SUM(total_revenue), 0) AS revenueInr,
         COUNT(*) AS records
       FROM sales
       WHERE status = 'active'
       GROUP BY key
       ORDER BY key ASC`,
    )
    .all() as { key: string; unitsSold: number; revenueInr: number; records: number }[];

  const normalizedPayload = {
    todayDate,
    products: products.map((p) => ({
      ...p,
      quantity: round3(p.quantity),
      purchase_price: round2(p.purchase_price),
      selling_price: round2(p.selling_price),
      avg_daily_sales: round3(p.avg_daily_sales),
    })),
    sales: activeSalesTotals.map((s) => ({
      ...s,
      unitsSold: round3(s.unitsSold),
      revenueInr: round2(s.revenueInr),
    })),
  };

  return crypto.createHash('sha256').update(JSON.stringify(normalizedPayload)).digest('hex');
}

export function createProduct(input: ProductInput): ProductRecord {
  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO products (name, category, quantity, unit, purchase_price, selling_price, expiry_date, avg_daily_sales)
         VALUES (@name, @category, @quantity, @unit, @purchase_price, @selling_price, @expiry_date, @avg_daily_sales)`,
      )
      .run(input);
    touchDataChangeTimestamp();
    return getProductById(Number(info.lastInsertRowid))!;
  });
  return tx();
}

export function updateProduct(id: number, input: ProductInput): ProductRecord | undefined {
  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `UPDATE products
         SET name = @name,
             category = @category,
             quantity = @quantity,
             unit = @unit,
             purchase_price = @purchase_price,
             selling_price = @selling_price,
             expiry_date = @expiry_date,
             avg_daily_sales = @avg_daily_sales,
             updated_at = datetime('now')
         WHERE id = @id`,
      )
      .run({ ...input, id });
    if (info.changes === 0) return undefined;
    touchDataChangeTimestamp();
    return getProductById(id);
  });
  return tx();
}

export function deleteProduct(id: number): boolean {
  const tx = db.transaction(() => {
    const info = db.prepare('DELETE FROM products WHERE id = ?').run(id);
    if (info.changes > 0) {
      touchDataChangeTimestamp();
      return true;
    }
    return false;
  });
  return tx();
}

export function insertProductsBatch(items: ProductInput[]): ProductRecord[] {
  const insertStmt = db.prepare(`
    INSERT INTO products (name, category, quantity, unit, purchase_price, selling_price, expiry_date, avg_daily_sales)
    VALUES (@name, @category, @quantity, @unit, @purchase_price, @selling_price, @expiry_date, @avg_daily_sales)
  `);

  const createdIds: number[] = [];
  const tx = db.transaction(() => {
    for (const item of items) {
      const info = insertStmt.run(item);
      createdIds.push(Number(info.lastInsertRowid));
    }
    if (createdIds.length > 0) {
      touchDataChangeTimestamp();
    }
  });
  tx();

  return createdIds.map((id) => getProductById(id)!).filter(Boolean);
}

const SALE_SELECT_COLUMNS = `
  id, product_id, product_name, category, unit, quantity_sold,
  unit_price, regular_unit_price, is_discounted, total_revenue,
  sale_date, notes, status, reversal_reason, reversed_at, created_at
`;

export function listSales(limit = 250): SaleRecord[] {
  return db
    .prepare(
      `SELECT ${SALE_SELECT_COLUMNS}
       FROM sales
       ORDER BY sale_date DESC, id DESC
       LIMIT ?`,
    )
    .all(limit) as SaleRecord[];
}

export function getSaleById(id: number): SaleRecord | undefined {
  return db
    .prepare(
      `SELECT ${SALE_SELECT_COLUMNS}
       FROM sales
       WHERE id = ?`,
    )
    .get(id) as SaleRecord | undefined;
}

export function getSalesAggregateStats(todayDate: string = getTodayDateString()): SalesAggregateStats {
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS totalRecords,
         COALESCE(SUM(CASE WHEN status = 'active' THEN quantity_sold ELSE 0 END), 0) AS totalUnitsSold,
         COALESCE(SUM(CASE WHEN status = 'active' THEN total_revenue ELSE 0 END), 0) AS totalRevenue,
         COALESCE(SUM(CASE WHEN status = 'active' AND sale_date = ? THEN quantity_sold ELSE 0 END), 0) AS todayUnits,
         COALESCE(SUM(CASE WHEN status = 'active' AND sale_date = ? THEN total_revenue ELSE 0 END), 0) AS todayRevenue,
         COALESCE(SUM(CASE WHEN status = 'reversed' THEN 1 ELSE 0 END), 0) AS reversedRecords
       FROM sales`,
    )
    .get(todayDate, todayDate) as {
    totalRecords: number;
    totalUnitsSold: number;
    totalRevenue: number;
    todayUnits: number;
    todayRevenue: number;
    reversedRecords: number;
  };

  return {
    totalRecords: row.totalRecords,
    totalUnitsSold: round3(row.totalUnitsSold),
    totalRevenue: round2(row.totalRevenue),
    todayUnits: round3(row.todayUnits),
    todayRevenue: round2(row.todayRevenue),
    reversedRecords: row.reversedRecords,
  };
}

export function getSevenDaySalesTrend(todayDate: string = getTodayDateString()): DailySalesPoint[] {
  const startDate = addDaysToDateString(todayDate, -6);
  const rows = db
    .prepare(
      `SELECT
         sale_date AS date,
         COALESCE(SUM(quantity_sold), 0) AS unitsSold,
         COALESCE(SUM(total_revenue), 0) AS revenue
       FROM sales
       WHERE status = 'active' AND sale_date >= ? AND sale_date <= ?
       GROUP BY sale_date
       ORDER BY sale_date ASC`,
    )
    .all(startDate, todayDate) as { date: string; unitsSold: number; revenue: number }[];

  const byDate = new Map<string, { unitsSold: number; revenue: number }>();
  for (let i = 6; i >= 0; i--) {
    byDate.set(addDaysToDateString(todayDate, -i), { unitsSold: 0, revenue: 0 });
  }
  for (const row of rows) {
    const slot = byDate.get(row.date);
    if (slot) {
      slot.unitsSold = round3(row.unitsSold);
      slot.revenue = round2(row.revenue);
    }
  }

  return Array.from(byDate.entries()).map(([date, val]) => ({
    date,
    unitsSold: val.unitsSold,
    revenue: val.revenue,
  }));
}

export function getProductSalesSummary(): ProductSalesSummary[] {
  const rows = db
    .prepare(
      `SELECT
         product_id AS productId,
         product_name AS productName,
         COALESCE(SUM(quantity_sold), 0) AS unitsSold,
         COALESCE(SUM(total_revenue), 0) AS revenueInr,
         COUNT(*) AS records
       FROM sales
       WHERE status = 'active'
       GROUP BY COALESCE(CAST(product_id AS TEXT), 'deleted:' || product_name), product_name
       ORDER BY unitsSold DESC, revenueInr DESC`,
    )
    .all() as ProductSalesSummary[];

  return rows.map((r) => ({
    ...r,
    unitsSold: round3(r.unitsSold),
    revenueInr: round2(r.revenueInr),
  }));
}

export function recordSaleTransaction(input: SaleInput): { sale: SaleRecord; updatedProduct: ProductRecord } {
  const tx = db.transaction(() => {
    const product = getProductById(input.product_id);
    if (!product) {
      throw new Error('PRODUCT_NOT_FOUND');
    }

    const qtySold = round3(input.quantity_sold);
    const currentQty = round3(product.quantity);
    if (qtySold <= 0) {
      throw new Error('INVALID_QUANTITY');
    }
    if (qtySold > currentQty) {
      throw new Error(`INSUFFICIENT_STOCK:${currentQty}`);
    }

    const regularPrice = round2(product.selling_price);
    const actualUnitPrice = input.unit_price !== undefined ? round2(input.unit_price) : regularPrice;
    if (actualUnitPrice <= 0) {
      throw new Error('INVALID_SALE_PRICE');
    }
    if (actualUnitPrice > regularPrice && !input.allow_above_regular_price) {
      throw new Error(`PRICE_EXCEEDS_REGULAR:${regularPrice}`);
    }

    const rawNewQuantity = round3(currentQty - qtySold);
    const newQuantity = rawNewQuantity < 0 ? 0 : rawNewQuantity;
    const totalRevenue = round2(qtySold * actualUnitPrice);
    const isDiscounted = actualUnitPrice < regularPrice ? 1 : 0;

    db.prepare(
      `UPDATE products
       SET quantity = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(newQuantity, product.id);

    const saleInfo = db
      .prepare(
        `INSERT INTO sales (
           product_id, product_name, category, unit, quantity_sold,
           unit_price, regular_unit_price, is_discounted, total_revenue,
           sale_date, notes, status, reversal_reason, reversed_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '', NULL)`,
      )
      .run(
        product.id,
        product.name,
        product.category,
        product.unit,
        qtySold,
        actualUnitPrice,
        regularPrice,
        isDiscounted,
        totalRevenue,
        input.sale_date,
        (input.notes ?? '').trim(),
      );

    touchDataChangeTimestamp();

    const sale = getSaleById(Number(saleInfo.lastInsertRowid))!;
    const updatedProduct = getProductById(product.id)!;
    return { sale, updatedProduct };
  });

  return tx();
}

export function reverseSaleTransaction(
  saleId: number,
  reason: string,
): { sale: SaleRecord; restoredProduct: ProductRecord | null } {
  const cleanReason = reason.trim().slice(0, 240);
  if (!cleanReason) {
    throw new Error('REVERSAL_REASON_REQUIRED');
  }

  const tx = db.transaction(() => {
    const existing = getSaleById(saleId);
    if (!existing) {
      throw new Error('SALE_NOT_FOUND');
    }
    if (existing.status === 'reversed') {
      throw new Error('SALE_ALREADY_REVERSED');
    }

    const updateSaleInfo = db
      .prepare(
        `UPDATE sales
         SET status = 'reversed',
             reversal_reason = ?,
             reversed_at = datetime('now')
         WHERE id = ? AND status = 'active'`,
      )
      .run(cleanReason, saleId);

    if (updateSaleInfo.changes !== 1) {
      throw new Error('SALE_ALREADY_REVERSED');
    }

    let restoredProduct: ProductRecord | null = null;
    if (existing.product_id !== null) {
      const product = getProductById(existing.product_id);
      if (product) {
        const restoredQty = round3(product.quantity + existing.quantity_sold);
        db.prepare(
          `UPDATE products
           SET quantity = ?, updated_at = datetime('now')
           WHERE id = ?`,
        ).run(restoredQty, product.id);
        restoredProduct = getProductById(product.id) ?? null;
      }
    }

    touchDataChangeTimestamp();

    const updatedSale = getSaleById(saleId)!;
    return { sale: updatedSale, restoredProduct };
  });

  return tx();
}

function hydrateAiAnalysisRow(
  row: {
    id: number;
    generated_at: string;
    product_count_analyzed: number;
    total_risk_value: number;
    data_fingerprint: string;
    today_date: string;
    analysis_json: string;
  },
  todayDate: string,
): AiAnalysisRecord {
  const currentFingerprint = computeInventoryDataFingerprint(todayDate);
  const lastDataChangeAt = getLastDataChangeAt();

  let isFresh = false;
  let staleReason: string | null = null;

  if (!row.data_fingerprint) {
    staleReason = 'Generated before freshness tracking was enabled. Regenerate to sync with live inventory.';
  } else if (row.data_fingerprint === currentFingerprint) {
    isFresh = true;
  } else if (row.today_date && row.today_date !== todayDate) {
    staleReason = `IST date changed (${row.today_date} → ${todayDate}) since this analysis was generated.`;
  } else {
    staleReason = 'Inventory stock, expiry dates, pricing, or sales records changed after this analysis was generated.';
  }

  return {
    id: row.id,
    generated_at: row.generated_at,
    product_count_analyzed: row.product_count_analyzed,
    total_risk_value: row.total_risk_value,
    data_fingerprint: row.data_fingerprint,
    today_date: row.today_date,
    isFresh,
    staleReason,
    lastDataChangeAt,
    analysis: JSON.parse(row.analysis_json) as AiAnalysisPayload,
  };
}

export function saveAiAnalysis(
  productCountAnalyzed: number,
  totalRiskValue: number,
  analysis: AiAnalysisPayload,
  dataFingerprint: string,
  todayDate: string,
): AiAnalysisRecord {
  const info = db
    .prepare(
      `INSERT INTO ai_analyses (product_count_analyzed, total_risk_value, data_fingerprint, today_date, analysis_json)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(productCountAnalyzed, totalRiskValue, dataFingerprint, todayDate, JSON.stringify(analysis));

  return getAiAnalysisById(Number(info.lastInsertRowid), todayDate)!;
}

export function getAiAnalysisById(
  id: number,
  todayDate: string = getTodayDateString(),
): AiAnalysisRecord | null {
  const row = db
    .prepare(
      `SELECT id, generated_at, product_count_analyzed, total_risk_value, data_fingerprint, today_date, analysis_json
       FROM ai_analyses
       WHERE id = ?`,
    )
    .get(id) as
    | {
        id: number;
        generated_at: string;
        product_count_analyzed: number;
        total_risk_value: number;
        data_fingerprint: string;
        today_date: string;
        analysis_json: string;
      }
    | undefined;

  if (!row) return null;
  return hydrateAiAnalysisRow(row, todayDate);
}

export function getLatestAiAnalysis(todayDate: string = getTodayDateString()): AiAnalysisRecord | null {
  const row = db
    .prepare(
      `SELECT id, generated_at, product_count_analyzed, total_risk_value, data_fingerprint, today_date, analysis_json
       FROM ai_analyses
       ORDER BY id DESC
       LIMIT 1`,
    )
    .get() as
    | {
        id: number;
        generated_at: string;
        product_count_analyzed: number;
        total_risk_value: number;
        data_fingerprint: string;
        today_date: string;
        analysis_json: string;
      }
    | undefined;

  if (!row) return null;
  return hydrateAiAnalysisRow(row, todayDate);
}

export interface UserWithSecretRow extends AuthUser {
  password_hash: string;
}

export function countUsers(): number {
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  return row.cnt;
}

export function getUserByUsername(username: string): UserWithSecretRow | undefined {
  return db
    .prepare(
      `SELECT id, username, display_name, role, password_hash, created_at, last_login_at
       FROM users
       WHERE username = ?`,
    )
    .get(username.trim()) as UserWithSecretRow | undefined;
}

export function getFirstOwnerUser(): UserWithSecretRow | undefined {
  return db
    .prepare(
      `SELECT id, username, display_name, role, password_hash, created_at, last_login_at
       FROM users
       ORDER BY id ASC
       LIMIT 1`,
    )
    .get() as UserWithSecretRow | undefined;
}

export function getUserById(id: number): AuthUser | undefined {
  return db
    .prepare(
      `SELECT id, username, display_name, role, created_at, last_login_at
       FROM users
       WHERE id = ?`,
    )
    .get(id) as AuthUser | undefined;
}

export function createOwnerUser(input: {
  username: string;
  displayName: string;
  passwordHash: string;
}): AuthUser {
  const tx = db.transaction(() => {
    const existing = countUsers();
    if (existing > 0) {
      throw new Error('OWNER_ALREADY_EXISTS');
    }
    const info = db
      .prepare(
        `INSERT INTO users (username, display_name, role, password_hash)
         VALUES (?, ?, 'owner', ?)`,
      )
      .run(input.username.trim(), input.displayName.trim(), input.passwordHash);
    return getUserById(Number(info.lastInsertRowid))!;
  });
  return tx();
}

export function updateOwnerPasswordHash(userId: number, passwordHash: string): void {
  db.prepare(
    `UPDATE users
     SET password_hash = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(passwordHash, userId);
}

export function updateUserLastLogin(userId: number): void {
  db.prepare(
    `UPDATE users
     SET last_login_at = datetime('now'), updated_at = datetime('now')
     WHERE id = ?`,
  ).run(userId);
}

export function createSessionRecord(input: {
  sessionId: string;
  userId: number;
  csrfToken: string;
  ipAddress: string;
  userAgent: string;
  expiresAtSql: string;
}): void {
  db.prepare(
    `INSERT INTO sessions (id, user_id, csrf_token, ip_address, user_agent, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    input.sessionId,
    input.userId,
    input.csrfToken,
    input.ipAddress.slice(0, 120),
    input.userAgent.slice(0, 240),
    input.expiresAtSql,
  );
}

export function getActiveSessionWithUser(sessionId: string): {
  sessionId: string;
  csrfToken: string;
  expiresAt: string;
  user: AuthUser;
} | null {
  const row = db
    .prepare(
      `SELECT
         s.id AS sessionId,
         s.csrf_token AS csrfToken,
         s.expires_at AS expiresAt,
         u.id AS userId,
         u.username AS username,
         u.display_name AS display_name,
         u.role AS role,
         u.created_at AS created_at,
         u.last_login_at AS last_login_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ?
         AND s.revoked_at IS NULL
         AND s.expires_at > datetime('now')`,
    )
    .get(sessionId) as
    | {
        sessionId: string;
        csrfToken: string;
        expiresAt: string;
        userId: number;
        username: string;
        display_name: string;
        role: 'owner';
        created_at: string;
        last_login_at: string | null;
      }
    | undefined;

  if (!row) return null;

  return {
    sessionId: row.sessionId,
    csrfToken: row.csrfToken,
    expiresAt: row.expiresAt,
    user: {
      id: row.userId,
      username: row.username,
      display_name: row.display_name,
      role: row.role,
      created_at: row.created_at,
      last_login_at: row.last_login_at,
    },
  };
}

export function revokeSessionRecord(sessionId: string): boolean {
  const info = db
    .prepare(
      `UPDATE sessions
       SET revoked_at = datetime('now')
       WHERE id = ? AND revoked_at IS NULL`,
    )
    .run(sessionId);
  return info.changes > 0;
}

export function pruneExpiredSessions(): void {
  db.prepare(
    `DELETE FROM sessions
     WHERE expires_at <= datetime('now', '-7 days')
        OR (revoked_at IS NOT NULL AND revoked_at <= datetime('now', '-7 days'))`,
  ).run();
}

export function pingDatabase(): boolean {
  const row = db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
  return row?.ok === 1;
}

export function closeDatabase(): void {
  if (!db.open) {
    return;
  }
  try {
    if (configuredDbPath !== ':memory:') {
      db.pragma('wal_checkpoint(TRUNCATE)');
    }
  } finally {
    db.close();
  }
}

