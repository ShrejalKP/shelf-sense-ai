import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, ChevronDown, RefreshCw, Sparkles } from 'lucide-react';
import type { AiAnalysisRecord, ProductWithRisk } from '../../shared/types.ts';
import { api, formatCurrency, formatDisplayDate, formatNumber, getRiskStyles } from '../lib/api.ts';

interface AiAdvisorViewProps {
  products: ProductWithRisk[];
  refreshKey?: number;
  onAnalysisUpdated?: (analysis: AiAnalysisRecord) => void;
}

export function AiAdvisorView({ products, refreshKey = 0, onAnalysisUpdated }: AiAdvisorViewProps) {
  const [record, setRecord] = useState<AiAnalysisRecord | null>(null);
  const [loadingLatest, setLoadingLatest] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'urgent'>('all');
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const onUpdatedRef = useRef(onAnalysisUpdated);
  onUpdatedRef.current = onAnalysisUpdated;

  const atRiskCount = products.filter(
    (p) => p.quantity > 0 && (p.riskLevel === 'Critical' || p.riskLevel === 'High' || p.predictedUnsoldUnits > 0),
  ).length;
  const totalEstimatedWaste = products.reduce((sum, p) => sum + p.estimatedWasteValue, 0);

  useEffect(() => {
    let active = true;
    async function fetchLatest() {
      setLoadingLatest(true);
      try {
        const res = await api.getLatestAiAnalysis();
        if (active) {
          setRecord(res.analysis);
        }
      } catch {
        // Ignore initial fetch error; user can trigger analysis
      } finally {
        if (active) setLoadingLatest(false);
      }
    }
    void fetchLatest();
    return () => {
      active = false;
    };
  }, [refreshKey]);

  async function handleRunAnalysis() {
    setError(null);
    setAnalyzing(true);
    try {
      const res = await api.runAiAnalysis();
      setRecord(res.analysis);
      setExpandedMap({});
      onUpdatedRef.current?.(res.analysis);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to run Gemini analysis.');
    } finally {
      setAnalyzing(false);
    }
  }

  function toggleExpanded(key: string) {
    setExpandedMap((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  const recommendations = record?.analysis.productRecommendations ?? [];
  const visibleRecommendations =
    filterMode === 'urgent'
      ? recommendations.filter((r) => r.riskLevel === 'Critical' || r.riskLevel === 'High')
      : recommendations;

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-xl border border-violet-500/30 bg-gradient-to-br from-slate-900/90 via-slate-900/80 to-violet-950/35 p-6 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-semibold text-violet-300">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Gemini Inventory Intelligence Engine</span>
            </div>
            <h2 className="mt-1.5 text-lg font-semibold text-slate-100">
              AI Smart Waste & Clearance Advisor
            </h2>
            <p className="mt-1 text-sm text-slate-300">
              Evaluates live SQLite stock counts, expiry windows, and sales velocity in ₹ to explain risk drivers and recommend practical markdowns, FIFO shelf rotation, and purchase order adjustments.
            </p>
            <p className="mt-2.5 text-xs text-slate-400 tabular-nums">
              Database snapshot: <strong className="text-slate-200">{formatNumber(products.filter((p) => p.quantity > 0).length)}</strong> active products ·{' '}
              <strong className="text-slate-200">{formatNumber(atRiskCount)}</strong> with projected unsold stock ·{' '}
              <strong className="text-rose-300">{formatCurrency(totalEstimatedWaste)}</strong> estimated waste cost
            </p>
          </div>

          <button
            type="button"
            disabled={analyzing}
            onClick={handleRunAnalysis}
            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-cyan-400 via-blue-500 to-violet-500 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-[0_0_24px_rgba(56,189,248,0.25)] transition-transform hover:brightness-105 active:scale-[0.98] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {analyzing ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                Analyzing Database...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                {record
                  ? record.isFresh
                    ? 'Regenerate Analysis'
                    : 'Regenerate Outdated Analysis'
                  : 'Analyze Inventory with Gemini'}
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-rose-500/35 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}
      </div>

      <AnimatePresence mode="wait">
        {analyzing ? (
          <motion.div
            key="ai-analyzing-state"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="rounded-xl border border-cyan-500/30 bg-slate-900/80 p-8 text-center backdrop-blur-md"
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-cyan-400/40 bg-cyan-500/10">
              <RefreshCw className="h-5 w-5 animate-spin text-cyan-300" />
            </div>
            <h3 className="mt-4 text-sm font-semibold text-slate-100">
              Evaluating Inventory Risk & Margin Opportunities
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Inspecting expiry horizons, recorded daily off-take, and ₹ cost exposure across active SKUs...
            </p>
            <div className="mx-auto mt-5 h-1.5 max-w-md overflow-hidden rounded-full bg-slate-800">
              <motion.div
                initial={{ x: '-100%' }}
                animate={{ x: '100%' }}
                transition={{ repeat: Infinity, duration: 1.3, ease: 'easeInOut' }}
                className="h-full w-1/2 rounded-full bg-gradient-to-r from-cyan-400 via-blue-500 to-violet-500"
              />
            </div>
          </motion.div>
        ) : loadingLatest && !record ? (
          <motion.div key="ai-skeleton" className="space-y-4">
            <div className="h-32 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
            <div className="h-64 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
          </motion.div>
        ) : !record ? (
          <motion.div
            key="ai-empty"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="rounded-xl border border-slate-800 bg-slate-900/70 px-6 py-12 text-center"
          >
            <p className="text-sm font-medium text-slate-200">No AI analysis generated yet</p>
            <p className="mt-1 text-xs text-slate-400">
              Click "Analyze Inventory with Gemini" above to inspect current expiry risks in ₹ using actual database records.
            </p>
          </motion.div>
        ) : (
          <motion.div
            key={`ai-results-${record.id}-${record.isFresh ? 'fresh' : 'stale'}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
            className="space-y-6"
          >
            {!record.isFresh && (
              <div className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <div className="space-y-0.5 text-xs">
                    <div className="font-semibold text-amber-200">
                      AI Analysis Outdated — Not Synced with Latest Store State
                    </div>
                    <p className="text-amber-100/80">
                      {record.staleReason || 'Inventory or sales data changed after this analysis was generated.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={handleRunAnalysis}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-300 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Regenerate Now
                </button>
              </div>
            )}

            <div
              className={`rounded-xl border bg-slate-900/75 p-6 backdrop-blur-md ${
                record.isFresh ? 'border-slate-800/90' : 'border-amber-500/30 opacity-85'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-sm font-semibold text-slate-100">Executive Summary</h3>
                  {record.isFresh ? (
                    <span className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      Up to Date
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                      <AlertTriangle className="h-3 w-3" />
                      Outdated
                    </span>
                  )}
                </div>
                <span className="text-xs text-slate-400 font-mono tabular-nums">
                  Generated {formatDisplayDate(record.generated_at)} · {record.product_count_analyzed} SKUs analyzed ·{' '}
                  {formatCurrency(record.total_risk_value)} exposure
                </span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-200">
                {record.analysis.executiveSummary}
              </p>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-400">
                {record.analysis.storeRiskOverview}
              </p>
            </div>

            <div
              className={`rounded-xl border bg-slate-900/75 backdrop-blur-md ${
                record.isFresh ? 'border-slate-800/90' : 'border-amber-500/25 opacity-85'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-6 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Product-Level Risk Explanations & Action Plan
                  </h3>
                  <p className="text-xs text-slate-400">
                    Click any recommendation to expand supporting merchandising & supplier reorder details
                  </p>
                </div>

                <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/80 p-1">
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                      filterMode === 'all' ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    All ({recommendations.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('urgent')}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                      filterMode === 'urgent' ? 'bg-rose-500/20 text-rose-300' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Urgent Only ({recommendations.filter((r) => r.riskLevel === 'Critical' || r.riskLevel === 'High').length})
                  </button>
                </div>
              </div>

              {visibleRecommendations.length === 0 ? (
                <div className="px-6 py-8 text-sm text-slate-400">
                  No recommendations match the selected filter.
                </div>
              ) : (
                <div className="divide-y divide-slate-800/70">
                  {visibleRecommendations.map((rec, idx) => {
                    const key = `${rec.productId}-${idx}`;
                    const styles = getRiskStyles(rec.riskLevel);
                    const isUrgent = rec.riskLevel === 'Critical' || rec.riskLevel === 'High';
                    const isOpen = expandedMap[key] ?? idx < 2;

                    return (
                      <motion.div
                        key={key}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, delay: idx * 0.03 }}
                        className={`px-6 py-4 transition-colors ${
                          isUrgent ? 'bg-rose-500/[0.03]' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleExpanded(key)}
                          className="flex w-full items-start justify-between gap-4 text-left"
                        >
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <h4 className="text-sm font-semibold text-slate-100">{rec.productName}</h4>
                              <span
                                className={`inline-block rounded-md border px-2 py-0.5 text-xs font-medium ${styles.bg} ${styles.text} ${styles.border}`}
                              >
                                {rec.riskLevel}
                              </span>
                              {rec.suggestedDiscountPercent !== null && rec.suggestedDiscountPercent > 0 && (
                                <span className="font-mono text-xs font-semibold tabular-nums text-cyan-300">
                                  Suggested Markdown: {rec.suggestedDiscountPercent}% off
                                </span>
                              )}
                              {rec.level1NormalMarkdown?.applicable &&
                                rec.level1NormalMarkdown.recommendedPriceInr !== null &&
                                rec.level1NormalMarkdown.expectedProfitPerUnitInr !== null && (
                                  <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300 tabular-nums">
                                    L1: {formatCurrency(rec.level1NormalMarkdown.recommendedPriceInr)} (+{formatCurrency(rec.level1NormalMarkdown.expectedProfitPerUnitInr)})
                                  </span>
                                )}
                              {rec.level2MinProfitClearance?.applicable &&
                                rec.level2MinProfitClearance.recommendedPriceInr !== null &&
                                rec.level2MinProfitClearance.expectedProfitPerUnitInr !== null && (
                                  <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] text-amber-300 tabular-nums">
                                    L2: {formatCurrency(rec.level2MinProfitClearance.recommendedPriceInr)} (+{formatCurrency(rec.level2MinProfitClearance.expectedProfitPerUnitInr)})
                                  </span>
                                )}
                              {rec.level3EmergencyLossClearance && (
                                <span
                                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
                                    rec.level3EmergencyLossClearance.applicable
                                      ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                                      : 'border-slate-700 bg-slate-800/70 text-slate-300'
                                  }`}
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  {rec.level3EmergencyLossClearance.applicable
                                    ? 'L3: Emergency Last-Resort Option'
                                    : 'L3: Not Needed'}
                                </span>
                              )}
                            </div>
                            <p className="text-sm text-slate-300">{rec.whyAtRisk}</p>
                          </div>

                          <ChevronDown
                            className={`mt-1 h-4 w-4 shrink-0 text-slate-400 transition-transform duration-150 ${
                              isOpen ? 'rotate-180 text-cyan-300' : ''
                            }`}
                          />
                        </button>

                        <AnimatePresence>
                          {isOpen && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.2 }}
                              className="overflow-hidden"
                            >
                              <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-800/80 pt-3.5 text-xs md:grid-cols-3">
                                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                                  <span className="block font-semibold text-cyan-300">Primary Action</span>
                                  <span className="mt-1 block leading-relaxed text-slate-300">
                                    {rec.primaryAction}
                                  </span>
                                </div>
                                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                                  <span className="block font-semibold text-violet-300">Merchandising & FIFO</span>
                                  <span className="mt-1 block leading-relaxed text-slate-300">
                                    {rec.merchandisingAction}
                                  </span>
                                </div>
                                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                                  <span className="block font-semibold text-emerald-300">Reorder Guidance</span>
                                  <span className="mt-1 block leading-relaxed text-slate-300">
                                    {rec.reorderGuidance}
                                  </span>
                                </div>
                              </div>

                              {(rec.level1NormalMarkdown || rec.level2MinProfitClearance) && (
                                <div className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
                                  {rec.level1NormalMarkdown && (
                                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/[0.05] p-3.5">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="font-semibold text-emerald-300">
                                          {rec.level1NormalMarkdown.label}
                                        </span>
                                        {rec.level1NormalMarkdown.applicable &&
                                        rec.level1NormalMarkdown.discountPercent !== null ? (
                                          <span className="rounded border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-200 tabular-nums">
                                            {rec.level1NormalMarkdown.discountPercent > 0
                                              ? `${rec.level1NormalMarkdown.discountPercent}% off`
                                              : 'Regular Price'}
                                          </span>
                                        ) : (
                                          <span className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                                            Unavailable
                                          </span>
                                        )}
                                      </div>
                                      {rec.level1NormalMarkdown.applicable &&
                                        rec.level1NormalMarkdown.recommendedPriceInr !== null &&
                                        rec.level1NormalMarkdown.expectedProfitPerUnitInr !== null && (
                                          <div className="mt-2 grid grid-cols-3 gap-2 rounded border border-emerald-500/20 bg-slate-950/60 px-2.5 py-2 font-mono tabular-nums">
                                            <div>
                                              <span className="block text-[10px] text-slate-400">Selling Price</span>
                                              <span className="text-slate-100">
                                                {formatCurrency(rec.level1NormalMarkdown.recommendedPriceInr)}
                                              </span>
                                            </div>
                                            <div>
                                              <span className="block text-[10px] text-slate-400">Purchase Cost</span>
                                              <span className="text-slate-300">
                                                {formatCurrency(rec.level1NormalMarkdown.purchaseCostInr)}
                                              </span>
                                            </div>
                                            <div>
                                              <span className="block text-[10px] text-slate-400">Profit / unit</span>
                                              <span className="text-emerald-300">
                                                +{formatCurrency(rec.level1NormalMarkdown.expectedProfitPerUnitInr)}
                                              </span>
                                            </div>
                                          </div>
                                        )}
                                      <p className="mt-2 leading-relaxed text-slate-300">
                                        {rec.level1NormalMarkdown.guidance}
                                      </p>
                                    </div>
                                  )}

                                  {rec.level2MinProfitClearance && (
                                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.05] p-3.5">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="font-semibold text-amber-300">
                                          {rec.level2MinProfitClearance.label}
                                        </span>
                                        {rec.level2MinProfitClearance.applicable &&
                                        rec.level2MinProfitClearance.discountPercent !== null ? (
                                          <span className="rounded border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-200 tabular-nums">
                                            {rec.level2MinProfitClearance.discountPercent}% off
                                          </span>
                                        ) : (
                                          <span className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                                            Unavailable / Not Needed
                                          </span>
                                        )}
                                      </div>
                                      {rec.level2MinProfitClearance.applicable &&
                                        rec.level2MinProfitClearance.recommendedPriceInr !== null &&
                                        rec.level2MinProfitClearance.expectedProfitPerUnitInr !== null && (
                                          <div className="mt-2 grid grid-cols-3 gap-2 rounded border border-amber-500/20 bg-slate-950/60 px-2.5 py-2 font-mono tabular-nums">
                                            <div>
                                              <span className="block text-[10px] text-slate-400">Selling Price</span>
                                              <span className="text-slate-100">
                                                {formatCurrency(rec.level2MinProfitClearance.recommendedPriceInr)}
                                              </span>
                                            </div>
                                            <div>
                                              <span className="block text-[10px] text-slate-400">Purchase Cost</span>
                                              <span className="text-slate-300">
                                                {formatCurrency(rec.level2MinProfitClearance.purchaseCostInr)}
                                              </span>
                                            </div>
                                            <div>
                                              <span className="block text-[10px] text-slate-400">Profit / unit</span>
                                              <span className="text-amber-300">
                                                +{formatCurrency(rec.level2MinProfitClearance.expectedProfitPerUnitInr)}
                                              </span>
                                            </div>
                                          </div>
                                        )}
                                      <p className="mt-2 leading-relaxed text-slate-300">
                                        {rec.level2MinProfitClearance.guidance}
                                      </p>
                                    </div>
                                  )}
                                </div>
                              )}

                              {rec.alternativeActions && rec.alternativeActions.length > 0 && (
                                <div className="mt-3 rounded-lg border border-violet-500/25 bg-violet-500/[0.04] p-3.5 text-xs">
                                  <span className="block font-semibold text-violet-300">
                                    Alternative Actions Before Any Loss-Making Clearance
                                  </span>
                                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-300">
                                    {rec.alternativeActions.map((alt, altIdx) => (
                                      <li key={altIdx}>{alt}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {rec.level3EmergencyLossClearance && (
                                <div
                                  className={`mt-3 rounded-lg border p-4 text-xs ${
                                    rec.level3EmergencyLossClearance.applicable
                                      ? 'border-rose-500/45 bg-rose-950/30'
                                      : 'border-slate-700/80 bg-slate-950/60'
                                  }`}
                                >
                                  <div
                                    className={`flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ${
                                      rec.level3EmergencyLossClearance.applicable
                                        ? 'border-rose-500/25'
                                        : 'border-slate-800'
                                    }`}
                                  >
                                    <div
                                      className={`flex items-center gap-2 font-semibold ${
                                        rec.level3EmergencyLossClearance.applicable ? 'text-rose-200' : 'text-slate-200'
                                      }`}
                                    >
                                      <AlertTriangle
                                        className={`h-4 w-4 ${
                                          rec.level3EmergencyLossClearance.applicable ? 'text-rose-400' : 'text-slate-400'
                                        }`}
                                      />
                                      <span>{rec.level3EmergencyLossClearance.label}</span>
                                    </div>
                                    <span
                                      className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                        rec.level3EmergencyLossClearance.applicable
                                          ? 'border-rose-400/40 bg-rose-500/20 text-rose-200'
                                          : 'border-slate-700 bg-slate-800/80 text-slate-300'
                                      }`}
                                    >
                                      {rec.level3EmergencyLossClearance.applicable
                                        ? 'Optional Scenario · Human Approval Required'
                                        : 'Unavailable / Not Needed'}
                                    </span>
                                  </div>

                                  {!rec.level3EmergencyLossClearance.applicable ? (
                                    <p className="mt-2.5 leading-relaxed text-slate-300">
                                      {rec.level3EmergencyLossClearance.basisSummary}
                                    </p>
                                  ) : rec.level3EmergencyLossClearance.insufficientDataReason ? (
                                    <div className="mt-2.5 space-y-2 text-rose-100/90">
                                      <p className="leading-relaxed">
                                        {rec.level3EmergencyLossClearance.insufficientDataReason}
                                      </p>
                                      <p className="font-mono text-[11px] text-rose-200 tabular-nums">
                                        Purchase Cost: {formatCurrency(rec.level3EmergencyLossClearance.purchaseCostPerUnitInr)}/{rec.level3EmergencyLossClearance.unit} · Potential Full Write-Off ({formatNumber(rec.level3EmergencyLossClearance.quantityToClear)} {rec.level3EmergencyLossClearance.unit}):{' '}
                                        {formatCurrency(rec.level3EmergencyLossClearance.potentialFullWriteOffInr)}
                                      </p>
                                    </div>
                                  ) : (
                                    rec.level3EmergencyLossClearance.leastLossOption &&
                                    rec.level3EmergencyLossClearance.deepestClearanceOption && (
                                      <div className="mt-3 space-y-3">
                                        <div className="grid grid-cols-2 gap-2 rounded border border-rose-500/25 bg-slate-950/70 p-2.5 font-mono tabular-nums sm:grid-cols-4">
                                          <div>
                                            <span className="block text-[10px] text-slate-400">Purchase Cost / unit</span>
                                            <span className="text-slate-100">
                                              {formatCurrency(rec.level3EmergencyLossClearance.purchaseCostPerUnitInr)}
                                            </span>
                                          </div>
                                          <div>
                                            <span className="block text-[10px] text-slate-400">Proposed Price Range</span>
                                            <span className="text-rose-200">
                                              {formatCurrency(rec.level3EmergencyLossClearance.leastLossOption.sellingPriceInr)} –{' '}
                                              {formatCurrency(rec.level3EmergencyLossClearance.deepestClearanceOption.sellingPriceInr)}
                                            </span>
                                          </div>
                                          <div>
                                            <span className="block text-[10px] text-slate-400">
                                              Qty to Clear ({rec.level3EmergencyLossClearance.unit})
                                            </span>
                                            <span className="text-slate-100">
                                              {formatNumber(rec.level3EmergencyLossClearance.quantityToClear)}
                                            </span>
                                          </div>
                                          <div>
                                            <span className="block text-[10px] text-slate-400">Full Unsold Write-Off</span>
                                            <span className="text-rose-300">
                                              {formatCurrency(rec.level3EmergencyLossClearance.potentialFullWriteOffInr)}
                                            </span>
                                          </div>
                                        </div>

                                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                          <div className="rounded border border-rose-500/30 bg-slate-950/75 p-3">
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="font-semibold text-rose-200">
                                                1. Least-Loss Option (Try First)
                                              </span>
                                              <span className="font-mono text-[11px] text-rose-300">
                                                {rec.level3EmergencyLossClearance.leastLossOption.discountPercent}% off
                                              </span>
                                            </div>
                                            <div className="mt-1.5 space-y-0.5 font-mono text-[11px] tabular-nums text-slate-300">
                                              <div>
                                                Selling Price:{' '}
                                                <strong className="text-slate-100">
                                                  {formatCurrency(rec.level3EmergencyLossClearance.leastLossOption.sellingPriceInr)}
                                                </strong>{' '}
                                                (Loss:{' '}
                                                <strong className="text-rose-300">
                                                  {formatCurrency(rec.level3EmergencyLossClearance.leastLossOption.lossPerUnitInr)}/{rec.level3EmergencyLossClearance.unit}
                                                </strong>)
                                              </div>
                                              <div>
                                                Est. Total Loss:{' '}
                                                <strong className="text-rose-300">
                                                  {formatCurrency(rec.level3EmergencyLossClearance.leastLossOption.estimatedTotalLossInr)}
                                                </strong>{' '}
                                                vs {formatCurrency(rec.level3EmergencyLossClearance.potentialFullWriteOffInr)} write-off (recovers{' '}
                                                <strong className="text-emerald-300">
                                                  {formatCurrency(rec.level3EmergencyLossClearance.leastLossOption.cashRecoveredInr)}
                                                </strong>)
                                              </div>
                                            </div>
                                          </div>

                                          <div className="rounded border border-rose-500/25 bg-slate-950/60 p-3">
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="font-semibold text-rose-200">
                                                2. Deeper Clearance Bound
                                              </span>
                                              <span className="font-mono text-[11px] text-rose-300">
                                                {rec.level3EmergencyLossClearance.deepestClearanceOption.discountPercent}% off
                                              </span>
                                            </div>
                                            <div className="mt-1.5 space-y-0.5 font-mono text-[11px] tabular-nums text-slate-300">
                                              <div>
                                                Selling Price:{' '}
                                                <strong className="text-slate-100">
                                                  {formatCurrency(rec.level3EmergencyLossClearance.deepestClearanceOption.sellingPriceInr)}
                                                </strong>{' '}
                                                (Loss:{' '}
                                                <strong className="text-rose-300">
                                                  {formatCurrency(rec.level3EmergencyLossClearance.deepestClearanceOption.lossPerUnitInr)}/{rec.level3EmergencyLossClearance.unit}
                                                </strong>)
                                              </div>
                                              <div>
                                                Est. Total Loss:{' '}
                                                <strong className="text-rose-300">
                                                  {formatCurrency(rec.level3EmergencyLossClearance.deepestClearanceOption.estimatedTotalLossInr)}
                                                </strong>{' '}
                                                vs {formatCurrency(rec.level3EmergencyLossClearance.potentialFullWriteOffInr)} write-off (recovers{' '}
                                                <strong className="text-emerald-300">
                                                  {formatCurrency(rec.level3EmergencyLossClearance.deepestClearanceOption.cashRecoveredInr)}
                                                </strong>)
                                              </div>
                                            </div>
                                          </div>
                                        </div>

                                        <p className="text-[11px] leading-relaxed text-rose-100/85">
                                          {rec.level3EmergencyLossClearance.basisSummary}
                                        </p>
                                      </div>
                                    )
                                  )}

                                  <p className="mt-2.5 border-t border-rose-500/20 pt-2 text-[11px] font-medium text-rose-200">
                                    {rec.level3EmergencyLossClearance.approvalNotice}
                                  </p>
                                </div>
                              )}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </motion.div>
                    );
                  })}
                </div>
              )}
            </div>

            {record.analysis.categoryInsights.length > 0 && (
              <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-6 backdrop-blur-md">
                <h3 className="border-b border-slate-800 pb-3 text-sm font-semibold text-slate-100">
                  Category-Level Observations
                </h3>
                <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                  {record.analysis.categoryInsights.map((cat, idx) => (
                    <div
                      key={`${cat.category}-${idx}`}
                      className="rounded-xl border border-slate-800 bg-slate-950/50 p-4"
                    >
                      <h4 className="text-xs font-semibold text-slate-100">{cat.category}</h4>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{cat.observation}</p>
                      <p className="mt-2 text-xs font-medium text-cyan-300">{cat.action}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-800/90 bg-slate-900/60 px-5 py-3.5 text-xs text-slate-400">
              <strong className="text-slate-200">Forecast Disclaimer: </strong>
              {record.analysis.methodologyNote}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
