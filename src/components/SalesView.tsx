import { useEffect, useState } from 'react';
import { Download, RotateCcw } from 'lucide-react';
import type { DailySalesPoint, ProductWithRisk, SaleRecord } from '../../shared/types.ts';
import { api, formatCurrency, formatDisplayDate, formatNumber, getLocalTodayStr } from '../lib/api.ts';
import { AnimatedCounter } from './AnimatedCounter.tsx';
import { SalesTrendChart, StockDemandComparisonChart } from './Charts.tsx';

interface SalesViewProps {
  products: ProductWithRisk[];
  salesTrend: DailySalesPoint[];
  preselectedProductId: number | null;
  refreshKey?: number;
  onClearPreselect: () => void;
  onSaleRecorded: (message: string) => void;
}

export function SalesView({
  products,
  salesTrend,
  preselectedProductId,
  refreshKey = 0,
  onClearPreselect,
  onSaleRecorded,
}: SalesViewProps) {
  const inStockProducts = products.filter((p) => p.quantity > 0);
  const [selectedId, setSelectedId] = useState<string>('');
  const [quantitySold, setQuantitySold] = useState('1');
  const [salePrice, setSalePrice] = useState('');
  const [allowAboveRegular, setAllowAboveRegular] = useState(false);
  const [saleDate, setSaleDate] = useState(getLocalTodayStr());
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [stats, setStats] = useState({
    totalRecords: 0,
    totalUnitsSold: 0,
    totalRevenue: 0,
    todayUnits: 0,
    todayRevenue: 0,
    reversedRecords: 0,
  });
  const [loadingSales, setLoadingSales] = useState(true);
  const [searchSales, setSearchSales] = useState('');

  const [reversingId, setReversingId] = useState<number | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [reversingSubmitting, setReversingSubmitting] = useState(false);

  async function loadSales() {
    setLoadingSales(true);
    try {
      const res = await api.getSales();
      setSales(res.sales);
      setStats({
        reversedRecords: 0,
        ...res.stats,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load sales records.');
    } finally {
      setLoadingSales(false);
    }
  }

  useEffect(() => {
    void loadSales();
  }, [refreshKey]);

  useEffect(() => {
    if (preselectedProductId) {
      setSelectedId(String(preselectedProductId));
      onClearPreselect();
    } else if (
      inStockProducts.length > 0 &&
      (!selectedId || !inStockProducts.some((p) => String(p.id) === selectedId))
    ) {
      setSelectedId(String(inStockProducts[0].id));
    } else if (inStockProducts.length === 0 && selectedId) {
      setSelectedId('');
    }
  }, [preselectedProductId, inStockProducts, selectedId, onClearPreselect]);

  const activeProduct = products.find((p) => String(p.id) === selectedId);

  useEffect(() => {
    if (activeProduct) {
      setSalePrice(String(activeProduct.selling_price));
      setAllowAboveRegular(false);
    } else {
      setSalePrice('');
      setAllowAboveRegular(false);
    }
  }, [activeProduct?.id, activeProduct?.selling_price]);

  const qtyNum = Number(quantitySold) || 0;
  const priceNum = Number(salePrice);
  const regularPrice = activeProduct ? activeProduct.selling_price : 0;
  const isPriceValid = Number.isFinite(priceNum) && priceNum > 0;
  const isAboveRegular = activeProduct ? isPriceValid && priceNum > regularPrice : false;
  const isDiscounted = activeProduct ? isPriceValid && priceNum < regularPrice : false;
  const discountPct =
    isDiscounted && regularPrice > 0
      ? Math.round(((regularPrice - priceNum) / regularPrice) * 100)
      : 0;

  const projectedRemaining = activeProduct
    ? Math.round((activeProduct.quantity - qtyNum + Number.EPSILON) * 1000) / 1000
    : 0;
  const projectedRevenue =
    activeProduct && isPriceValid
      ? Math.round((qtyNum * priceNum + Number.EPSILON) * 100) / 100
      : 0;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProduct) {
      setError('Please select a product.');
      return;
    }
    if (!isPriceValid) {
      setError('Sale price (₹) must be greater than 0.');
      return;
    }
    if (isAboveRegular && !allowAboveRegular) {
      setError('Sale price exceeds the regular selling price. Check authorization to proceed.');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const res = await api.recordSale({
        product_id: activeProduct.id,
        quantity_sold: qtyNum,
        unit_price: priceNum,
        allow_above_regular_price: allowAboveRegular,
        sale_date: saleDate,
        notes: notes.trim(),
      });
      setQuantitySold('1');
      setNotes('');
      setSalePrice(String(res.updatedProduct.selling_price));
      setAllowAboveRegular(false);
      await loadSales();
      onSaleRecorded(
        `Recorded ${res.sale.is_discounted ? 'clearance ' : ''}sale of ${formatNumber(res.sale.quantity_sold)} ${res.sale.unit} × ${res.sale.product_name} (${formatCurrency(res.sale.total_revenue)}). Stock updated to ${formatNumber(res.updatedProduct.quantity)} ${res.updatedProduct.unit}.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to record sale.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReverseSale(sale: SaleRecord) {
    if (!reversalReason.trim()) {
      setError('Please enter a reason for reversing this sale.');
      return;
    }
    setError(null);
    setReversingSubmitting(true);
    try {
      const res = await api.reverseSale(sale.id, reversalReason.trim());
      setReversingId(null);
      setReversalReason('');
      await loadSales();
      const restoredMsg = res.restoredProduct
        ? ` Restored stock to ${formatNumber(res.restoredProduct.quantity)} ${res.restoredProduct.unit}.`
        : ' Product record was previously deleted; audit trail preserved.';
      onSaleRecorded(
        `Reversed sale #${res.sale.id} (${formatNumber(res.sale.quantity_sold)} ${res.sale.unit} × ${res.sale.product_name}).${restoredMsg}`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to reverse sale.');
    } finally {
      setReversingSubmitting(false);
    }
  }

  const filteredSales = sales.filter((s) => {
    const q = searchSales.trim().toLowerCase();
    if (!q) return true;
    return (
      s.product_name.toLowerCase().includes(q) ||
      s.category.toLowerCase().includes(q) ||
      s.sale_date.includes(q) ||
      formatDisplayDate(s.sale_date).includes(q) ||
      s.notes.toLowerCase().includes(q) ||
      s.reversal_reason.toLowerCase().includes(q) ||
      s.status.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 px-5 py-4 backdrop-blur-md">
          <p className="text-xs font-medium text-slate-400">Sales Today (Units · IST)</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-100">
            <AnimatedCounter value={stats.todayUnits} />
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 px-5 py-4 backdrop-blur-md">
          <p className="text-xs font-medium text-slate-400">Sales Today (Revenue · IST)</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-cyan-300">
            <AnimatedCounter value={stats.todayRevenue} mode="currency" />
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 px-5 py-4 backdrop-blur-md">
          <p className="text-xs font-medium text-slate-400">Active Units Sold</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-100">
            <AnimatedCounter value={stats.totalUnitsSold} />
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 px-5 py-4 backdrop-blur-md">
          <p className="text-xs font-medium text-slate-400">Active Recorded Revenue</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-300">
            <AnimatedCounter value={stats.totalRevenue} mode="currency" />
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-5 backdrop-blur-md">
          <h2 className="mb-4 border-b border-slate-800 pb-3 text-sm font-semibold text-slate-100">
            Sales Performance Trend (IST)
          </h2>
          <SalesTrendChart points={salesTrend} />
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-5 backdrop-blur-md">
          <h2 className="mb-4 border-b border-slate-800 pb-3 text-sm font-semibold text-slate-100">
            Stock vs. Expected Demand Before Expiry
          </h2>
          <StockDemandComparisonChart products={products} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-5 backdrop-blur-md">
          <h2 className="border-b border-slate-800 pb-3 text-sm font-semibold text-slate-100">
            Record Daily Product Sale
          </h2>
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {error && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">Product</label>
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
              >
                {inStockProducts.length === 0 ? (
                  <option value="">No in-stock products available</option>
                ) : (
                  inStockProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({formatNumber(p.quantity)} {p.unit} · {formatCurrency(p.selling_price)})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Quantity Sold {activeProduct ? `(${activeProduct.unit})` : ''}
                </label>
                <input
                  type="number"
                  min="0.001"
                  max={activeProduct ? activeProduct.quantity : undefined}
                  step="any"
                  required
                  value={quantitySold}
                  onChange={(e) => setQuantitySold(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Sale Price (₹ / {activeProduct ? activeProduct.unit : 'unit'})
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={salePrice}
                  onChange={(e) => setSalePrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                />
              </div>
            </div>

            {activeProduct && isDiscounted && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                Clearance price active: <strong className="font-mono">{discountPct}% off</strong> regular{' '}
                <span className="font-mono">{formatCurrency(regularPrice)}</span> (regular catalog price preserved).
              </div>
            )}

            {activeProduct && isAboveRegular && (
              <div className="space-y-2 rounded-lg border border-orange-500/35 bg-orange-500/10 px-3 py-2.5 text-xs text-orange-200">
                <p>
                  Entered price exceeds regular selling price ({formatCurrency(regularPrice)}).
                </p>
                <label className="flex items-center gap-2 cursor-pointer text-slate-200">
                  <input
                    type="checkbox"
                    checked={allowAboveRegular}
                    onChange={(e) => setAllowAboveRegular(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-cyan-400"
                  />
                  <span>Explicitly authorize price above regular MRP</span>
                </label>
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Sale Date IST ({formatDisplayDate(saleDate)})
              </label>
              <input
                type="date"
                required
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-sm text-slate-100 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Notes (Optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Evening counter clearance"
                className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
              />
            </div>

            {activeProduct && (
              <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
                <div className="flex justify-between">
                  <span>Current Available Stock</span>
                  <span className="font-mono font-medium tabular-nums text-slate-200">
                    {formatNumber(activeProduct.quantity)} {activeProduct.unit}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Remaining After Sale</span>
                  <span
                    className={`font-mono font-medium tabular-nums ${
                      projectedRemaining < 0 ? 'text-rose-300' : 'text-slate-200'
                    }`}
                  >
                    {formatNumber(projectedRemaining)} {activeProduct.unit}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-800/80 pt-1.5">
                  <span>Actual Sale Revenue</span>
                  <span className="font-mono font-semibold tabular-nums text-cyan-300">
                    {formatCurrency(projectedRevenue)}
                  </span>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={
                submitting ||
                !activeProduct ||
                qtyNum <= 0 ||
                !isPriceValid ||
                projectedRemaining < 0 ||
                (isAboveRegular && !allowAboveRegular)
              }
              className="w-full rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-transform hover:brightness-105 active:scale-[0.99] disabled:opacity-50"
            >
              {submitting ? 'Recording Sale...' : 'Record Sale & Update Stock'}
            </button>
          </form>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 backdrop-blur-md lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Historical Sales Ledger</h2>
              <p className="text-xs text-slate-400">
                Persisted SQLite transaction history (
                {stats.totalRecords > sales.length
                  ? `showing latest ${filteredSales.length} of ${stats.totalRecords} active records`
                  : `${stats.totalRecords} active`}
                {stats.reversedRecords ? ` · ${stats.reversedRecords} reversed` : ''})
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={searchSales}
                onChange={(e) => setSearchSales(e.target.value)}
                placeholder="Filter sales history..."
                className="rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  void api.downloadSalesCsv(formatDisplayDate(getLocalTodayStr())).catch((err: unknown) => {
                    setError(err instanceof Error ? err.message : 'Failed to export sales CSV.');
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-cyan-400" />
                Export CSV
              </button>
            </div>
          </div>

          {loadingSales ? (
            <div className="space-y-2 p-5">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-800/60" />
              ))}
            </div>
          ) : filteredSales.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-400">
              No sales records match your filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/50 text-xs font-medium text-slate-400">
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Product</th>
                    <th className="px-3 py-2.5 text-right">Qty Sold</th>
                    <th className="px-3 py-2.5 text-right">Sale Price (₹)</th>
                    <th className="px-3 py-2.5 text-right">Revenue (₹)</th>
                    <th className="px-3 py-2.5">Notes / Audit</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredSales.map((sale) => {
                    const isReversed = sale.status === 'reversed';
                    const isPromptingReverse = reversingId === sale.id;
                    return (
                      <tr
                        key={sale.id}
                        className={`transition-colors ${
                          isReversed ? 'bg-slate-950/50 opacity-75' : 'hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-slate-400 whitespace-nowrap">
                          {formatDisplayDate(sale.sale_date)}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className={`font-medium ${isReversed ? 'line-through text-slate-400' : 'text-slate-100'}`}>
                            {sale.product_name}
                          </div>
                          <div className="text-xs text-slate-400">
                            {sale.category}
                            {sale.product_id === null ? ' · Archived SKU' : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                          {formatNumber(sale.quantity_sold)} {sale.unit}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          <div className="text-slate-200">{formatCurrency(sale.unit_price)}</div>
                          {sale.is_discounted === 1 && sale.regular_unit_price > 0 && (
                            <div className="text-[11px] text-amber-300">
                              Clearance (reg {formatCurrency(sale.regular_unit_price)})
                            </div>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono font-medium tabular-nums whitespace-nowrap ${
                            isReversed ? 'line-through text-slate-500' : 'text-cyan-300'
                          }`}
                        >
                          {formatCurrency(sale.total_revenue)}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-400">
                          {isReversed ? (
                            <div className="space-y-0.5">
                              <span className="inline-block rounded border border-rose-500/35 bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-medium text-rose-300">
                                Reversed
                              </span>
                              <div className="text-rose-200/90">{sale.reversal_reason}</div>
                              {sale.reversed_at && (
                                <div className="font-mono text-[11px] text-slate-500">
                                  {formatDisplayDate(sale.reversed_at)}
                                </div>
                              )}
                            </div>
                          ) : (
                            sale.notes || '—'
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {isReversed ? (
                            <span className="text-xs text-slate-500">Voided</span>
                          ) : isPromptingReverse ? (
                            <div className="flex flex-col items-end gap-1.5 min-w-[190px]">
                              <input
                                type="text"
                                value={reversalReason}
                                onChange={(e) => setReversalReason(e.target.value)}
                                placeholder="Reason for reversal..."
                                className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-rose-400 focus:outline-none"
                              />
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={reversingSubmitting}
                                  onClick={() => handleReverseSale(sale)}
                                  className="rounded bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                                >
                                  {reversingSubmitting ? '...' : 'Confirm Void'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReversingId(null);
                                    setReversalReason('');
                                  }}
                                  className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setReversingId(sale.id);
                                setReversalReason('');
                                setError(null);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-800/60 px-2.5 py-1 text-xs font-medium text-slate-300 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-200"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reverse
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
