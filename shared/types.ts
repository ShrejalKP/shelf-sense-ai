export type RiskLevel = 'Critical' | 'High' | 'Medium' | 'Low';

export const PRODUCT_UNITS = [
  'packet',
  'kg',
  'g',
  'litre',
  'ml',
  'bottle',
  'piece',
  'dozen',
] as const;

export type ProductUnit = (typeof PRODUCT_UNITS)[number];

export interface ProductInput {
  name: string;
  category: string;
  quantity: number;
  unit: string;
  purchase_price: number;
  selling_price: number;
  expiry_date: string; // YYYY-MM-DD internal canonical date
  avg_daily_sales: number;
}

export interface ProductRecord extends ProductInput {
  id: number;
  created_at: string;
  updated_at: string;
}

export interface ProductWithRisk extends ProductRecord {
  daysRemaining: number;
  isExpired: boolean;
  expiringSoon: boolean;
  expectedSalesBeforeExpiry: number;
  predictedUnsoldUnits: number;
  estimatedWasteValue: number; // INR cost basis
  potentialLostRevenue: number; // INR retail basis
  inventoryCostValue: number;
  inventoryRetailValue: number;
  daysOfStockLeft: number | null;
  wasteRiskScore: number; // 0 - 100
  riskLevel: RiskLevel;
  deterministicAction: string;
}

export interface SaleInput {
  product_id: number;
  quantity_sold: number;
  unit_price?: number;
  allow_above_regular_price?: boolean;
  sale_date: string; // YYYY-MM-DD (IST)
  notes?: string;
}

export type SaleStatus = 'active' | 'reversed';

export interface SaleRecord {
  id: number;
  product_id: number | null;
  product_name: string;
  category: string;
  unit: string;
  quantity_sold: number;
  unit_price: number;
  regular_unit_price: number;
  is_discounted: number;
  total_revenue: number;
  sale_date: string;
  notes: string;
  status: SaleStatus;
  reversal_reason: string;
  reversed_at: string | null;
  created_at: string;
}

export interface SalesAggregateStats {
  totalRecords: number;
  totalUnitsSold: number;
  totalRevenue: number;
  todayUnits: number;
  todayRevenue: number;
  reversedRecords?: number;
}

export interface ProductSalesSummary {
  productId: number | null;
  productName: string;
  unitsSold: number;
  revenueInr: number;
  records: number;
}

export interface CategoryBreakdown {
  category: string;
  productCount: number;
  totalUnits: number;
  inventoryCostValue: number;
  estimatedWasteValue: number;
  atRiskCount: number;
}

export interface ExpiryBucket {
  label: string;
  key: 'expired' | '0_2_days' | '3_5_days' | '6_14_days' | '15_plus_days';
  productCount: number;
  units: number;
  wasteValue: number;
}

export interface DailySalesPoint {
  date: string;
  unitsSold: number;
  revenue: number;
}

export interface DashboardSummary {
  totalProducts: number;
  totalQuantity: number;
  expiringSoonCount: number;
  expiredCount: number;
  highRiskCount: number; // High + Critical
  totalInventoryCostValue: number;
  totalInventoryRetailValue: number;
  estimatedValueAtRisk: number;
  potentialLostRevenue: number;
  categoryBreakdown: CategoryBreakdown[];
  expiryBuckets: ExpiryBucket[];
  topRiskProducts: ProductWithRisk[];
  recentSalesTrend: DailySalesPoint[];
  todayDate: string;
}

export interface CsvPreviewRow {
  rowNumber: number;
  valid: boolean;
  errors: string[];
  data: ProductInput | null;
  raw: Record<string, string>;
}

export interface CsvPreviewResponse {
  totalRows: number;
  validCount: number;
  invalidCount: number;
  rows: CsvPreviewRow[];
}

export interface AiProfitMarkdownLevel {
  applicable: boolean;
  label: string;
  discountPercent: number | null;
  recommendedPriceInr: number | null;
  purchaseCostInr: number;
  expectedProfitPerUnitInr: number | null;
  guidance: string;
}

export interface AiEmergencyClearancePoint {
  discountPercent: number;
  sellingPriceInr: number;
  lossPerUnitInr: number;
  estimatedTotalLossInr: number;
  cashRecoveredInr: number;
}

export interface AiEmergencyLossClearance {
  applicable: boolean;
  label: 'Emergency Loss-Making Clearance — Last Resort';
  insufficientDataReason: string | null;
  purchaseCostPerUnitInr: number;
  quantityToClear: number;
  unit: string;
  leastLossOption: AiEmergencyClearancePoint | null;
  deepestClearanceOption: AiEmergencyClearancePoint | null;
  potentialFullWriteOffInr: number;
  basisSummary: string;
  requiresHumanApproval: true;
  approvalNotice: string;
}

export interface AiProductRecommendation {
  productId: number;
  productName: string;
  riskLevel: string;
  whyAtRisk: string;
  primaryAction: string;
  suggestedDiscountPercent: number | null;
  merchandisingAction: string;
  reorderGuidance: string;
  level1NormalMarkdown?: AiProfitMarkdownLevel;
  level2MinProfitClearance?: AiProfitMarkdownLevel;
  alternativeActions?: string[];
  level3EmergencyLossClearance?: AiEmergencyLossClearance;
}

export interface AiCategoryInsight {
  category: string;
  observation: string;
  action: string;
}

export interface AiAnalysisPayload {
  executiveSummary: string;
  storeRiskOverview: string;
  productRecommendations: AiProductRecommendation[];
  categoryInsights: AiCategoryInsight[];
  methodologyNote: string;
}

export interface AiAnalysisRecord {
  id: number;
  generated_at: string;
  product_count_analyzed: number;
  total_risk_value: number;
  data_fingerprint?: string;
  today_date?: string;
  isFresh: boolean;
  staleReason: string | null;
  lastDataChangeAt?: string | null;
  analysis: AiAnalysisPayload;
}

export interface ReportSummary {
  generatedAt: string;
  todayDate: string;
  dailySummary: {
    totalProducts: number;
    totalUnits: number;
    totalInventoryCostValue: number;
    totalInventoryRetailValue: number;
    expiringSoonCount: number;
    expiredCount: number;
    highRiskCount: number;
    estimatedWasteValueCost: number;
    estimatedWasteValueRetail: number;
    salesTodayUnits: number;
    salesTodayRevenue: number;
  };
  highRiskProducts: ProductWithRisk[];
  allProductsAtRisk: ProductWithRisk[];
  latestAiAnalysis: AiAnalysisRecord | null;
}

export interface AuthUser {
  id: number;
  username: string;
  display_name: string;
  role: 'owner';
  created_at: string;
  last_login_at: string | null;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  needsSetup: boolean;
  user: AuthUser | null;
  csrfToken: string | null;
}

