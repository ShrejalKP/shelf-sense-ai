import express from 'express';
import rateLimit from 'express-rate-limit';
import type { AuthStatusResponse, ProductInput, ReportSummary } from '../shared/types.ts';
import {
  clearSessionCookie,
  createAndAttachSession,
  hasEnvConfiguredAdmin,
  hashPassword,
  requireAuth,
  requireCsrf,
  resolveAuthenticatedSession,
  revokeRequestSession,
  verifyDummyPassword,
  verifyPassword,
  verifySameOriginOnAuth,
} from './auth.ts';
import {
  computeInventoryDataFingerprint,
  countUsers,
  createOwnerUser,
  createProduct,
  deleteProduct,
  getLatestAiAnalysis,
  getProductById,
  getProductSalesSummary,
  getSalesAggregateStats,
  getSevenDaySalesTrend,
  getUserByUsername,
  insertProductsBatch,
  listProducts,
  listSales,
  pingDatabase,
  recordSaleTransaction,
  reverseSaleTransaction,
  saveAiAnalysis,
  updateProduct,
  updateUserLastLogin,
} from './db.ts';
import {
  analyzeInventoryWithGemini,
  GeminiConfigError,
  hydrateAnalysisWithThreeLevelPricing,
} from './geminiService.ts';
import {
  analyzeProductRisk,
  buildDashboardSummary,
  getTodayDateString,
  round2,
} from './riskEngine.ts';
import {
  getSampleCsvContent,
  previewCsvImport,
  validateLoginInput,
  validateProductInput,
  validateSaleInput,
  validateSaleReversalInput,
  validateSetupInput,
} from './validation.ts';

export const apiRouter = express.Router();

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait 15 minutes and try again.' },
});

const setupRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many setup attempts. Please wait and try again.' },
});

const aiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'AI analysis rate limit reached. Please wait briefly before retrying.' },
});

export function healthCheckHandler(_req: express.Request, res: express.Response): void {
  try {
    const dbOk = pingDatabase();
    if (!dbOk) {
      res.status(503).json({ status: 'degraded', db: 'unavailable', timestamp: new Date().toISOString() });
      return;
    }
    res.json({
      status: 'ok',
      db: 'connected',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  } catch (err: unknown) {
    console.error('[ShelfSense Health Error]', err instanceof Error ? err.message : 'Database ping failed');
    res.status(503).json({ status: 'degraded', db: 'error', timestamp: new Date().toISOString() });
  }
}

apiRouter.get('/health', healthCheckHandler);

apiRouter.get('/auth/status', (req, res) => {
  const session = resolveAuthenticatedSession(req);
  const needsSetup = countUsers() === 0 && !hasEnvConfiguredAdmin();
  const payload: AuthStatusResponse = session
    ? {
        authenticated: true,
        needsSetup: false,
        user: session.user,
        csrfToken: session.csrfToken,
      }
    : {
        authenticated: false,
        needsSetup,
        user: null,
        csrfToken: null,
      };
  res.json(payload);
});

apiRouter.post('/auth/setup', setupRateLimiter, verifySameOriginOnAuth, async (req, res, next) => {
  try {
    if (hasEnvConfiguredAdmin() || countUsers() > 0) {
      res.status(403).json({
        error: 'Store owner account is already initialized. Public registration is disabled.',
      });
      return;
    }

    const validation = validateSetupInput(req.body);
    if (!validation.valid || !validation.data) {
      res.status(400).json({ error: validation.errors.join(' '), errors: validation.errors });
      return;
    }

    const passwordHash = await hashPassword(validation.data.password);
    const createdUser = createOwnerUser({
      username: validation.data.username,
      displayName: validation.data.displayName,
      passwordHash,
    });
    updateUserLastLogin(createdUser.id);
    const { csrfToken } = createAndAttachSession(req, res, createdUser.id);
    res.status(201).json({
      user: createdUser,
      csrfToken,
    });
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'OWNER_ALREADY_EXISTS') {
      res.status(403).json({
        error: 'Store owner account is already initialized. Public registration is disabled.',
      });
      return;
    }
    next(err);
  }
});

apiRouter.post('/auth/login', authRateLimiter, verifySameOriginOnAuth, async (req, res, next) => {
  try {
    if (countUsers() === 0) {
      res.status(403).json({
        error: 'Store owner account has not been initialized yet. Complete initial setup first.',
      });
      return;
    }

    const validation = validateLoginInput(req.body);
    if (!validation.valid || !validation.data) {
      res.status(400).json({ error: validation.errors.join(' '), errors: validation.errors });
      return;
    }

    const userRow = getUserByUsername(validation.data.username);
    if (!userRow) {
      await verifyDummyPassword(validation.data.password);
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    const passwordValid = await verifyPassword(validation.data.password, userRow.password_hash);
    if (!passwordValid) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    updateUserLastLogin(userRow.id);
    const { csrfToken } = createAndAttachSession(req, res, userRow.id);
    res.json({
      user: {
        id: userRow.id,
        username: userRow.username,
        display_name: userRow.display_name,
        role: userRow.role,
        created_at: userRow.created_at,
        last_login_at: userRow.last_login_at,
      },
      csrfToken,
    });
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/auth/logout', verifySameOriginOnAuth, (req, res) => {
  const session = resolveAuthenticatedSession(req);
  if (session) {
    req.authSession = session;
    req.authUser = session.user;
    requireCsrf(req, res, () => {
      revokeRequestSession(req);
      clearSessionCookie(req, res);
      res.json({ loggedOut: true });
    });
    return;
  }

  clearSessionCookie(req, res);
  res.json({ loggedOut: true });
});

// Require authenticated session and CSRF protection for all operational endpoints below
apiRouter.use(requireAuth);
apiRouter.use(requireCsrf);

apiRouter.get('/dashboard', (_req, res) => {
  const today = getTodayDateString();
  const products = listProducts();
  const recentSalesTrend = getSevenDaySalesTrend(today);
  const summary = buildDashboardSummary(products, recentSalesTrend, today);
  res.json(summary);
});

apiRouter.get('/products', (req, res) => {
  const today = getTodayDateString();
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const risk = typeof req.query.risk === 'string' ? req.query.risk.trim() : '';

  const allAnalyzed = listProducts().map((p) => analyzeProductRisk(p, today));
  const categories = Array.from(new Set(allAnalyzed.map((p) => p.category))).sort();

  const filtered = allAnalyzed.filter((p) => {
    if (search && !p.name.toLowerCase().includes(search) && !p.category.toLowerCase().includes(search)) {
      return false;
    }
    if (category && category !== 'All' && p.category !== category) {
      return false;
    }
    if (risk && risk !== 'All' && p.riskLevel !== risk) {
      return false;
    }
    return true;
  });

  res.json({
    products: filtered,
    categories,
    todayDate: today,
  });
});

apiRouter.get('/products/sample-csv', (_req, res) => {
  const csv = getSampleCsvContent();
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="sample-grocery-inventory.csv"');
  res.send(csv);
});

apiRouter.post('/products', (req, res) => {
  const validation = validateProductInput(req.body);
  if (!validation.valid || !validation.data) {
    res.status(400).json({ error: validation.errors.join(' '), errors: validation.errors });
    return;
  }

  const created = createProduct(validation.data);
  res.status(201).json(analyzeProductRisk(created));
});

apiRouter.put('/products/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }

  const validation = validateProductInput(req.body);
  if (!validation.valid || !validation.data) {
    res.status(400).json({ error: validation.errors.join(' '), errors: validation.errors });
    return;
  }

  const updated = updateProduct(id, validation.data);
  if (!updated) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  res.json(analyzeProductRisk(updated));
});

apiRouter.delete('/products/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }

  const deleted = deleteProduct(id);
  if (!deleted) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  res.json({ deleted: true, id });
});

apiRouter.post('/products/import-csv/preview', (req, res) => {
  const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
  if (!csvText.trim()) {
    res.status(400).json({ error: 'CSV content is empty.' });
    return;
  }

  const preview = previewCsvImport(csvText);
  res.json(preview);
});

apiRouter.post('/products/import-csv/commit', (req, res) => {
  const rowsInput = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (rowsInput.length === 0) {
    res.status(400).json({ error: 'No validated rows provided to import.' });
    return;
  }

  const validatedItems: ProductInput[] = [];
  for (let i = 0; i < rowsInput.length; i++) {
    const check = validateProductInput(rowsInput[i]);
    if (!check.valid || !check.data) {
      res.status(400).json({
        error: `Row ${i + 1} failed validation: ${check.errors.join(' ')}`,
      });
      return;
    }
    validatedItems.push(check.data);
  }

  const created = insertProductsBatch(validatedItems);
  res.status(201).json({
    importedCount: created.length,
    products: created.map((p) => analyzeProductRisk(p)),
  });
});

apiRouter.get('/sales', (_req, res) => {
  const today = getTodayDateString();
  const sales = listSales(250);
  const stats = getSalesAggregateStats(today);

  res.json({
    sales,
    stats,
  });
});

apiRouter.get('/sales/export-csv', (_req, res) => {
  const today = getTodayDateString();
  const sales = listSales(10000);

  const headers = [
    'Sale ID',
    'Sale Date (DD-MM-YYYY)',
    'Product Name',
    'Category',
    'Quantity Sold',
    'Unit',
    'Actual Sale Price (INR)',
    'Regular MRP (INR)',
    'Discounted Clearance',
    'Total Revenue (INR)',
    'Status',
    'Notes',
    'Reversal Reason',
    'Reversed At (UTC)',
  ];

  const escapeCsv = (val: string | number | null): string => {
    const s = val === null || val === undefined ? '' : String(val);
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const formatDateIn = (iso: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
  };

  const lines = [
    headers.join(','),
    ...sales.map((s) =>
      [
        s.id,
        formatDateIn(s.sale_date),
        s.product_name,
        s.category,
        s.quantity_sold,
        s.unit,
        s.unit_price.toFixed(2),
        s.regular_unit_price.toFixed(2),
        s.is_discounted === 1 ? 'Yes' : 'No',
        s.total_revenue.toFixed(2),
        s.status,
        s.notes,
        s.reversal_reason,
        s.reversed_at ?? '',
      ]
        .map(escapeCsv)
        .join(','),
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="shelfsense-sales-ledger-${formatDateIn(today)}.csv"`);
  res.send(lines.join('\n'));
});

apiRouter.post('/sales', (req, res) => {
  const validation = validateSaleInput(req.body);
  if (!validation.valid || !validation.data) {
    res.status(400).json({ error: validation.errors.join(' '), errors: validation.errors });
    return;
  }

  try {
    const { sale, updatedProduct } = recordSaleTransaction(validation.data);
    res.status(201).json({
      sale,
      updatedProduct: analyzeProductRisk(updatedProduct),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'PRODUCT_NOT_FOUND') {
      res.status(404).json({ error: 'Selected product was not found.' });
      return;
    }
    if (msg === 'INVALID_QUANTITY') {
      res.status(400).json({ error: 'Quantity sold must be greater than 0.' });
      return;
    }
    if (msg === 'INVALID_SALE_PRICE') {
      res.status(400).json({ error: 'Sale price (₹) must be greater than 0.' });
      return;
    }
    if (msg.startsWith('PRICE_EXCEEDS_REGULAR:')) {
      const reg = msg.split(':')[1] ?? '0';
      res.status(400).json({
        error: `Sale price cannot exceed the regular selling price (₹${reg}) unless explicitly authorized.`,
      });
      return;
    }
    if (msg.startsWith('INSUFFICIENT_STOCK:')) {
      const available = msg.split(':')[1] ?? '0';
      res.status(409).json({
        error: `Insufficient stock. Only ${available} unit(s) currently available.`,
      });
      return;
    }
    console.error('[ShelfSense Sales Error]', msg || 'Failed to record sale');
    res.status(500).json({ error: 'Failed to record sale.' });
  }
});

apiRouter.post('/sales/:id/reverse', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid sale ID.' });
    return;
  }

  const validation = validateSaleReversalInput(req.body);
  if (!validation.valid || !validation.reason) {
    res.status(400).json({ error: validation.errors.join(' '), errors: validation.errors });
    return;
  }

  try {
    const { sale, restoredProduct } = reverseSaleTransaction(id, validation.reason);
    res.json({
      sale,
      restoredProduct: restoredProduct ? analyzeProductRisk(restoredProduct) : null,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'SALE_NOT_FOUND') {
      res.status(404).json({ error: 'Sale transaction was not found.' });
      return;
    }
    if (msg === 'SALE_ALREADY_REVERSED') {
      res.status(409).json({ error: 'This sale has already been reversed and cannot be reversed twice.' });
      return;
    }
    if (msg === 'REVERSAL_REASON_REQUIRED') {
      res.status(400).json({ error: 'A reversal reason is required.' });
      return;
    }
    console.error('[ShelfSense Sales Reversal Error]', msg || 'Failed to reverse sale');
    res.status(500).json({ error: 'Failed to reverse sale.' });
  }
});

apiRouter.get('/ai/analysis', (_req, res) => {
  const today = getTodayDateString();
  const latest = getLatestAiAnalysis(today);
  if (!latest) {
    res.json({ analysis: null });
    return;
  }
  const products = listProducts().map((p) => analyzeProductRisk(p, today));
  res.json({
    analysis: {
      ...latest,
      analysis: hydrateAnalysisWithThreeLevelPricing(latest.analysis, products),
    },
  });
});

apiRouter.post('/ai/analyze', aiRateLimiter, async (_req, res) => {
  const today = getTodayDateString();
  const fingerprint = computeInventoryDataFingerprint(today);
  const products = listProducts().map((p) => analyzeProductRisk(p, today));
  const salesSummary = getProductSalesSummary();

  try {
    const analysisPayload = await analyzeInventoryWithGemini(products, salesSummary, today);
    const totalRiskValue = round2(products.reduce((sum, p) => sum + p.estimatedWasteValue, 0));
    const saved = saveAiAnalysis(
      products.filter((p) => p.quantity > 0).length,
      totalRiskValue,
      analysisPayload,
      fingerprint,
      today,
    );
    res.json({ analysis: saved });
  } catch (err: unknown) {
    if (err instanceof GeminiConfigError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    const rawMsg = err instanceof Error ? err.message : 'Unknown error';
    const safeMsg = rawMsg.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]').replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
    console.error('[ShelfSense AI Error]', safeMsg);
    res.status(500).json({ error: 'Failed to run Gemini analysis. Please try again shortly.' });
  }
});

apiRouter.get('/reports', (_req, res) => {
  const today = getTodayDateString();
  const products = listProducts();
  const recentSalesTrend = getSevenDaySalesTrend(today);
  const salesStats = getSalesAggregateStats(today);
  const dashboard = buildDashboardSummary(products, recentSalesTrend, today);
  const analyzed = products.map((p) => analyzeProductRisk(p, today));

  const highRiskProducts = analyzed
    .filter((p) => p.quantity > 0 && (p.riskLevel === 'Critical' || p.riskLevel === 'High'))
    .sort((a, b) => b.wasteRiskScore - a.wasteRiskScore || b.estimatedWasteValue - a.estimatedWasteValue);

  const allProductsAtRisk = analyzed
    .filter((p) => p.quantity > 0 && (p.predictedUnsoldUnits > 0 || p.wasteRiskScore >= 25))
    .sort((a, b) => b.wasteRiskScore - a.wasteRiskScore || b.estimatedWasteValue - a.estimatedWasteValue);

  const rawLatestAi = getLatestAiAnalysis(today);
  const report: ReportSummary = {
    generatedAt: new Date().toISOString(),
    todayDate: today,
    dailySummary: {
      totalProducts: dashboard.totalProducts,
      totalUnits: dashboard.totalQuantity,
      totalInventoryCostValue: dashboard.totalInventoryCostValue,
      totalInventoryRetailValue: dashboard.totalInventoryRetailValue,
      expiringSoonCount: dashboard.expiringSoonCount,
      expiredCount: dashboard.expiredCount,
      highRiskCount: dashboard.highRiskCount,
      estimatedWasteValueCost: dashboard.estimatedValueAtRisk,
      estimatedWasteValueRetail: dashboard.potentialLostRevenue,
      salesTodayUnits: salesStats.todayUnits,
      salesTodayRevenue: salesStats.todayRevenue,
    },
    highRiskProducts,
    allProductsAtRisk,
    latestAiAnalysis: rawLatestAi
      ? {
          ...rawLatestAi,
          analysis: hydrateAnalysisWithThreeLevelPricing(rawLatestAi.analysis, analyzed),
        }
      : null,
  };

  res.json(report);
});

apiRouter.get('/reports/export-csv', (_req, res) => {
  const today = getTodayDateString();
  const analyzed = listProducts()
    .map((p) => analyzeProductRisk(p, today))
    .sort((a, b) => b.wasteRiskScore - a.wasteRiskScore);

  const headers = [
    'ID',
    'Product Name',
    'Category',
    'Stock Qty',
    'Unit',
    'Purchase Price (INR)',
    'Selling Price (INR)',
    'Expiry Date (DD-MM-YYYY)',
    'Days Remaining',
    'Avg Daily Sales',
    'Expected Sales Before Expiry',
    'Predicted Unsold Units',
    'Estimated Waste Value INR (Cost)',
    'Waste Risk Score',
    'Risk Level',
    'Recommended Action',
  ];

  const escapeCsv = (val: string | number): string => {
    const s = String(val);
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const formatExpiryIn = (iso: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
  };

  const lines = [
    headers.join(','),
    ...analyzed.map((p) =>
      [
        p.id,
        p.name,
        p.category,
        p.quantity,
        p.unit,
        p.purchase_price.toFixed(2),
        p.selling_price.toFixed(2),
        formatExpiryIn(p.expiry_date),
        p.daysRemaining,
        p.avg_daily_sales,
        p.expectedSalesBeforeExpiry,
        p.predictedUnsoldUnits,
        p.estimatedWasteValue.toFixed(2),
        p.wasteRiskScore,
        p.riskLevel,
        p.deterministicAction,
      ]
        .map(escapeCsv)
        .join(','),
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="shelfsense-inventory-report-${formatExpiryIn(today)}.csv"`);
  res.send(lines.join('\n'));
});

// Touch getProductById import so TypeScript knows it's intentionally exported/used if needed
void getProductById;

apiRouter.use((_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});
