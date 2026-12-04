import { motion } from 'motion/react';
import { ArrowRight, Sparkles } from 'lucide-react';
import type { AiAnalysisRecord, DashboardSummary, ProductWithRisk } from '../../shared/types.ts';
import {
  formatCurrency,
  formatDaysRemaining,
  formatDisplayDate,
  formatNumber,
  getRiskStyles,
} from '../lib/api.ts';
import { AnimatedCounter } from './AnimatedCounter.tsx';
import {
  CategoryWasteChart,
  ExpiryHorizonChart,
  RiskDistributionDonut,
  SalesTrendChart,
} from './Charts.tsx';

interface DashboardViewProps {
  data: DashboardSummary | null;
  products: ProductWithRisk[];
  latestAi: AiAnalysisRecord | null;
  loading: boolean;
  onNavigate: (tab: 'inventory' | 'csv' | 'sales' | 'ai' | 'reports') => void;
  onInspectProduct: (product: ProductWithRisk) => void;
  onAddProduct: () => void;
}

export function DashboardView({
  data,
  products,
  latestAi,
  loading,
  onNavigate,
  onInspectProduct,
  onAddProduct,
}: DashboardViewProps) {
  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {[...Array(5)].map((_, idx) => (
            <div
              key={idx}
              className="h-28 animate-pulse rounded-xl border border-slate-800/80 bg-slate-900/60"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="h-80 animate-pulse rounded-xl border border-slate-800/80 bg-slate-900/60" />
          <div className="h-80 animate-pulse rounded-xl border border-slate-800/80 bg-slate-900/60" />
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-8 text-center">
        <p className="text-sm text-slate-300">Unable to load dashboard metrics.</p>
      </div>
    );
  }

  const kpis = [
    {
      label: 'Total Products',
      value: data.totalProducts,
      mode: 'number' as const,
      sub: `Cost value ${formatCurrency(data.totalInventoryCostValue)}`,
      tone: 'text-slate-100',
      accent: 'from-cyan-500/20 to-transparent',
    },
    {
      label: 'Inventory Quantity',
      value: data.totalQuantity,
      mode: 'number' as const,
      sub: `Retail value ${formatCurrency(data.totalInventoryRetailValue)}`,
      tone: 'text-sky-300',
      accent: 'from-blue-500/20 to-transparent',
    },
    {
      label: 'Expiring Soon (≤ 5 Days)',
      value: data.expiringSoonCount,
      mode: 'number' as const,
      sub: data.expiredCount > 0 ? `${data.expiredCount} already expired` : 'No expired stock',
      tone: data.expiringSoonCount > 0 ? 'text-amber-300' : 'text-emerald-300',
      accent: data.expiringSoonCount > 0 ? 'from-amber-500/20 to-transparent' : 'from-emerald-500/20 to-transparent',
    },
    {
      label: 'High-Risk Products',
      value: data.highRiskCount,
      mode: 'number' as const,
      sub: 'Score ≥ 50 or expired',
      tone: data.highRiskCount > 0 ? 'text-orange-300' : 'text-emerald-300',
      accent: data.highRiskCount > 0 ? 'from-orange-500/20 to-transparent' : 'from-emerald-500/20 to-transparent',
    },
    {
      label: 'Estimated Value at Risk',
      value: data.estimatedValueAtRisk,
      mode: 'currency' as const,
      sub: `${formatCurrency(data.potentialLostRevenue)} retail exposure`,
      tone: data.estimatedValueAtRisk > 0 ? 'text-rose-300' : 'text-emerald-300',
      accent: data.estimatedValueAtRisk > 0 ? 'from-rose-500/20 to-transparent' : 'from-emerald-500/20 to-transparent',
    },
  ];

  return (
    <div className="space-y-6">
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {kpis.map((kpi, idx) => (
          <motion.div
            key={kpi.label}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, delay: idx * 0.04 }}
            className="relative overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/75 px-5 py-4 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-slate-700"
          >
            <div className={`pointer-events-none absolute inset-x-0 top-0 h-12 bg-gradient-to-b ${kpi.accent} opacity-40`} />
            <p className="relative text-xs font-medium text-slate-400">{kpi.label}</p>
            <p className={`relative mt-2 font-mono text-2xl font-semibold tabular-nums ${kpi.tone}`}>
              <AnimatedCounter value={kpi.value} mode={kpi.mode} />
            </p>
            <p className="relative mt-1.5 text-xs text-slate-400 tabular-nums">{kpi.sub}</p>
          </motion.div>
        ))}
      </section>

      <section
        className={`rounded-xl border p-5 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] ${
          latestAi && !latestAi.isFresh
            ? 'border-amber-500/35 bg-gradient-to-r from-slate-900/90 via-slate-900/80 to-amber-950/25'
            : 'border-violet-500/25 bg-gradient-to-r from-slate-900/90 via-slate-900/80 to-violet-950/35'
        }`}
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-violet-300">
              <Sparkles className="h-3.5 w-3.5" />
              <span>AI Inventory Intelligence</span>
              {latestAi && (
                <>
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                      latestAi.isFresh
                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                        : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {latestAi.isFresh ? 'Up to Date' : 'Outdated'}
                  </span>
                  <span className="font-mono font-normal text-slate-400">
                    · Last analyzed {formatDisplayDate(latestAi.generated_at)}
                  </span>
                </>
              )}
            </div>
            {latestAi ? (
              <>
                {!latestAi.isFresh && (
                  <p className="text-xs text-amber-200">
                    {latestAi.staleReason ||
                      'Inventory or sales changed after this analysis. Regenerate recommendations for current figures.'}
                  </p>
                )}
                <p
                  className={`text-sm leading-relaxed ${
                    latestAi.isFresh ? 'text-slate-200' : 'text-slate-300/80'
                  }`}
                >
                  {latestAi.analysis.executiveSummary}
                </p>
                {latestAi.analysis.productRecommendations.length > 0 && (
                  <p className="text-xs text-slate-400">
                    Top priority:{' '}
                    <strong className={latestAi.isFresh ? 'text-cyan-300' : 'text-slate-300'}>
                      {latestAi.analysis.productRecommendations[0].productName}
                    </strong>{' '}
                    — {latestAi.analysis.productRecommendations[0].primaryAction}
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-slate-300">
                Run Gemini AI analysis on your live SQLite inventory ({formatNumber(data.highRiskCount)} high-risk items,{' '}
                {formatCurrency(data.estimatedValueAtRisk)} estimated waste exposure) for markdown, FIFO rotation, and supplier indent recommendations.
              </p>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('ai')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-slate-950 transition-transform hover:brightness-105 active:scale-[0.98] whitespace-nowrap ${
                latestAi && !latestAi.isFresh
                  ? 'bg-gradient-to-r from-amber-300 to-orange-400 shadow-[0_0_20px_rgba(251,191,36,0.22)]'
                  : 'bg-gradient-to-r from-cyan-400 to-blue-500 shadow-[0_0_20px_rgba(56,189,248,0.22)]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {!latestAi
                ? 'Run Gemini Analysis'
                : latestAi.isFresh
                  ? 'Open AI Advisor'
                  : 'Regenerate Analysis'}
            </button>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-5 backdrop-blur-md">
          <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
            <h2 className="text-sm font-semibold text-slate-100">Expiry & Waste Horizon</h2>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-medium text-cyan-400 hover:text-cyan-300 whitespace-nowrap"
            >
              View full inventory
            </button>
          </div>
          <ExpiryHorizonChart buckets={data.expiryBuckets} />
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-5 backdrop-blur-md">
          <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
            <h2 className="text-sm font-semibold text-slate-100">Category Stock & Waste Exposure</h2>
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              As of {formatDisplayDate(data.todayDate)}
            </span>
          </div>
          <CategoryWasteChart data={data.categoryBreakdown} />
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-5 backdrop-blur-md xl:col-span-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Priority Products Requiring Attention</h2>
              <p className="text-xs text-slate-400">
                Click any product row to open the risk breakdown and action controls
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
            >
              Full Report
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {data.topRiskProducts.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-slate-300">No active in-stock products found.</p>
              <button
                type="button"
                onClick={onAddProduct}
                className="mt-3 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                Add First Product
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                    <th className="pb-2.5 pr-4">Product</th>
                    <th className="pb-2.5 px-3 text-right">Stock</th>
                    <th className="pb-2.5 px-3 text-right">Expiry</th>
                    <th className="pb-2.5 px-3 text-right">Pred. Unsold</th>
                    <th className="pb-2.5 px-3 text-right">Waste Value</th>
                    <th className="pb-2.5 pl-3 text-right">Risk</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {data.topRiskProducts.map((item) => {
                    const styles = getRiskStyles(item.riskLevel);
                    return (
                      <tr
                        key={item.id}
                        onClick={() => onInspectProduct(item)}
                        className="cursor-pointer transition-colors hover:bg-slate-800/45"
                      >
                        <td className="py-2.5 pr-4">
                          <div className="font-medium text-slate-100">{item.name}</div>
                          <div className="text-xs text-slate-400">
                            {item.category} · {item.avg_daily_sales} {item.unit}/day avg
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                          {formatNumber(item.quantity)} {item.unit}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-300 whitespace-nowrap">
                          <div>{formatDisplayDate(item.expiry_date)}</div>
                          <div className="text-slate-400">{formatDaysRemaining(item.daysRemaining)}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-300 whitespace-nowrap">
                          {formatNumber(item.predictedUnsoldUnits)} {item.unit}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-medium tabular-nums text-slate-100">
                          {formatCurrency(item.estimatedWasteValue)}
                        </td>
                        <td className="pl-3 py-2.5 text-right">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums whitespace-nowrap ${styles.bg} ${styles.text} ${styles.border}`}
                          >
                            {item.riskLevel} · {item.wasteRiskScore}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-6">
          <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-5 backdrop-blur-md">
            <div className="mb-4 border-b border-slate-800 pb-3">
              <h2 className="text-sm font-semibold text-slate-100">Risk Distribution</h2>
            </div>
            <RiskDistributionDonut products={products} />
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-5 backdrop-blur-md">
            <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-3">
              <h2 className="text-sm font-semibold text-slate-100">Sales Velocity</h2>
              <button
                type="button"
                onClick={() => onNavigate('sales')}
                className="text-xs font-medium text-cyan-400 hover:text-cyan-300 whitespace-nowrap"
              >
                Record sale
              </button>
            </div>
            <SalesTrendChart points={data.recentSalesTrend} />
          </div>
        </div>
      </section>
    </div>
  );
}
