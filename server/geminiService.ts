import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AiAnalysisPayload, ProductSalesSummary, ProductWithRisk, SaleRecord } from '../shared/types.ts';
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

  const inventorySnapshot = activeInventory.map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    quantity: p.quantity,
    unit: p.unit,
    purchasePriceInr: p.purchase_price,
    sellingPriceInr: p.selling_price,
    marginPerUnitInr: round2(p.selling_price - p.purchase_price),
    expiryDate: formatDateDDMMYYYY(p.expiry_date),
    daysRemaining: p.daysRemaining,
    avgDailySales: p.avg_daily_sales,
    expectedSalesBeforeExpiry: p.expectedSalesBeforeExpiry,
    predictedUnsoldUnits: p.predictedUnsoldUnits,
    estimatedWasteCostInr: p.estimatedWasteValue,
    wasteRiskScore: p.wasteRiskScore,
    riskLevel: p.riskLevel,
  }));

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
    '7. Recommend practical Indian grocery actions: realistic percentage or rupee markdowns that respect purchase cost vs selling price margin (e.g., ₹4 off or 10%–25% discount), FIFO front-of-chiller/crate rotation, sensible Indian retail combos (e.g., snacks + cold drinks or dairy + breakfast), and cutting/pausing tomorrow’s morning milk/vegetable indent or weekly distributor order.',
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
                    description: 'Immediate practical Indian store action mentioning ₹ amounts or % markdowns.',
                  },
                  suggestedDiscountPercent: {
                    type: Type.INTEGER,
                    nullable: true,
                    description: 'Suggested markdown percentage (0-70) if discounting is appropriate, or null for expired/low-risk items.',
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

    return JSON.parse(rawText) as AiAnalysisPayload;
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
