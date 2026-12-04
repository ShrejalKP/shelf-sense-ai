import type {
  CategoryBreakdown,
  DashboardSummary,
  DailySalesPoint,
  ExpiryBucket,
  ProductRecord,
  ProductWithRisk,
  RiskLevel,
  SaleRecord,
} from '../shared/types.ts';

export function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round1(n: number): number {
  return Math.round((n + Number.EPSILON) * 10) / 10;
}

export const IST_TIMEZONE = 'Asia/Kolkata';

export function getTodayDateString(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDaysToDateString(baseDateStr: string, days: number): string {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatDateDDMMYYYY(isoDateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDateStr.trim());
  if (!match) return isoDateStr;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

export function diffCalendarDays(targetDateStr: string, fromDateStr: string): number {
  const [ty, tm, td] = targetDateStr.split('-').map(Number);
  const [fy, fm, fd] = fromDateStr.split('-').map(Number);
  const targetMs = Date.UTC(ty, tm - 1, td);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  return Math.round((targetMs - fromMs) / 86_400_000);
}

function buildDeterministicAction(
  quantity: number,
  unit: string,
  daysRemaining: number,
  predictedUnsoldUnits: number,
  riskLevel: RiskLevel,
  avgDailySales: number,
): string {
  if (quantity <= 0) {
    return 'Out of stock. Reorder only based on verified daily store demand.';
  }
  if (daysRemaining < 0) {
    return 'Expired stock. Remove from shelf/chiller immediately, record shrinkage, and cut tomorrow’s indent.';
  }
  if (daysRemaining === 0 && predictedUnsoldUnits > 0) {
    return `Expires today (~${predictedUnsoldUnits} ${unit} unsold). Apply 30–50% same-day clearance markdown at billing counter.`;
  }
  if (riskLevel === 'Critical') {
    return `Urgent clearance (${daysRemaining}d left, ~${predictedUnsoldUnits} ${unit} unsold). Apply 20–35% markdown, move older stock to front (FIFO), and pause next order.`;
  }
  if (riskLevel === 'High') {
    return `Elevated waste risk (${daysRemaining}d left, ~${predictedUnsoldUnits} ${unit} unsold). Offer 10–20% discount or combo deal and reduce next supplier indent.`;
  }
  if (riskLevel === 'Medium') {
    if (avgDailySales === 0) {
      return 'Zero recorded daily sales velocity. Improve front-shelf visibility and hold fresh stock orders until current batch sells.';
    }
    return 'Monitor daily off-take closely and keep earlier-expiry packs at the front of the shelf (FIFO).';
  }
  return 'Healthy stock-to-expiry ratio. Continue regular FIFO rotation and standard supplier indent.';
}

export function analyzeProductRisk(
  product: ProductRecord,
  todayStr: string = getTodayDateString(),
): ProductWithRisk {
  const daysRemaining = diffCalendarDays(product.expiry_date, todayStr);
  const isExpired = daysRemaining < 0;
  const effectiveDays = Math.max(0, daysRemaining);
  const qty = Math.max(0, round3(product.quantity));

  const expectedSalesBeforeExpiry =
    qty <= 0 || isExpired
      ? 0
      : Math.min(qty, round3(product.avg_daily_sales * effectiveDays));

  const predictedUnsoldUnits =
    qty <= 0
      ? 0
      : isExpired
        ? qty
        : Math.max(0, round3(qty - expectedSalesBeforeExpiry));

  const estimatedWasteValue = round2(predictedUnsoldUnits * product.purchase_price);
  const potentialLostRevenue = round2(predictedUnsoldUnits * product.selling_price);
  const inventoryCostValue = round2(qty * product.purchase_price);
  const inventoryRetailValue = round2(qty * product.selling_price);
  const daysOfStockLeft =
    qty === 0 ? 0 : product.avg_daily_sales > 0 ? round1(qty / product.avg_daily_sales) : null;

  let wasteRiskScore = 0;
  if (qty > 0) {
    if (isExpired) {
      wasteRiskScore = 100;
    } else {
      const unsoldRatio = predictedUnsoldUnits / qty;
      const urgencyWeight =
        daysRemaining <= 1
          ? 1.0
          : daysRemaining <= 3
            ? 0.85
            : daysRemaining <= 5
              ? 0.7
              : daysRemaining <= 10
                ? 0.45
                : daysRemaining <= 20
                  ? 0.25
                  : 0.1;

      if (predictedUnsoldUnits > 0) {
        wasteRiskScore = Math.min(99, Math.max(15, Math.round(unsoldRatio * 55 + urgencyWeight * 45)));
      } else {
        const bufferRatio =
          product.avg_daily_sales > 0
            ? Math.min(1, qty / (product.avg_daily_sales * Math.max(1, daysRemaining)))
            : 0;
        wasteRiskScore = Math.min(45, Math.round(urgencyWeight * bufferRatio * 40));
      }
    }
  }

  let riskLevel: RiskLevel = 'Low';
  if (qty > 0) {
    if (isExpired || wasteRiskScore >= 75) {
      riskLevel = 'Critical';
    } else if (wasteRiskScore >= 50) {
      riskLevel = 'High';
    } else if (wasteRiskScore >= 25) {
      riskLevel = 'Medium';
    }
  }

  const expiringSoon = qty > 0 && !isExpired && daysRemaining <= 5;
  const deterministicAction = buildDeterministicAction(
    qty,
    product.unit || 'packet',
    daysRemaining,
    predictedUnsoldUnits,
    riskLevel,
    product.avg_daily_sales,
  );

  return {
    ...product,
    daysRemaining,
    isExpired,
    expiringSoon,
    expectedSalesBeforeExpiry,
    predictedUnsoldUnits,
    estimatedWasteValue,
    potentialLostRevenue,
    inventoryCostValue,
    inventoryRetailValue,
    daysOfStockLeft,
    wasteRiskScore,
    riskLevel,
    deterministicAction,
  };
}

function isDailySalesPointArray(
  input: SaleRecord[] | DailySalesPoint[],
): input is DailySalesPoint[] {
  return input.length > 0 && 'unitsSold' in input[0];
}

export function buildDashboardSummary(
  products: ProductRecord[],
  salesOrTrend: SaleRecord[] | DailySalesPoint[],
  todayStr: string = getTodayDateString(),
): DashboardSummary {
  const analyzed = products.map((p) => analyzeProductRisk(p, todayStr));

  let totalQuantity = 0;
  let expiringSoonCount = 0;
  let expiredCount = 0;
  let highRiskCount = 0;
  let totalInventoryCostValue = 0;
  let totalInventoryRetailValue = 0;
  let estimatedValueAtRisk = 0;
  let potentialLostRevenue = 0;

  const categoryMap = new Map<string, CategoryBreakdown>();
  const bucketMap: Record<ExpiryBucket['key'], ExpiryBucket> = {
    expired: { label: 'Expired', key: 'expired', productCount: 0, units: 0, wasteValue: 0 },
    '0_2_days': { label: '0–2 Days', key: '0_2_days', productCount: 0, units: 0, wasteValue: 0 },
    '3_5_days': { label: '3–5 Days', key: '3_5_days', productCount: 0, units: 0, wasteValue: 0 },
    '6_14_days': { label: '6–14 Days', key: '6_14_days', productCount: 0, units: 0, wasteValue: 0 },
    '15_plus_days': { label: '15+ Days', key: '15_plus_days', productCount: 0, units: 0, wasteValue: 0 },
  };

  for (const item of analyzed) {
    totalQuantity = round3(totalQuantity + item.quantity);
    if (item.expiringSoon) expiringSoonCount += 1;
    if (item.isExpired && item.quantity > 0) expiredCount += 1;
    if (item.riskLevel === 'High' || item.riskLevel === 'Critical') highRiskCount += 1;
    totalInventoryCostValue = round2(totalInventoryCostValue + item.inventoryCostValue);
    totalInventoryRetailValue = round2(totalInventoryRetailValue + item.inventoryRetailValue);
    estimatedValueAtRisk = round2(estimatedValueAtRisk + item.estimatedWasteValue);
    potentialLostRevenue = round2(potentialLostRevenue + item.potentialLostRevenue);

    const existingCat = categoryMap.get(item.category) ?? {
      category: item.category,
      productCount: 0,
      totalUnits: 0,
      inventoryCostValue: 0,
      estimatedWasteValue: 0,
      atRiskCount: 0,
    };
    existingCat.productCount += 1;
    existingCat.totalUnits = round3(existingCat.totalUnits + item.quantity);
    existingCat.inventoryCostValue = round2(existingCat.inventoryCostValue + item.inventoryCostValue);
    existingCat.estimatedWasteValue = round2(existingCat.estimatedWasteValue + item.estimatedWasteValue);
    if (item.riskLevel === 'High' || item.riskLevel === 'Critical') {
      existingCat.atRiskCount += 1;
    }
    categoryMap.set(item.category, existingCat);

    if (item.quantity > 0) {
      let bucketKey: ExpiryBucket['key'] = '15_plus_days';
      if (item.daysRemaining < 0) bucketKey = 'expired';
      else if (item.daysRemaining <= 2) bucketKey = '0_2_days';
      else if (item.daysRemaining <= 5) bucketKey = '3_5_days';
      else if (item.daysRemaining <= 14) bucketKey = '6_14_days';

      bucketMap[bucketKey].productCount += 1;
      bucketMap[bucketKey].units = round3(bucketMap[bucketKey].units + item.quantity);
      bucketMap[bucketKey].wasteValue = round2(bucketMap[bucketKey].wasteValue + item.estimatedWasteValue);
    }
  }

  const categoryBreakdown = Array.from(categoryMap.values()).sort(
    (a, b) => b.estimatedWasteValue - a.estimatedWasteValue || b.inventoryCostValue - a.inventoryCostValue,
  );

  const expiryBuckets: ExpiryBucket[] = [
    bucketMap.expired,
    bucketMap['0_2_days'],
    bucketMap['3_5_days'],
    bucketMap['6_14_days'],
    bucketMap['15_plus_days'],
  ];

  const topRiskProducts = [...analyzed]
    .filter((p) => p.quantity > 0)
    .sort((a, b) => b.wasteRiskScore - a.wasteRiskScore || b.estimatedWasteValue - a.estimatedWasteValue)
    .slice(0, 6);

  const salesByDate = new Map<string, { units: number; revenue: number }>();
  for (let i = 6; i >= 0; i--) {
    const d = addDaysToDateString(todayStr, -i);
    salesByDate.set(d, { units: 0, revenue: 0 });
  }
  if (isDailySalesPointArray(salesOrTrend)) {
    for (const pt of salesOrTrend) {
      const entry = salesByDate.get(pt.date);
      if (entry) {
        entry.units = round3(entry.units + pt.unitsSold);
        entry.revenue = round2(entry.revenue + pt.revenue);
      }
    }
  } else {
    for (const s of salesOrTrend) {
      if (s.status === 'reversed') continue;
      const entry = salesByDate.get(s.sale_date);
      if (entry) {
        entry.units = round3(entry.units + s.quantity_sold);
        entry.revenue = round2(entry.revenue + s.total_revenue);
      }
    }
  }
  const recentSalesTrend: DailySalesPoint[] = Array.from(salesByDate.entries()).map(([date, val]) => ({
    date,
    unitsSold: val.units,
    revenue: val.revenue,
  }));

  return {
    totalProducts: analyzed.length,
    totalQuantity,
    expiringSoonCount,
    expiredCount,
    highRiskCount,
    totalInventoryCostValue,
    totalInventoryRetailValue,
    estimatedValueAtRisk,
    potentialLostRevenue,
    categoryBreakdown,
    expiryBuckets,
    topRiskProducts,
    recentSalesTrend,
    todayDate: todayStr,
  };
}
