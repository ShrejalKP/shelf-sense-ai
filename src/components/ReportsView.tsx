import { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import type { ReportSummary } from '../../shared/types.ts';
import {
  api,
  formatCurrency,
  formatDaysRemaining,
  formatDisplayDate,
  formatNumber,
  getRiskStyles,
} from '../lib/api.ts';
import { AnimatedCounter } from './AnimatedCounter.tsx';

interface ReportsViewProps {
  refreshKey?: number;
}

export function ReportsView({ refreshKey = 0 }: ReportsViewProps) {
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getReports();
        if (active) setReport(res);
      } catch (err: unknown) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load report.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [refreshKey]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-36 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
        <div className="h-72 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="rounded-xl border border-rose-500/35 bg-rose-500/15 p-6 text-sm text-rose-200">
        {error || 'Report data unavailable.'}
      </div>
    );
  }

  const { dailySummary, highRiskProducts, allProductsAtRisk, latestAiAnalysis } = report;
  const formattedToday = formatDisplayDate(report.todayDate);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-6 backdrop-blur-md">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Daily Inventory & Waste Risk Report
            </h2>
            <p className="mt-0.5 text-xs text-slate-400 font-mono tabular-nums">
              Report Date: {formattedToday} · Generated from live SQLite records (INR)
            </p>
          </div>
          <div className="no-print flex items-center gap-3">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white whitespace-nowrap"
            >
              <Printer className="h-4 w-4" />
              Print Report
            </button>
            <button
              type="button"
              onClick={() => {
                void api.downloadCsvReport(formattedToday).catch((err: unknown) => {
                  setError(err instanceof Error ? err.message : 'Failed to export CSV report.');
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:brightness-105 whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              Export CSV Report
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-slate-800 pt-5 sm:grid-cols-3 lg:grid-cols-6">
          <div>
            <p className="text-xs text-slate-400">Active SKUs</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-100">
              <AnimatedCounter value={dailySummary.totalProducts} />
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Total Stock Units</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-100">
              <AnimatedCounter value={dailySummary.totalUnits} />
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Inventory Cost Value</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-100">
              <AnimatedCounter value={dailySummary.totalInventoryCostValue} mode="currency" />
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">High / Critical Items</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-orange-300">
              <AnimatedCounter value={dailySummary.highRiskCount} />
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Est. Waste Value (Cost)</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-rose-300">
              <AnimatedCounter value={dailySummary.estimatedWasteValueCost} mode="currency" />
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Sales Logged Today</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-cyan-300">
              {formatNumber(dailySummary.salesTodayUnits)}u · {formatCurrency(dailySummary.salesTodayRevenue)}
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 backdrop-blur-md">
        <div className="border-b border-slate-800 px-6 py-4">
          <h3 className="text-sm font-semibold text-slate-100">
            High-Risk & Critical Product Report ({highRiskProducts.length})
          </h3>
          <p className="text-xs text-slate-400">
            Products with waste-risk score ≥ 50 or past expiry date, paired with deterministic action guidance
          </p>
        </div>

        {highRiskProducts.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-400">
            No High or Critical risk products currently in stock.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/50 text-xs font-medium text-slate-400">
                  <th className="px-4 py-3">Product</th>
                  <th className="px-3 py-3 text-right">Stock</th>
                  <th className="px-3 py-3 text-right">Days Left</th>
                  <th className="px-3 py-3 text-right">Pred. Unsold</th>
                  <th className="px-3 py-3 text-right">Waste Cost (₹)</th>
                  <th className="px-3 py-3 text-right">Risk</th>
                  <th className="px-4 py-3">Recommended Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {highRiskProducts.map((item) => {
                  const styles = getRiskStyles(item.riskLevel);
                  return (
                    <tr key={item.id} className="hover:bg-slate-800/35">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-100">{item.name}</div>
                        <div className="text-xs text-slate-400">
                          {item.category} · {formatDisplayDate(item.expiry_date)}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                        {formatNumber(item.quantity)} {item.unit}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-300 whitespace-nowrap">
                        {formatDaysRemaining(item.daysRemaining)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-medium tabular-nums text-rose-300 whitespace-nowrap">
                        {formatNumber(item.predictedUnsoldUnits)} {item.unit}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-100 whitespace-nowrap">
                        {formatCurrency(item.estimatedWasteValue)}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums whitespace-nowrap ${styles.bg} ${styles.text} ${styles.border}`}
                        >
                          {item.riskLevel} · {item.wasteRiskScore}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-300 max-w-sm">
                        {item.deterministicAction}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-6 backdrop-blur-md">
          <h3 className="border-b border-slate-800 pb-3 text-sm font-semibold text-slate-100">
            Estimated Waste Value Breakdown (INR)
          </h3>
          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-slate-400">Total Inventory Value (Purchase Cost)</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-100">
                {formatCurrency(dailySummary.totalInventoryCostValue)}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-400">Total Inventory Value (Selling Price)</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-100">
                {formatCurrency(dailySummary.totalInventoryRetailValue)}
              </dd>
            </div>
            <div className="flex items-center justify-between border-t border-slate-800 pt-3">
              <dt className="font-medium text-slate-200">Estimated Waste Value (Purchase Cost)</dt>
              <dd className="font-mono font-semibold tabular-nums text-rose-300">
                {formatCurrency(dailySummary.estimatedWasteValueCost)}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-400">Potential Lost Retail Revenue</dt>
              <dd className="font-mono font-medium tabular-nums text-orange-300">
                {formatCurrency(dailySummary.estimatedWasteValueRetail)}
              </dd>
            </div>
            <div className="flex items-center justify-between border-t border-slate-800 pt-3">
              <dt className="text-slate-400">Products with Predicted Unsold Stock</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-100">
                {formatNumber(allProductsAtRisk.length)}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-6 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <h3 className="text-sm font-semibold text-slate-100">
              Latest Gemini AI Recommended Actions
            </h3>
            {latestAiAnalysis && (
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                  latestAiAnalysis.isFresh
                    ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                }`}
              >
                {latestAiAnalysis.isFresh ? 'Up to Date' : 'Outdated'}
              </span>
            )}
          </div>
          {!latestAiAnalysis ? (
            <p className="mt-4 text-sm text-slate-400">
              No saved Gemini AI analysis yet. Run an analysis in the AI Waste Advisor tab to include AI recommendations in this report.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              <p className="text-xs text-slate-400 font-mono tabular-nums">
                Analyzed {formatDisplayDate(latestAiAnalysis.generated_at)}
              </p>
              {!latestAiAnalysis.isFresh && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  {latestAiAnalysis.staleReason ||
                    'Inventory or sales changed after this AI report. Regenerate in the AI Waste Advisor tab.'}
                </div>
              )}
              <p className={`text-sm ${latestAiAnalysis.isFresh ? 'text-slate-200' : 'text-slate-300/75'}`}>
                {latestAiAnalysis.analysis.executiveSummary}
              </p>
              <ul
                className={`space-y-2 border-t border-slate-800 pt-3 text-xs ${
                  latestAiAnalysis.isFresh ? 'text-slate-300' : 'text-slate-400'
                }`}
              >
                {latestAiAnalysis.analysis.productRecommendations.slice(0, 5).map((rec, i) => (
                  <li key={`${rec.productId}-${i}`} className="flex items-start justify-between gap-3">
                    <span>
                      <strong className="text-slate-100">{rec.productName}:</strong> {rec.primaryAction}
                    </span>
                    {rec.suggestedDiscountPercent ? (
                      <span className="font-mono font-semibold text-cyan-300 shrink-0">
                        -{rec.suggestedDiscountPercent}%
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
