import { useState } from 'react';
import { motion } from 'motion/react';
import type {
  CategoryBreakdown,
  DailySalesPoint,
  ExpiryBucket,
  ProductWithRisk,
} from '../../shared/types.ts';
import { formatCurrency, formatDisplayDate, formatNumber } from '../lib/api.ts';

export function CategoryWasteChart({ data }: { data: CategoryBreakdown[] }) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-400">
        No category inventory data available yet.
      </div>
    );
  }

  const maxVal = Math.max(
    10,
    ...data.map((d) => Math.max(d.inventoryCostValue, d.estimatedWasteValue)),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>Stock cost vs. estimated waste cost (₹)</span>
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-xs bg-sky-500/40 border border-sky-400/50" />
            Stock Value
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-xs bg-rose-500" />
            At-Risk Waste
          </span>
        </div>
      </div>

      <div className="space-y-2.5 pt-1">
        {data.map((item, idx) => {
          const totalPct = Math.max(2, Math.round((item.inventoryCostValue / maxVal) * 100));
          const wastePct =
            item.estimatedWasteValue > 0
              ? Math.max(2, Math.round((item.estimatedWasteValue / maxVal) * 100))
              : 0;
          const isHovered = hoveredIdx === idx;

          return (
            <div
              key={item.category}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className={`rounded-lg border px-3 py-2 transition-colors ${
                isHovered
                  ? 'border-slate-700 bg-slate-800/60'
                  : 'border-transparent bg-slate-950/30'
              }`}
            >
              <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-slate-200 truncate">
                  {item.category}
                  <span className="ml-2 font-normal text-slate-400">
                    {item.productCount} {item.productCount === 1 ? 'item' : 'items'} ·{' '}
                    {formatNumber(item.totalUnits)} units
                  </span>
                </span>
                <span className="font-mono tabular-nums text-slate-400 shrink-0">
                  <span className={item.estimatedWasteValue > 0 ? 'font-semibold text-rose-300' : 'text-slate-400'}>
                    {formatCurrency(item.estimatedWasteValue)}
                  </span>
                  <span className="text-slate-500"> / {formatCurrency(item.inventoryCostValue)}</span>
                </span>
              </div>
              <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${totalPct}%` }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-sky-500/45 to-blue-500/60"
                />
                {wastePct > 0 && (
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${Math.min(wastePct, totalPct)}%` }}
                    transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-rose-500 to-orange-500"
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const BUCKET_COLORS: Record<ExpiryBucket['key'], string> = {
  expired: '#F43F5E',
  '0_2_days': '#FB923C',
  '3_5_days': '#FBBF24',
  '6_14_days': '#38BDF8',
  '15_plus_days': '#8B5CF6',
};

export function ExpiryHorizonChart({ buckets }: { buckets: ExpiryBucket[] }) {
  const [metric, setMetric] = useState<'units' | 'wasteValue'>('units');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const values = buckets.map((b) => (metric === 'units' ? b.units : b.wasteValue));
  const maxValue = Math.max(1, ...values);

  const svgWidth = 520;
  const svgHeight = 224;
  const padLeft = 58;
  const padRight = 16;
  const padTop = 22;
  const padBottom = 40;
  const chartW = svgWidth - padLeft - padRight;
  const chartH = svgHeight - padTop - padBottom;
  const barSlot = chartW / Math.max(1, buckets.length);
  const barWidth = Math.min(54, barSlot * 0.56);

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    y: padTop + chartH * (1 - t),
    val: maxValue * t,
  }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-slate-400">
          {metric === 'units'
            ? 'In-stock units grouped by days until expiry'
            : 'Estimated waste value (₹ cost) by expiry window'}
        </span>
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/80 p-0.5">
          <button
            type="button"
            onClick={() => setMetric('units')}
            className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
              metric === 'units'
                ? 'bg-slate-800 text-cyan-300 shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Stock Units
          </button>
          <button
            type="button"
            onClick={() => setMetric('wasteValue')}
            className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
              metric === 'wasteValue'
                ? 'bg-slate-800 text-cyan-300 shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Waste Value (₹)
          </button>
        </div>
      </div>

      <div className="relative">
        <svg viewBox={`0 0 ${svgWidth} ${svgHeight}`} className="h-56 w-full overflow-visible">
          {ticks.map((tick, i) => (
            <g key={i}>
              <line
                x1={padLeft}
                x2={svgWidth - padRight}
                y1={tick.y}
                y2={tick.y}
                stroke="rgba(148, 163, 184, 0.14)"
                strokeDasharray={i === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 8}
                y={tick.y + 4}
                textAnchor="end"
                className="fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {metric === 'units'
                  ? formatNumber(Math.round(tick.val * 100) / 100)
                  : formatCurrency(Math.round(tick.val * 100) / 100)}
              </text>
            </g>
          ))}

          {buckets.map((bucket, idx) => {
            const val = metric === 'units' ? bucket.units : bucket.wasteValue;
            const barH = val > 0 ? Math.max(5, (val / maxValue) * chartH) : 0;
            const x = padLeft + idx * barSlot + (barSlot - barWidth) / 2;
            const y = padTop + chartH - barH;
            const color = BUCKET_COLORS[bucket.key];
            const isHovered = hoveredIdx === idx;

            return (
              <g
                key={bucket.key}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={padLeft + idx * barSlot}
                  y={padTop}
                  width={barSlot}
                  height={chartH}
                  rx={6}
                  fill={isHovered ? 'rgba(56, 189, 248, 0.06)' : 'transparent'}
                />
                <motion.rect
                  initial={false}
                  animate={{ height: barH, y }}
                  transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                  x={x}
                  width={barWidth}
                  rx={4}
                  fill={color}
                  opacity={hoveredIdx === null || isHovered ? 0.92 : 0.45}
                />
                {val > 0 && (
                  <text
                    x={x + barWidth / 2}
                    y={y - 7}
                    textAnchor="middle"
                    className="fill-slate-200 text-[10px] font-mono font-medium tabular-nums"
                  >
                    {metric === 'units' ? formatNumber(val) : formatCurrency(val)}
                  </text>
                )}
                <text
                  x={x + barWidth / 2}
                  y={padTop + chartH + 17}
                  textAnchor="middle"
                  className="fill-slate-300 text-[11px] font-medium"
                >
                  {bucket.label}
                </text>
                <text
                  x={x + barWidth / 2}
                  y={padTop + chartH + 31}
                  textAnchor="middle"
                  className="fill-slate-500 text-[10px]"
                >
                  {bucket.productCount} SKUs
                </text>
              </g>
            );
          })}
        </svg>

        {hoveredIdx !== null && buckets[hoveredIdx] && (
          <div className="mt-1 flex items-center justify-between rounded-lg border border-slate-700/80 bg-slate-950/90 px-3 py-1.5 text-xs text-slate-200">
            <span className="font-medium">{buckets[hoveredIdx].label}</span>
            <span className="font-mono tabular-nums text-cyan-300">
              {buckets[hoveredIdx].productCount} products · {formatNumber(buckets[hoveredIdx].units)} units ·{' '}
              {formatCurrency(buckets[hoveredIdx].wasteValue)} est. waste
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function RiskDistributionDonut({ products }: { products: ProductWithRisk[] }) {
  const active = products.filter((p) => p.quantity > 0);
  const counts = {
    Critical: active.filter((p) => p.riskLevel === 'Critical').length,
    High: active.filter((p) => p.riskLevel === 'High').length,
    Medium: active.filter((p) => p.riskLevel === 'Medium').length,
    Low: active.filter((p) => p.riskLevel === 'Low').length,
  };

  const total = active.length;
  const segments = [
    { label: 'Critical', count: counts.Critical, color: '#F43F5E', text: 'text-rose-300' },
    { label: 'High', count: counts.High, color: '#FB923C', text: 'text-orange-300' },
    { label: 'Medium', count: counts.Medium, color: '#FBBF24', text: 'text-amber-300' },
    { label: 'Low', count: counts.Low, color: '#34D399', text: 'text-emerald-300' },
  ];

  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="relative h-32 w-32 shrink-0">
        <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
          <circle
            cx="60"
            cy="60"
            r={radius}
            fill="none"
            stroke="rgba(148, 163, 184, 0.14)"
            strokeWidth="12"
          />
          {total > 0 &&
            segments.map((seg) => {
              const segLen = (seg.count / total) * circumference;
              const currentOffset = offset;
              offset += segLen;
              if (seg.count === 0) return null;
              return (
                <motion.circle
                  key={seg.label}
                  cx="60"
                  cy="60"
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="12"
                  strokeDasharray={`${segLen} ${circumference}`}
                  strokeDashoffset={-currentOffset}
                  strokeLinecap="butt"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.4 }}
                />
              );
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono text-xl font-bold tabular-nums text-slate-100">{total}</span>
          <span className="text-[10px] text-slate-400">Active SKUs</span>
        </div>
      </div>

      <div className="grid w-full grid-cols-2 gap-2.5 text-xs">
        {segments.map((seg) => {
          const pct = total > 0 ? Math.round((seg.count / total) * 100) : 0;
          return (
            <div
              key={seg.label}
              className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2"
            >
              <span className="flex items-center gap-2 text-slate-300">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-xs"
                  style={{ backgroundColor: seg.color }}
                />
                {seg.label}
              </span>
              <span className={`font-mono font-semibold tabular-nums ${seg.text}`}>
                {seg.count} <span className="font-normal text-slate-500">({pct}%)</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SalesTrendChart({ points }: { points: DailySalesPoint[] }) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const maxRevenue = Math.max(100, ...points.map((p) => p.revenue));
  const svgWidth = 520;
  const svgHeight = 174;
  const padLeft = 58;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 30;
  const chartW = svgWidth - padLeft - padRight;
  const chartH = svgHeight - padTop - padBottom;
  const slotW = chartW / Math.max(1, points.length);
  const barW = Math.min(34, slotW * 0.52);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>7-day recorded sales (₹)</span>
        <span className="font-mono tabular-nums text-cyan-300">
          {formatCurrency(points.reduce((s, p) => s + p.revenue, 0))} ·{' '}
          {formatNumber(points.reduce((s, p) => s + p.unitsSold, 0))} units
        </span>
      </div>

      <svg viewBox={`0 0 ${svgWidth} ${svgHeight}`} className="h-44 w-full">
        <defs>
          <linearGradient id="salesBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.6" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((t, i) => {
          const y = padTop + chartH * (1 - t);
          return (
            <g key={i}>
              <line
                x1={padLeft}
                x2={svgWidth - padRight}
                y1={y}
                y2={y}
                stroke="rgba(148, 163, 184, 0.14)"
                strokeDasharray={i === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {formatCurrency(Math.round(maxRevenue * t))}
              </text>
            </g>
          );
        })}

        {points.map((pt, idx) => {
          const h = pt.revenue > 0 ? Math.max(4, (pt.revenue / maxRevenue) * chartH) : 0;
          const x = padLeft + idx * slotW + (slotW - barW) / 2;
          const y = padTop + chartH - h;
          const ddmm = `${pt.date.slice(8, 10)}-${pt.date.slice(5, 7)}`;
          const isHovered = hoveredIdx === idx;
          return (
            <g
              key={pt.date}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={padLeft + idx * slotW}
                y={padTop}
                width={slotW}
                height={chartH}
                fill={isHovered ? 'rgba(56, 189, 248, 0.06)' : 'transparent'}
              />
              <motion.rect
                initial={false}
                animate={{ height: h, y }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                x={x}
                width={barW}
                rx={4}
                fill="url(#salesBarGrad)"
                opacity={hoveredIdx === null || isHovered ? 0.95 : 0.5}
              />
              {pt.unitsSold > 0 && (
                <text
                  x={x + barW / 2}
                  y={y - 5}
                  textAnchor="middle"
                  className="fill-slate-300 text-[10px] font-mono tabular-nums"
                >
                  {formatNumber(pt.unitsSold)}
                </text>
              )}
              <text
                x={x + barW / 2}
                y={padTop + chartH + 16}
                textAnchor="middle"
                className="fill-slate-400 text-[10px] font-mono tabular-nums"
              >
                {ddmm}
              </text>
            </g>
          );
        })}
      </svg>

      {hoveredIdx !== null && points[hoveredIdx] && (
        <div className="flex items-center justify-between rounded-lg border border-slate-700/80 bg-slate-950/90 px-3 py-1.5 text-xs text-slate-200">
          <span className="font-mono">{formatDisplayDate(points[hoveredIdx].date)}</span>
          <span className="font-mono tabular-nums text-cyan-300">
            {formatNumber(points[hoveredIdx].unitsSold)} units · {formatCurrency(points[hoveredIdx].revenue)}
          </span>
        </div>
      )}
    </div>
  );
}

export function StockDemandComparisonChart({ products }: { products: ProductWithRisk[] }) {
  const candidates = [...products]
    .filter((p) => p.quantity > 0 && !p.isExpired)
    .sort((a, b) => b.wasteRiskScore - a.wasteRiskScore || b.estimatedWasteValue - a.estimatedWasteValue)
    .slice(0, 6);

  if (candidates.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center text-sm text-slate-400">
        No active non-expired products to compare stock vs. expected demand.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>Current stock vs. expected demand before expiry</span>
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-xs bg-cyan-400" />
            Expected Demand
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-xs bg-rose-500/70" />
            Projected Surplus
          </span>
        </div>
      </div>

      <div className="space-y-2.5">
        {candidates.map((item) => {
          const soldPct =
            item.quantity > 0
              ? Math.min(100, Math.round((item.expectedSalesBeforeExpiry / item.quantity) * 100))
              : 0;
          return (
            <div key={item.id} className="rounded-lg border border-slate-800/80 bg-slate-950/40 px-3 py-2">
              <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-slate-200 truncate">{item.name}</span>
                <span className="font-mono tabular-nums text-slate-400 shrink-0">
                  <span className="text-cyan-300">{formatNumber(item.expectedSalesBeforeExpiry)}</span> /{' '}
                  {formatNumber(item.quantity)} {item.unit} ({item.daysRemaining}d)
                </span>
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-rose-500/45">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${soldPct}%` }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full bg-cyan-400"
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
