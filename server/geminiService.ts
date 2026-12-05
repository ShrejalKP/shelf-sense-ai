import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AiAnalysisPayload,
  AiEmergencyClearancePoint,
  AiEmergencyLossClearance,
  AiProductRecommendation,
  AiProfitMarkdownLevel,
  ProductSalesSummary,
  ProductWithRisk,
  SaleRecord,
} from '../shared/types.ts';
import { formatDateDDMMYYYY, round2 } from './riskEngine.ts';

export class GeminiConfigError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.statusCode = statusCode;
  }
}

function redactSecretTokens(input: string): string {
  return input
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiConfigError(
      'GEMINI_API_KEY is not configured on the server. Add a valid key in environment settings (Settings > Secrets or .env) to run AI analysis.',
      503,
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const LEVEL1_PREFERRED_MIN_PROFIT_INR = 1;
const LEVEL2_MIN_PROFIT_FLOOR_INR = 0.25;
const EMERGENCY_APPROVAL_NOTICE =
  'Requires explicit store-owner / manager approval before applying or executing any loss-making price. Recommendation only — no inventory prices or sales are changed automatically.';

function formatInr(amount: number): string {
  const rounded = round2(amount);
  return Number.isInteger(rounded) ? `₹${rounded}` : `₹${rounded.toFixed(2)}`;
}

function getMaxDiscountForMinPrice(purchasePrice: number, sellingPrice: number, minProfitInr: number): number {
  const minAllowedPrice = round2(purchasePrice + minProfitInr);
  if (sellingPrice <= 0 || sellingPrice < minAllowedPrice) {
    return 0;
  }
  let pct = Math.max(0, Math.min(70, Math.floor(((sellingPrice - minAllowedPrice) / sellingPrice) * 100)));
  while (pct > 0 && round2(sellingPrice * (1 - pct / 100)) < minAllowedPrice) {
    pct -= 1;
  }
  if (pct === 0 && sellingPrice > minAllowedPrice) {
    let exactPct = Math.floor(((sellingPrice - minAllowedPrice) / sellingPrice) * 10000) / 100;
    while (exactPct > 0 && round2(sellingPrice * (1 - exactPct / 100)) < minAllowedPrice) {
      exactPct = round2(exactPct - 0.01);
    }
    return Math.max(0, exactPct);
  }
  return pct;
}

function extractMentionedDiscountPercent(text: string): number | null {
  const match =
    /\b(\d{1,2})\s*%\s*(?:off|discount|markdown)\b/i.exec(text) ??
    /\b(?:discount|markdown)\s*(?:of|by)?\s*(\d{1,2})\s*%/i.exec(text);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 90 ? parsed : null;
}

function sanitizeBelowCostClaims(text: string): string {
  return text
    .replace(/\bprofitable\s+(clearance|markdown|sale|pricing|price)\b/gi, 'loss-making $1')
    .replace(/(?<!not\s)(?<!non-)(?<!be\s)(?<!longer\s)(?<!a\s)(?<!never\s)\bprofitable\b/gi, 'below-cost')
    .replace(/(?<!not\s)(?<!below\s)\babove\s+(?:purchase\s+)?cost\b/gi, 'below purchase cost')
    .replace(/\bpositive\s+margin\b/gi, 'negative margin');
}

function sanitizeProfitableLevelNarrative(text: string, hasAnyBelowCostPrimary: boolean): string {
  let out = text
    .replace(/\b(?:below[- ]cost|loss[- ]making)\s+(Level\s*1\b)/gi, 'profitable $1')
    .replace(/\b(?:below[- ]cost|loss[- ]making)\s+(Level\s*2\b)/gi, 'minimum-profit $1')
    .replace(/\b(Level\s*1(?:\s+markdowns?)?)\s+(?:are|is)\s+(?:below[- ]cost|loss[- ]making)\b/gi, '$1 remain profitable')
    .replace(/\b(Level\s*2(?:\s+clearances?|\s+markdowns?)?)\s+(?:are|is)\s+(?:below[- ]cost|loss[- ]making)\b/gi, '$1 maintain at least ₹0.25/unit profit');

  if (!hasAnyBelowCostPrimary) {
    // Only fix references to primary/Level 1/Level 2 markdowns falsely called below-cost; leave "Emergency Loss-Making Clearance" / "Level 3" intact
    out = out.replace(
      /(?<!Emergency\s)(?<!Optional\s)(?<!Level\s*3\s)\bbelow[- ]cost\s+(?:normal\s+)?markdowns?\b/gi,
      'profit-protected markdowns',
    );
  }
  return out;
}

function buildLevel1NormalMarkdown(
  product: ProductWithRisk,
  geminiDiscountPct: number | null,
  geminiGuidance?: string,
): AiProfitMarkdownLevel {
  const purchaseCost = round2(product.purchase_price);
  const sellingPrice = round2(product.selling_price);
  const regularMargin = round2(sellingPrice - purchaseCost);
  const label = 'Level 1 — Normal Profitable Markdown';

  if (product.daysRemaining < 0) {
    return {
      applicable: false,
      label,
      discountPercent: null,
      recommendedPriceInr: null,
      purchaseCostInr: purchaseCost,
      expectedProfitPerUnitInr: null,
      guidance: 'Product is already past expiry; do not apply a markdown or sell.',
    };
  }

  if (product.predictedUnsoldUnits <= 0) {
    return {
      applicable: true,
      label,
      discountPercent: 0,
      recommendedPriceInr: sellingPrice,
      purchaseCostInr: purchaseCost,
      expectedProfitPerUnitInr: regularMargin,
      guidance: `Projected to sell through before expiry at regular selling price ${formatInr(sellingPrice)} (purchase cost ${formatInr(purchaseCost)}, profit ${formatInr(regularMargin)}/${product.unit}). No markdown needed.`,
    };
  }

  if (regularMargin <= LEVEL1_PREFERRED_MIN_PROFIT_INR) {
    return {
      applicable: false,
      label,
      discountPercent: null,
      recommendedPriceInr: null,
      purchaseCostInr: purchaseCost,
      expectedProfitPerUnitInr: null,
      guidance: `Regular margin (${formatInr(regularMargin)}/${product.unit}) is already at or below ₹1.00/unit, so a discounted Level 1 markdown above ₹1/unit profit is unavailable. Hold ${formatInr(sellingPrice)} or review Level 2 minimum-profit clearance.`,
    };
  }

  // Prefer profit strictly above ₹1/unit whenever practical (target >= purchaseCost + ₹1.01, fallback >= ₹1.00)
  let maxLevel1Pct = getMaxDiscountForMinPrice(purchaseCost, sellingPrice, 1.01);
  if (maxLevel1Pct === 0) {
    maxLevel1Pct = getMaxDiscountForMinPrice(purchaseCost, sellingPrice, LEVEL1_PREFERRED_MIN_PROFIT_INR);
  }

  if (maxLevel1Pct <= 0) {
    return {
      applicable: true,
      label,
      discountPercent: 0,
      recommendedPriceInr: sellingPrice,
      purchaseCostInr: purchaseCost,
      expectedProfitPerUnitInr: regularMargin,
      guidance: `Hold regular selling price ${formatInr(sellingPrice)} (purchase cost ${formatInr(purchaseCost)}, profit ${formatInr(regularMargin)}/${product.unit}); any markdown would drop profit to ₹1.00/unit or less. Review Level 2 if stronger clearance is needed.`,
    };
  }

  const unsoldRatio = product.quantity > 0 ? product.predictedUnsoldUnits / product.quantity : 0;
  const conservativeTargetPct = Math.min(
    maxLevel1Pct,
    Math.max(maxLevel1Pct >= 5 ? 5 : maxLevel1Pct, Math.round(unsoldRatio * 15 + (product.daysRemaining <= 2 ? 4 : 0))),
  );
  const chosenPct =
    geminiDiscountPct !== null && geminiDiscountPct > 0 && geminiDiscountPct <= maxLevel1Pct
      ? geminiDiscountPct
      : conservativeTargetPct;

  const recommendedPrice = round2(sellingPrice * (1 - chosenPct / 100));
  const expectedProfit = round2(recommendedPrice - purchaseCost);
  const note = geminiGuidance?.trim() ? ` ${geminiGuidance.trim()}` : '';

  return {
    applicable: true,
    label,
    discountPercent: chosenPct,
    recommendedPriceInr: recommendedPrice,
    purchaseCostInr: purchaseCost,
    expectedProfitPerUnitInr: expectedProfit,
    guidance: `Recommended ${chosenPct}% off → ${formatInr(recommendedPrice)}/${product.unit} vs ${formatInr(purchaseCost)} purchase cost (expected profit ${formatInr(expectedProfit)}/${product.unit}).${note}`,
  };
}

function buildLevel2MinProfitClearance(
  product: ProductWithRisk,
  level1: AiProfitMarkdownLevel,
  geminiGuidance?: string,
): AiProfitMarkdownLevel {
  const purchaseCost = round2(product.purchase_price);
  const sellingPrice = round2(product.selling_price);
  const minAllowedPrice = round2(purchaseCost + LEVEL2_MIN_PROFIT_FLOOR_INR);
  const label = 'Level 2 — Minimum-Profit Clearance (₹0.25/unit floor)';

  if (product.daysRemaining < 0) {
    return {
      applicable: false,
      label,
      discountPercent: null,
      recommendedPriceInr: null,
      purchaseCostInr: purchaseCost,
      expectedProfitPerUnitInr: null,
      guidance: 'Product is already past expiry; minimum-profit clearance does not apply.',
    };
  }

  if (sellingPrice < minAllowedPrice) {
    return {
      applicable: false,
      label,
      discountPercent: null,
      recommendedPriceInr: null,
      purchaseCostInr: purchaseCost,
      expectedProfitPerUnitInr: null,
      guidance: `Current selling price (${formatInr(sellingPrice)}) is already below purchase cost + ₹0.25 (${formatInr(minAllowedPrice)}), so a minimum-profit markdown is not possible.`,
    };
  }

  if (product.predictedUnsoldUnits <= 0) {
    return {
      applicable: false,
      label,
      discountPercent: null,
      recommendedPriceInr: null,
      purchaseCostInr: purchaseCost,
      expectedProfitPerUnitInr: null,
      guidance: 'Projected to clear through regular sales before expiry; minimum-profit clearance is unnecessary.',
    };
  }

  let level2Pct = getMaxDiscountForMinPrice(purchaseCost, sellingPrice, LEVEL2_MIN_PROFIT_FLOOR_INR);
  const level1Pct = level1.discountPercent ?? 0;

  if (level2Pct <= level1Pct) {
    let exactFloorPct = Math.floor(((sellingPrice - minAllowedPrice) / sellingPrice) * 10000) / 100;
    while (exactFloorPct > 0 && round2(sellingPrice * (1 - exactFloorPct / 100)) < minAllowedPrice) {
      exactFloorPct = round2(exactFloorPct - 0.01);
    }
    if (exactFloorPct > level1Pct && round2(sellingPrice * (1 - exactFloorPct / 100)) >= minAllowedPrice) {
      level2Pct = exactFloorPct;
    } else if (sellingPrice === minAllowedPrice && level1Pct === 0) {
      level2Pct = 0;
    } else {
      return {
        applicable: false,
        label,
        discountPercent: null,
        recommendedPriceInr: null,
        purchaseCostInr: purchaseCost,
        expectedProfitPerUnitInr: null,
        guidance: `Level 1 already uses the deepest markdown possible while staying at or above purchase cost + ₹0.25 (${formatInr(minAllowedPrice)}).`,
      };
    }
  }

  const level2Price = round2(sellingPrice * (1 - level2Pct / 100));
  const expectedProfit = round2(level2Price - purchaseCost);
  const note = geminiGuidance?.trim() ? ` ${geminiGuidance.trim()}` : '';

  return {
    applicable: true,
    label,
    discountPercent: level2Pct,
    recommendedPriceInr: level2Price,
    purchaseCostInr: purchaseCost,
    expectedProfitPerUnitInr: expectedProfit,
    guidance: `Stronger clearance option: ${level2Pct}% off → ${formatInr(level2Price)}/${product.unit} vs ${formatInr(purchaseCost)} purchase cost (expected profit ${formatInr(expectedProfit)}/${product.unit}, respecting the ₹0.25 minimum floor).${note}`,
  };
}

function buildEmergencyPoint(
  sellingPrice: number,
  purchaseCost: number,
  quantityToClear: number,
  discountPercent: number,
): AiEmergencyClearancePoint {
  const emergencyPrice = round2(sellingPrice * (1 - discountPercent / 100));
  const lossPerUnit = round2(purchaseCost - emergencyPrice);
  const totalLoss = round2(quantityToClear * lossPerUnit);
  const cashRecovered = round2(quantityToClear * emergencyPrice);
  return {
    discountPercent,
    sellingPriceInr: emergencyPrice,
    lossPerUnitInr: lossPerUnit,
    estimatedTotalLossInr: totalLoss,
    cashRecoveredInr: cashRecovered,
  };
}

function buildLevel3EmergencyLossClearance(
  product: ProductWithRisk,
  level2: AiProfitMarkdownLevel,
): AiEmergencyLossClearance {
  const purchaseCost = round2(product.purchase_price);
  const sellingPrice = round2(product.selling_price);
  const quantityToClear = round2(product.predictedUnsoldUnits);
  const potentialFullWriteOff = round2(quantityToClear * purchaseCost);
  const label = 'Emergency Loss-Making Clearance — Last Resort' as const;

  if (product.daysRemaining < 0) {
    return {
      applicable: false,
      label,
      insufficientDataReason: null,
      purchaseCostPerUnitInr: purchaseCost,
      quantityToClear,
      unit: product.unit,
      leastLossOption: null,
      deepestClearanceOption: null,
      potentialFullWriteOffInr: potentialFullWriteOff,
      basisSummary: 'Product is already expired; remove from shelves and record write-off rather than selling.',
      requiresHumanApproval: true,
      approvalNotice: EMERGENCY_APPROVAL_NOTICE,
    };
  }

  const maxLevel2Pct = getMaxDiscountForMinPrice(purchaseCost, sellingPrice, LEVEL2_MIN_PROFIT_FLOOR_INR);
  const unsoldRatio = product.quantity > 0 ? product.predictedUnsoldUnits / product.quantity : 0;
  const needsEmergencyOption =
    product.predictedUnsoldUnits > 0 &&
    (product.riskLevel === 'Critical' ||
      product.riskLevel === 'High' ||
      product.daysRemaining <= 2 ||
      sellingPrice < round2(purchaseCost + LEVEL2_MIN_PROFIT_FLOOR_INR) ||
      maxLevel2Pct < 10 ||
      unsoldRatio >= 0.4);

  if (!needsEmergencyOption) {
    return {
      applicable: false,
      label,
      insufficientDataReason: null,
      purchaseCostPerUnitInr: purchaseCost,
      quantityToClear: 0,
      unit: product.unit,
      leastLossOption: null,
      deepestClearanceOption: null,
      potentialFullWriteOffInr: 0,
      basisSummary:
        'Stock is projected to clear through regular sales or profitable markdowns (Levels 1–2) without loss-making pricing.',
      requiresHumanApproval: true,
      approvalNotice: EMERGENCY_APPROVAL_NOTICE,
    };
  }

  if (purchaseCost <= 0 || sellingPrice <= 0 || product.quantity <= 0) {
    return {
      applicable: true,
      label,
      insufficientDataReason:
        'Insufficient pricing or stock data (purchase cost, selling price, or quantity is zero/missing) to calculate a realistic emergency clearance range.',
      purchaseCostPerUnitInr: purchaseCost,
      quantityToClear,
      unit: product.unit,
      leastLossOption: null,
      deepestClearanceOption: null,
      potentialFullWriteOffInr: potentialFullWriteOff,
      basisSummary: 'Insufficient pricing/stock data; manual owner review required.',
      requiresHumanApproval: true,
      approvalNotice: EMERGENCY_APPROVAL_NOTICE,
    };
  }

  if (product.avg_daily_sales <= 0) {
    return {
      applicable: true,
      label,
      insufficientDataReason:
        'Insufficient historical sales velocity (avg daily sales is 0) to estimate a realistic emergency clearance price range without guessing an arbitrary discount. Test alternative actions first or obtain owner approval for a manual clearance test.',
      purchaseCostPerUnitInr: purchaseCost,
      quantityToClear,
      unit: product.unit,
      leastLossOption: null,
      deepestClearanceOption: null,
      potentialFullWriteOffInr: potentialFullWriteOff,
      basisSummary: `Stock ${product.quantity} ${product.unit}, ${product.daysRemaining} day(s) remaining, avg daily sales 0.`,
      requiresHumanApproval: true,
      approvalNotice: EMERGENCY_APPROVAL_NOTICE,
    };
  }

  // Derive range strictly from expiry urgency, stock quantity, sales velocity, and pricing
  const expectedAtRegular = product.avg_daily_sales * Math.max(1, product.daysRemaining);
  const requiredVelocityMultiplier = product.quantity / Math.max(0.1, expectedAtRegular);
  const urgencyFactor =
    product.daysRemaining === 0 ? 1.0 : product.daysRemaining === 1 ? 0.75 : product.daysRemaining === 2 ? 0.5 : 0.35;
  const velocityGapFactor = Math.min(1, Math.max(0, (requiredVelocityMultiplier - 1) / 3));
  const intensity = round2(0.45 * urgencyFactor + 0.35 * Math.min(1, unsoldRatio) + 0.2 * velocityGapFactor);

  // Find smallest whole % discount whose resulting price is strictly below purchaseCost
  let firstBelowCostPct = 1;
  while (firstBelowCostPct < 70 && round2(sellingPrice * (1 - firstBelowCostPct / 100)) >= purchaseCost) {
    firstBelowCostPct += 1;
  }

  const level2BasePct = Math.floor(level2.discountPercent ?? maxLevel2Pct);
  const leastLossPct = Math.min(
    60,
    Math.max(firstBelowCostPct, level2BasePct + Math.max(2, Math.round(intensity * 8))),
  );
  const deepestPct = Math.min(65, leastLossPct + Math.max(5, Math.round(intensity * 14)));

  const leastLossOption = buildEmergencyPoint(sellingPrice, purchaseCost, quantityToClear, leastLossPct);
  const deepestClearanceOption = buildEmergencyPoint(sellingPrice, purchaseCost, quantityToClear, deepestPct);

  if (leastLossOption.sellingPriceInr <= 0 || deepestClearanceOption.sellingPriceInr <= 0) {
    return {
      applicable: true,
      label,
      insufficientDataReason:
        'Insufficient pricing spread relative to purchase cost to compute a positive emergency clearance range.',
      purchaseCostPerUnitInr: purchaseCost,
      quantityToClear,
      unit: product.unit,
      leastLossOption: null,
      deepestClearanceOption: null,
      potentialFullWriteOffInr: potentialFullWriteOff,
      basisSummary: `Stock ${product.quantity} ${product.unit}, ${product.daysRemaining} day(s) remaining, avg daily sales ${product.avg_daily_sales}/${product.unit}/day.`,
      requiresHumanApproval: true,
      approvalNotice: EMERGENCY_APPROVAL_NOTICE,
    };
  }

  return {
    applicable: true,
    label,
    insufficientDataReason: null,
    purchaseCostPerUnitInr: purchaseCost,
    quantityToClear,
    unit: product.unit,
    leastLossOption,
    deepestClearanceOption,
    potentialFullWriteOffInr: potentialFullWriteOff,
    basisSummary: `Calculated from ${product.daysRemaining} day(s) left, ${product.quantity} ${product.unit} in stock (${quantityToClear} projected unsold), ${product.avg_daily_sales} ${product.unit}/day velocity (~${round2(requiredVelocityMultiplier)}x rate needed), purchase cost ${formatInr(purchaseCost)}, selling price ${formatInr(sellingPrice)}.`,
    requiresHumanApproval: true,
    approvalNotice: EMERGENCY_APPROVAL_NOTICE,
  };
}

function buildAlternativeActions(product: ProductWithRisk, geminiAlternatives?: string[]): string[] {
  const isNegativeRegularMargin = round2(product.selling_price) < round2(product.purchase_price);
  const cleaned = (geminiAlternatives ?? [])
    .map((item) => {
      const trimmed = item.trim();
      return isNegativeRegularMargin
        ? sanitizeBelowCostClaims(trimmed)
        : sanitizeProfitableLevelNarrative(trimmed, false);
    })
    .filter((item) => item.length > 0);
  if (cleaned.length >= 3) {
    return cleaned.slice(0, 5);
  }
  const defaults = [
    `Bundle ${product.name} with high-turn complementary store items at regular or Level 1 pricing.`,
    `Move ${product.name} to eye-level front-of-chiller/counter placement with clear expiry-priority signage.`,
    `Run a same-day multi-unit or combo promotional offer without dropping below purchase cost + ₹0.25.`,
    `Contact distributor/supplier for return, exchange, or credit note on slow-moving near-expiry units.`,
    `Pause or reduce upcoming purchase orders for ${product.name} until existing ${product.quantity} ${product.unit} clears.`,
  ];
  for (const fallback of defaults) {
    if (cleaned.length >= 4) break;
    if (!cleaned.some((existing) => existing.toLowerCase().includes(fallback.slice(0, 16).toLowerCase()))) {
      cleaned.push(fallback);
    }
  }
  return cleaned;
}

function findMatchingProduct(
  rec: AiProductRecommendation,
  productsById: Map<number, ProductWithRisk>,
  productsByName: Map<string, ProductWithRisk>,
): ProductWithRisk | undefined {
  const byId = productsById.get(rec.productId);
  if (byId) return byId;
  const normalized = (rec.productName ?? '').trim().toLowerCase();
  if (!normalized) return undefined;
  const exact = productsByName.get(normalized);
  if (exact) return exact;
  for (const [name, product] of productsByName.entries()) {
    if (name.includes(normalized) || normalized.includes(name)) {
      return product;
    }
  }
  return undefined;
}

function enforceThreeLevelCostGuardrails(
  payload: AiAnalysisPayload,
  productsById: Map<number, ProductWithRisk>,
): AiAnalysisPayload {
  const productsByName = new Map<string, ProductWithRisk>();
  for (const product of productsById.values()) {
    productsByName.set(product.name.trim().toLowerCase(), product);
  }

  let hasAnyBelowCostPrimary = false;
  const recommendations = (payload.productRecommendations ?? []).map((rawRec) => {
    const rec = rawRec as AiProductRecommendation & {
      level1Guidance?: string;
      level2Guidance?: string;
    };
    const product = findMatchingProduct(rec, productsById, productsByName);
    if (!product || product.selling_price <= 0) {
      return rec;
    }

    const rawDiscount =
      typeof rec.suggestedDiscountPercent === 'number' && rec.suggestedDiscountPercent > 0
        ? Math.min(70, Math.round(rec.suggestedDiscountPercent))
        : extractMentionedDiscountPercent(rec.primaryAction ?? '');

    const level1 = buildLevel1NormalMarkdown(product, rawDiscount, rec.level1Guidance);
    const level2 = buildLevel2MinProfitClearance(product, level1, rec.level2Guidance);
    const level3 = buildLevel3EmergencyLossClearance(product, level2);
    const alternativeActions = buildAlternativeActions(product, rec.alternativeActions);

    // Primary recommendation must ONLY use Level 1 or Level 2 (never Level 3 loss-making clearance)
    let chosenDiscountPercent: number | null = null;
    let primarySummary: string;

    if (product.daysRemaining < 0) {
      chosenDiscountPercent = null;
      primarySummary = `Expired (${Math.abs(product.daysRemaining)} day(s) past expiry): Remove from shelves, do not sell or discount, and record write-off (${formatInr(round2(product.quantity * product.purchase_price))} cost).`;
    } else if (product.predictedUnsoldUnits <= 0) {
      chosenDiscountPercent = null;
      primarySummary = level1.guidance;
    } else if (level1.applicable && level1.discountPercent !== null && level1.discountPercent > 0) {
      chosenDiscountPercent = level1.discountPercent;
      primarySummary = level1.guidance;
    } else if (level2.applicable && level2.discountPercent !== null && level2.discountPercent > 0) {
      chosenDiscountPercent = level2.discountPercent;
      primarySummary = level2.guidance;
    } else if (level1.applicable && level1.discountPercent === 0) {
      chosenDiscountPercent = null;
      primarySummary = `${level1.guidance} Prioritize bundling, front-of-shelf placement, and order pauses.`;
    } else {
      chosenDiscountPercent = null;
      primarySummary = `No profitable markdown available above purchase cost + ₹0.25 (${formatInr(round2(product.purchase_price + LEVEL2_MIN_PROFIT_FLOOR_INR))}). Prioritize bundling, promo visibility, supplier return/exchange, and pausing reorders; review optional Level 3 emergency clearance for owner approval if needed.`;
    }

    const isNegativeRegularMargin = round2(product.selling_price) < round2(product.purchase_price);
    if (isNegativeRegularMargin) {
      hasAnyBelowCostPrimary = true;
    }

    const cleanNarrative = (text: string): string =>
      isNegativeRegularMargin
        ? sanitizeBelowCostClaims(text)
        : sanitizeProfitableLevelNarrative(text, false);

    return {
      productId: rec.productId,
      productName: rec.productName,
      riskLevel: rec.riskLevel,
      whyAtRisk: cleanNarrative(rec.whyAtRisk),
      primaryAction: primarySummary,
      suggestedDiscountPercent: chosenDiscountPercent,
      merchandisingAction: cleanNarrative(rec.merchandisingAction),
      reorderGuidance: cleanNarrative(rec.reorderGuidance),
      level1NormalMarkdown: level1,
      level2MinProfitClearance: level2,
      alternativeActions,
      level3EmergencyLossClearance: level3,
    };
  });

  const cleanGlobalNarrative = (text: string): string =>
    sanitizeProfitableLevelNarrative(text, hasAnyBelowCostPrimary);

  return {
    ...payload,
    executiveSummary: cleanGlobalNarrative(payload.executiveSummary),
    storeRiskOverview: cleanGlobalNarrative(payload.storeRiskOverview),
    categoryInsights: (payload.categoryInsights ?? []).map((cat) => ({
      ...cat,
      observation: cleanGlobalNarrative(cat.observation),
      action: cleanGlobalNarrative(cat.action),
    })),
    productRecommendations: recommendations,
  };
}

export function hydrateAnalysisWithThreeLevelPricing(
  analysis: AiAnalysisPayload,
  productsWithRisk: ProductWithRisk[],
): AiAnalysisPayload {
  const recs = analysis.productRecommendations ?? [];
  const needsThreeLevelBackfill = recs.some(
    (rec) =>
      !rec.level1NormalMarkdown ||
      !rec.level2MinProfitClearance ||
      !rec.alternativeActions ||
      !rec.level3EmergencyLossClearance,
  );

  if (needsThreeLevelBackfill) {
    const productsById = new Map(productsWithRisk.map((p) => [p.id, p]));
    return enforceThreeLevelCostGuardrails(analysis, productsById);
  }

  const hasAnyBelowCostPrimary = recs.some((rec) => {
    const l1 = rec.level1NormalMarkdown;
    const l2 = rec.level2MinProfitClearance;
    const activeProfit = l1?.applicable ? l1.expectedProfitPerUnitInr : l2?.applicable ? l2.expectedProfitPerUnitInr : null;
    return activeProfit !== null && activeProfit < 0;
  });

  const cleanText = (text: string): string => sanitizeProfitableLevelNarrative(text, hasAnyBelowCostPrimary);
  return {
    ...analysis,
    executiveSummary: cleanText(analysis.executiveSummary),
    storeRiskOverview: cleanText(analysis.storeRiskOverview),
    categoryInsights: (analysis.categoryInsights ?? []).map((cat) => ({
      ...cat,
      observation: cleanText(cat.observation),
      action: cleanText(cat.action),
    })),
    productRecommendations: recs.map((rec) => ({
      ...rec,
      whyAtRisk: cleanText(rec.whyAtRisk),
      merchandisingAction: cleanText(rec.merchandisingAction),
      reorderGuidance: cleanText(rec.reorderGuidance),
    })),
  };
}

function isProductSalesSummaryArray(
  input: ProductSalesSummary[] | SaleRecord[],
): input is ProductSalesSummary[] {
  return input.length > 0 && 'unitsSold' in input[0];
}

export async function analyzeInventoryWithGemini(
  productsWithRisk: ProductWithRisk[],
  recentSalesOrSummary: ProductSalesSummary[] | SaleRecord[],
  todayDate: string,
): Promise<AiAnalysisPayload> {
  const activeInventory = productsWithRisk
    .filter((p) => p.quantity > 0)
    .sort((a, b) => b.wasteRiskScore - a.wasteRiskScore || b.estimatedWasteValue - a.estimatedWasteValue);

  if (activeInventory.length === 0) {
    return {
      executiveSummary: 'No active in-stock inventory items were found in the database to analyze.',
      storeRiskOverview: 'Add or import products with stock greater than 0 to generate waste-prevention guidance.',
      productRecommendations: [],
      categoryInsights: [],
      methodologyNote: 'Based directly on live SQLite inventory records.',
    };
  }

  const ai = getGeminiClient();

  const inventorySnapshot = activeInventory.map((p) => {
    const level1MaxDiscountPercent = getMaxDiscountForMinPrice(
      p.purchase_price,
      p.selling_price,
      LEVEL1_PREFERRED_MIN_PROFIT_INR,
    );
    const level2MaxDiscountPercent = getMaxDiscountForMinPrice(
      p.purchase_price,
      p.selling_price,
      LEVEL2_MIN_PROFIT_FLOOR_INR,
    );
    const precomputedLevel1 = buildLevel1NormalMarkdown(p, null);
    const precomputedLevel2 = buildLevel2MinProfitClearance(p, precomputedLevel1);
    const precomputedLevel3 = buildLevel3EmergencyLossClearance(p, precomputedLevel2);
    return {
      id: p.id,
      name: p.name,
      category: p.category,
      quantity: p.quantity,
      unit: p.unit,
      purchasePriceInr: p.purchase_price,
      sellingPriceInr: p.selling_price,
      marginPerUnitInr: round2(p.selling_price - p.purchase_price),
      level1MaxDiscountPercent,
      level2MaxDiscountPercent,
      level2MinAllowedPriceInr: round2(p.purchase_price + LEVEL2_MIN_PROFIT_FLOOR_INR),
      precomputedTiers: {
        level1NormalMarkdown: {
          applicable: precomputedLevel1.applicable,
          discountPercent: precomputedLevel1.discountPercent,
          recommendedPriceInr: precomputedLevel1.recommendedPriceInr,
          expectedProfitPerUnitInr: precomputedLevel1.expectedProfitPerUnitInr,
        },
        level2MinProfitClearance: {
          applicable: precomputedLevel2.applicable,
          discountPercent: precomputedLevel2.discountPercent,
          recommendedPriceInr: precomputedLevel2.recommendedPriceInr,
          expectedProfitPerUnitInr: precomputedLevel2.expectedProfitPerUnitInr,
        },
        level3EmergencyLossClearance: {
          applicable: precomputedLevel3.applicable,
          insufficientDataReason: precomputedLevel3.insufficientDataReason,
          leastLossOption: precomputedLevel3.leastLossOption,
          deepestClearanceOption: precomputedLevel3.deepestClearanceOption,
          potentialFullWriteOffInr: precomputedLevel3.potentialFullWriteOffInr,
        },
      },
      expiryDate: formatDateDDMMYYYY(p.expiry_date),
      daysRemaining: p.daysRemaining,
      avgDailySales: p.avg_daily_sales,
      expectedSalesBeforeExpiry: p.expectedSalesBeforeExpiry,
      predictedUnsoldUnits: p.predictedUnsoldUnits,
      estimatedWasteCostInr: p.estimatedWasteValue,
      wasteRiskScore: p.wasteRiskScore,
      riskLevel: p.riskLevel,
    };
  });

  let recordedSalesHistorySummary: ProductSalesSummary[];
  if (isProductSalesSummaryArray(recentSalesOrSummary)) {
    recordedSalesHistorySummary = recentSalesOrSummary;
  } else {
    const salesSummaryByKey = new Map<string, ProductSalesSummary>();
    for (const s of recentSalesOrSummary) {
      const key = s.product_id !== null ? String(s.product_id) : `deleted:${s.product_name}`;
      const existing = salesSummaryByKey.get(key) ?? {
        productId: s.product_id,
        productName: s.product_name,
        unitsSold: 0,
        revenueInr: 0,
        records: 0,
      };
      existing.unitsSold += s.quantity_sold;
      existing.revenueInr = round2(existing.revenueInr + s.total_revenue);
      existing.records += 1;
      salesSummaryByKey.set(key, existing);
    }
    recordedSalesHistorySummary = Array.from(salesSummaryByKey.values());
  }

  const promptPayload = {
    currency: 'INR (₹)',
    timezone: 'Asia/Kolkata (IST)',
    dateFormat: 'DD-MM-YYYY',
    todayDate: formatDateDDMMYYYY(todayDate),
    totalInStockProducts: activeInventory.length,
    totalEstimatedWasteCostInr: round2(activeInventory.reduce((sum, p) => sum + p.estimatedWasteValue, 0)),
    inventory: inventorySnapshot,
    recordedSalesHistorySummary,
  };

  const systemInstruction = [
    'You are an analytical retail advisor for an Indian kirana store / neighborhood supermarket operating in Indian Rupees (INR, ₹).',
    'STRICT GROUNDING & MARKET RULES:',
    '1. Base your analysis EXCLUSIVELY on the JSON inventory, deterministic risk metrics, and recorded sales data provided in the prompt.',
    '2. ALWAYS express all monetary figures in Indian Rupees using the ₹ symbol (e.g., ₹29, ₹1,250). NEVER use $ or USD.',
    '3. Refer to products by their exact names and units (e.g., "Amul Taaza Milk (500 ml) has 28 packets remaining..."). Use DD-MM-YYYY for dates.',
    '4. NEVER invent sales numbers, hidden products, supplier names, or customer trends not present in the input.',
    '5. NEVER claim predictions are certain. Treat unsold estimates and risk scores as projections based on current stock, expiry dates, and recorded average daily sales.',
    '6. Focus on up to 8 highest-priority Critical/High/Medium risk items. Explain WHY each product is at risk using actual stock, unit, days remaining, daily sales rate, and predicted unsold units.',
    '7. Recommend practical Indian grocery actions: FIFO front-of-chiller/crate rotation, bundling with complementary products, promotional offers, better shelf placement/visibility, supplier return/exchange coordination, and reducing or pausing future purchase orders.',
    '8. THREE-LEVEL PROFIT PROTECTION RULES:',
    '   - Level 1 (Normal Profitable Markdown): Recommend the highest commercially reasonable selling price that achieves realistic sell-through before expiry, preferring profit > ₹1/unit (suggestedDiscountPercent <= level1MaxDiscountPercent). Never automatically drop to the minimum profit floor. Level 1 is ALWAYS profitable (never call Level 1 below-cost).',
    '   - Level 2 (Minimum-Profit Clearance): Only if stronger markdowns are needed, keep selling price >= purchasePriceInr + ₹0.25 (suggestedDiscountPercent <= level2MaxDiscountPercent). Always show selling price, purchase cost, and expected profit/unit. Level 2 is ALWAYS profitable (never call Level 2 below-cost).',
    '   - Level 3 (Emergency Loss-Making Clearance — Last Resort): Optional last-resort scenario only; NEVER put a loss-making price in primaryAction or suggestedDiscountPercent, and NEVER describe any loss-making price as profitable.',
    '   - Narrative consistency: Ground executiveSummary, storeRiskOverview, categoryInsights, and whyAtRisk strictly in each item’s precomputedTiers. Never describe profitable Level 1 or Level 2 markdowns as below-cost or loss-making.',
    '   - Provide concrete non-price alternativeActions (bundling, promos, shelf visibility, supplier return/exchange, pausing future POs) before any loss-making clearance.',
  ].join('\n');

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analyze this Indian grocery store inventory snapshot as of ${formatDateDDMMYYYY(todayDate)}:\n${JSON.stringify(promptPayload)}`,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executiveSummary: {
              type: Type.STRING,
              description: '2-3 sentence summary of current inventory waste exposure in ₹ (INR) grounded in the provided figures.',
            },
            storeRiskOverview: {
              type: Type.STRING,
              description: 'Concise overview of immediate priorities over the next 1-5 days and supplier indent discipline.',
            },
            productRecommendations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  productId: { type: Type.INTEGER },
                  productName: { type: Type.STRING },
                  riskLevel: { type: Type.STRING },
                  whyAtRisk: {
                    type: Type.STRING,
                    description: 'Explanation citing actual quantity, unit, days remaining, daily sales, and predicted unsold units.',
                  },
                  primaryAction: {
                    type: Type.STRING,
                    description:
                      'Recommended Level 1 or Level 2 action only (never below purchasePriceInr + ₹0.25), comparing selling price against purchasePriceInr in ₹.',
                  },
                  suggestedDiscountPercent: {
                    type: Type.INTEGER,
                    nullable: true,
                    description:
                      'Suggested Level 1 or Level 2 markdown percentage (0-70, strictly <= level2MaxDiscountPercent so selling price >= purchasePriceInr + ₹0.25), or null for expired/low-risk/non-discount items.',
                  },
                  level1Guidance: {
                    type: Type.STRING,
                    description: 'Concise rationale for Level 1 normal profitable markdown (profit > ₹1/unit).',
                  },
                  level2Guidance: {
                    type: Type.STRING,
                    description: 'Concise rationale for Level 2 minimum-profit clearance (minimum ₹0.25/unit profit floor).',
                  },
                  alternativeActions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description:
                      '3-5 non-loss alternatives before emergency clearance: bundling, promos, shelf visibility, supplier return/exchange, and pausing/reducing future POs.',
                  },
                  merchandisingAction: {
                    type: Type.STRING,
                    description: 'FIFO rotation, front-of-shelf/chiller placement, or combo bundling guidance.',
                  },
                  reorderGuidance: {
                    type: Type.STRING,
                    description: 'Specific guidance for tomorrow’s indent or next distributor purchase order.',
                  },
                },
                required: [
                  'productId',
                  'productName',
                  'riskLevel',
                  'whyAtRisk',
                  'primaryAction',
                  'suggestedDiscountPercent',
                  'level1Guidance',
                  'level2Guidance',
                  'alternativeActions',
                  'merchandisingAction',
                  'reorderGuidance',
                ],
              },
            },
            categoryInsights: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  category: { type: Type.STRING },
                  observation: { type: Type.STRING },
                  action: { type: Type.STRING },
                },
                required: ['category', 'observation', 'action'],
              },
            },
            methodologyNote: {
              type: Type.STRING,
              description: 'Clear reminder that projections are estimates in INR based on recorded stock and average daily sales.',
            },
          },
          required: [
            'executiveSummary',
            'storeRiskOverview',
            'productRecommendations',
            'categoryInsights',
            'methodologyNote',
          ],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new Error('Gemini returned an empty analysis response.');
    }

    const parsed = JSON.parse(rawText) as AiAnalysisPayload;
    const productsById = new Map(activeInventory.map((p) => [p.id, p]));
    return enforceThreeLevelCostGuardrails(parsed, productsById);
  } catch (err: unknown) {
    if (err instanceof GeminiConfigError) {
      throw err;
    }
    const rawMessage = err instanceof Error ? err.message : 'Unknown Gemini API error';
    const message = redactSecretTokens(rawMessage);
    if (message.includes('API_KEY_INVALID') || message.includes('400')) {
      throw new GeminiConfigError('Gemini API key appears invalid. Please verify GEMINI_API_KEY in server configuration.', 400);
    }
    if (message.includes('PERMISSION_DENIED') || message.includes('403')) {
      throw new GeminiConfigError('Gemini API permission denied. Please check your API key permissions in Settings > Secrets.', 403);
    }
    if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
      throw new GeminiConfigError('Gemini API rate limit reached. Please wait briefly and try again.', 429);
    }
    throw new GeminiConfigError(`Gemini analysis failed: ${message}`, 502);
  }
}
