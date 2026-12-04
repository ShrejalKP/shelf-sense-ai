import {
  PRODUCT_UNITS,
  type CsvPreviewResponse,
  type CsvPreviewRow,
  type ProductInput,
  type SaleInput,
} from '../shared/types.ts';
import { addDaysToDateString, formatDateDDMMYYYY, getTodayDateString, round2, round3 } from './riskEngine.ts';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const IN_DATE_REGEX = /^(\d{2})[-/](\d{2})[-/](\d{4})$/;

function isValidYMD(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Accepts both YYYY-MM-DD and DD-MM-YYYY (or DD/MM/YYYY), returning canonical YYYY-MM-DD or null.
 */
export function normalizeToIsoDate(dateStr: string): string | null {
  const trimmed = dateStr.trim();
  if (ISO_DATE_REGEX.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    return isValidYMD(y, m, d) ? trimmed : null;
  }
  const match = IN_DATE_REGEX.exec(trimmed);
  if (match) {
    const d = Number(match[1]);
    const m = Number(match[2]);
    const y = Number(match[3]);
    if (isValidYMD(y, m, d)) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
}

function parseNumericInput(val: unknown): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₹,\s]/g, '').replace(/^Rs\.?/i, '');
    if (!cleaned) return Number.NaN;
    return Number(cleaned);
  }
  return Number.NaN;
}

const UNIT_ALIASES: Record<string, string> = {
  kg: 'kg',
  kgs: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  g: 'g',
  gm: 'g',
  gms: 'g',
  gram: 'g',
  grams: 'g',
  litre: 'litre',
  litres: 'litre',
  liter: 'litre',
  liters: 'litre',
  l: 'litre',
  ltr: 'litre',
  ml: 'ml',
  packet: 'packet',
  packets: 'packet',
  pkt: 'packet',
  pkts: 'packet',
  pack: 'packet',
  packs: 'packet',
  bottle: 'bottle',
  bottles: 'bottle',
  btl: 'bottle',
  piece: 'piece',
  pieces: 'piece',
  pc: 'piece',
  pcs: 'piece',
  dozen: 'dozen',
  dozens: 'dozen',
  dz: 'dozen',
};

function normalizeUnit(rawUnit: unknown): string {
  if (typeof rawUnit !== 'string' || !rawUnit.trim()) return 'packet';
  const lower = rawUnit.trim().toLowerCase();
  return UNIT_ALIASES[lower] ?? lower;
}

export function validateProductInput(body: unknown): {
  valid: boolean;
  errors: string[];
  data?: ProductInput;
} {
  if (!body || typeof body !== 'object') {
    return { valid: false, errors: ['Request body must be a JSON object.'] };
  }

  const raw = body as Record<string, unknown>;
  const errors: string[] = [];

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) {
    errors.push('Product name is required.');
  } else if (name.length > 120) {
    errors.push('Product name must be 120 characters or fewer.');
  }

  const category = typeof raw.category === 'string' ? raw.category.trim() : '';
  if (!category) {
    errors.push('Category is required.');
  } else if (category.length > 60) {
    errors.push('Category must be 60 characters or fewer.');
  }

  const unit = normalizeUnit(raw.unit);
  if (!unit || unit.length > 24) {
    errors.push(`Unit must be one of: ${PRODUCT_UNITS.join(', ')}.`);
  }

  const quantityNum = parseNumericInput(raw.quantity);
  if (
    raw.quantity === '' ||
    raw.quantity === null ||
    raw.quantity === undefined ||
    !Number.isFinite(quantityNum) ||
    quantityNum < 0
  ) {
    errors.push('Quantity must be a number >= 0.');
  }

  const purchasePrice = parseNumericInput(raw.purchase_price);
  if (
    raw.purchase_price === '' ||
    raw.purchase_price === null ||
    raw.purchase_price === undefined ||
    !Number.isFinite(purchasePrice) ||
    purchasePrice < 0
  ) {
    errors.push('Purchase price (₹) must be a number >= 0.');
  }

  const sellingPrice = parseNumericInput(raw.selling_price);
  if (
    raw.selling_price === '' ||
    raw.selling_price === null ||
    raw.selling_price === undefined ||
    !Number.isFinite(sellingPrice) ||
    sellingPrice < 0
  ) {
    errors.push('Selling price (₹) must be a number >= 0.');
  }

  const rawExpiry = typeof raw.expiry_date === 'string' ? raw.expiry_date.trim() : '';
  const normalizedExpiry = normalizeToIsoDate(rawExpiry);
  if (!normalizedExpiry) {
    errors.push('Expiry date must be a valid DD-MM-YYYY or YYYY-MM-DD date.');
  }

  const avgDailySales = parseNumericInput(raw.avg_daily_sales);
  if (
    raw.avg_daily_sales === '' ||
    raw.avg_daily_sales === null ||
    raw.avg_daily_sales === undefined ||
    !Number.isFinite(avgDailySales) ||
    avgDailySales < 0
  ) {
    errors.push('Average daily sales must be a number >= 0.');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    data: {
      name,
      category,
      quantity: round3(quantityNum),
      unit,
      purchase_price: round2(purchasePrice),
      selling_price: round2(sellingPrice),
      expiry_date: normalizedExpiry!,
      avg_daily_sales: round3(avgDailySales),
    },
  };
}

export function validateSaleInput(body: unknown): {
  valid: boolean;
  errors: string[];
  data?: SaleInput;
} {
  if (!body || typeof body !== 'object') {
    return { valid: false, errors: ['Request body must be a JSON object.'] };
  }

  const raw = body as Record<string, unknown>;
  const errors: string[] = [];

  const productId = Number(raw.product_id);
  if (!Number.isInteger(productId) || productId <= 0) {
    errors.push('A valid product must be selected.');
  }

  const quantitySold = parseNumericInput(raw.quantity_sold);
  if (!Number.isFinite(quantitySold) || round3(quantitySold) <= 0) {
    errors.push('Quantity sold must be a number greater than 0.');
  }

  let unitPrice: number | undefined;
  if (raw.unit_price !== undefined && raw.unit_price !== null && raw.unit_price !== '') {
    const parsedPrice = parseNumericInput(raw.unit_price);
    if (!Number.isFinite(parsedPrice) || round2(parsedPrice) <= 0) {
      errors.push('Sale price (₹) must be greater than 0.');
    } else {
      unitPrice = round2(parsedPrice);
    }
  }

  const allowAboveRegularPrice = Boolean(raw.allow_above_regular_price);

  const rawDate =
    typeof raw.sale_date === 'string' && raw.sale_date.trim()
      ? raw.sale_date.trim()
      : getTodayDateString();
  const normalizedSaleDate = normalizeToIsoDate(rawDate);
  if (!normalizedSaleDate) {
    errors.push('Sale date must be a valid DD-MM-YYYY or YYYY-MM-DD date.');
  }

  const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 240) : '';

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    data: {
      product_id: productId,
      quantity_sold: round3(quantitySold),
      unit_price: unitPrice,
      allow_above_regular_price: allowAboveRegularPrice,
      sale_date: normalizedSaleDate!,
      notes,
    },
  };
}

export function validateSaleReversalInput(body: unknown): {
  valid: boolean;
  errors: string[];
  reason?: string;
} {
  if (!body || typeof body !== 'object') {
    return { valid: false, errors: ['Request body must be a JSON object.'] };
  }
  const raw = body as Record<string, unknown>;
  const reason = typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 240) : '';
  if (!reason) {
    return { valid: false, errors: ['A reversal reason is required.'] };
  }
  return { valid: true, errors: [], reason };
}

const USERNAME_REGEX = /^[a-zA-Z0-9._@-]{3,50}$/;

export function validateSetupInput(body: unknown): {
  valid: boolean;
  errors: string[];
  data?: { username: string; displayName: string; password: string };
} {
  if (!body || typeof body !== 'object') {
    return { valid: false, errors: ['Request body must be a JSON object.'] };
  }
  const raw = body as Record<string, unknown>;
  const errors: string[] = [];

  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  const displayName =
    typeof raw.displayName === 'string' && raw.displayName.trim()
      ? raw.displayName.trim().slice(0, 80)
      : 'Store Owner';
  const password = typeof raw.password === 'string' ? raw.password : '';

  if (!USERNAME_REGEX.test(username)) {
    errors.push('Username must be 3–50 characters using letters, numbers, or . _ @ -');
  }
  if (password.length < 8 || password.length > 128) {
    errors.push('Password must be between 8 and 128 characters.');
  } else if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    errors.push('Password must include at least one letter and one number.');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }
  return { valid: true, errors: [], data: { username, displayName, password } };
}

export function validateLoginInput(body: unknown): {
  valid: boolean;
  errors: string[];
  data?: { username: string; password: string };
} {
  if (!body || typeof body !== 'object') {
    return { valid: false, errors: ['Request body must be a JSON object.'] };
  }
  const raw = body as Record<string, unknown>;
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  const password = typeof raw.password === 'string' ? raw.password : '';

  if (!username || username.length > 60 || !password || password.length > 128) {
    return { valid: false, errors: ['Valid username and password are required.'] };
  }

  return { valid: true, errors: [], data: { username, password } };
}

export function parseCsvMatrix(csvText: string): string[][] {
  const cleanText = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  currentRow.push(currentField.trim());
  if (currentRow.some((cell) => cell !== '')) {
    rows.push(currentRow);
  }

  return rows;
}

const HEADER_ALIASES: Record<string, keyof ProductInput> = {
  name: 'name',
  product_name: 'name',
  'product name': 'name',
  product: 'name',
  category: 'category',
  quantity: 'quantity',
  qty: 'quantity',
  stock: 'quantity',
  unit: 'unit',
  units: 'unit',
  uom: 'unit',
  purchase_price: 'purchase_price',
  'purchase price': 'purchase_price',
  'purchase price (inr)': 'purchase_price',
  cost_price: 'purchase_price',
  cost: 'purchase_price',
  selling_price: 'selling_price',
  'selling price': 'selling_price',
  'selling price (inr)': 'selling_price',
  price: 'selling_price',
  mrp: 'selling_price',
  retail_price: 'selling_price',
  expiry_date: 'expiry_date',
  'expiry date': 'expiry_date',
  expiration_date: 'expiry_date',
  avg_daily_sales: 'avg_daily_sales',
  'average daily sales': 'avg_daily_sales',
  daily_sales: 'avg_daily_sales',
};

export function previewCsvImport(csvText: string): CsvPreviewResponse {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) {
    return {
      totalRows: 0,
      validCount: 0,
      invalidCount: 1,
      rows: [
        {
          rowNumber: 1,
          valid: false,
          errors: ['CSV must include a header row and at least one product row.'],
          data: null,
          raw: {},
        },
      ],
    };
  }

  const rawHeaders = matrix[0];
  const canonicalHeaders = rawHeaders.map((h) => HEADER_ALIASES[h.toLowerCase().trim()] ?? null);

  const requiredFields: (keyof ProductInput)[] = [
    'name',
    'category',
    'quantity',
    'purchase_price',
    'selling_price',
    'expiry_date',
    'avg_daily_sales',
  ];

  const missingHeaders = requiredFields.filter((field) => !canonicalHeaders.includes(field));
  if (missingHeaders.length > 0) {
    return {
      totalRows: matrix.length - 1,
      validCount: 0,
      invalidCount: matrix.length - 1,
      rows: [
        {
          rowNumber: 1,
          valid: false,
          errors: [
            `Missing required CSV columns: ${missingHeaders.join(', ')}. Download the sample CSV for the expected format.`,
          ],
          data: null,
          raw: {},
        },
      ],
    };
  }

  const previewRows: CsvPreviewRow[] = [];
  const seenKeys = new Map<string, number>();
  let validCount = 0;
  let invalidCount = 0;

  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i];
    const mapped: Record<string, string> = {};
    rawHeaders.forEach((header, idx) => {
      const canonical = canonicalHeaders[idx];
      if (canonical) {
        mapped[canonical] = cells[idx] ?? '';
      } else {
        mapped[header] = cells[idx] ?? '';
      }
    });

    if (!mapped.unit) {
      mapped.unit = 'packet';
    }

    const validation = validateProductInput(mapped);
    if (validation.valid && validation.data) {
      const dedupeKey = `${validation.data.name.toLowerCase()}::${validation.data.expiry_date}`;
      const firstRowNum = seenKeys.get(dedupeKey);
      if (firstRowNum !== undefined) {
        invalidCount += 1;
        previewRows.push({
          rowNumber: i + 1,
          valid: false,
          errors: [
            `Duplicate entry in CSV: "${validation.data.name}" (${formatDateDDMMYYYY(validation.data.expiry_date)}) already appears on row #${firstRowNum}.`,
          ],
          data: null,
          raw: mapped,
        });
      } else {
        seenKeys.set(dedupeKey, i + 1);
        validCount += 1;
        previewRows.push({
          rowNumber: i + 1,
          valid: true,
          errors: [],
          data: validation.data,
          raw: mapped,
        });
      }
    } else {
      invalidCount += 1;
      previewRows.push({
        rowNumber: i + 1,
        valid: false,
        errors: validation.errors,
        data: null,
        raw: mapped,
      });
    }
  }

  return {
    totalRows: previewRows.length,
    validCount,
    invalidCount,
    rows: previewRows,
  };
}

export function getSampleCsvContent(): string {
  const today = getTodayDateString();
  const rows = [
    ['name', 'category', 'quantity', 'unit', 'purchase_price', 'selling_price', 'expiry_date', 'avg_daily_sales'],
    ['Amul Gold Milk (500 ml)', 'Dairy & Refrigerated', '24', 'packet', '29', '34', formatDateDDMMYYYY(addDaysToDateString(today, 2)), '8'],
    ['Mother Dairy Paneer (200 g)', 'Dairy & Refrigerated', '14', 'packet', '76', '90', formatDateDDMMYYYY(addDaysToDateString(today, 3)), '2.5'],
    ['Tomatoes (Hybrid)', 'Fresh Produce', '22', 'kg', '26', '38', formatDateDDMMYYYY(addDaysToDateString(today, 2)), '6'],
    ['Britannia Marie Gold (250 g)', 'Packaged Food & Snacks', '32', 'packet', '30', '36', formatDateDDMMYYYY(addDaysToDateString(today, 60)), '4'],
    ['Aashirvaad Atta (5 kg)', 'Staples & Grocery', '18', 'packet', '238', '278', formatDateDDMMYYYY(addDaysToDateString(today, 45)), '2'],
    ['Paper Boat Chilli Guava (250 ml)', 'Beverages', '20', 'packet', '22', '30', formatDateDDMMYYYY(addDaysToDateString(today, 4)), '2'],
  ];

  return rows
    .map((row) =>
      row
        .map((cell) => (cell.includes(',') || cell.includes('"') ? `"${cell.replace(/"/g, '""')}"` : cell))
        .join(','),
    )
    .join('\n');
}
