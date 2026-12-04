import { Fragment, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, Eye, Pencil, Plus, Search, ShoppingBag, Trash2 } from 'lucide-react';
import type { ProductWithRisk, RiskLevel } from '../../shared/types.ts';
import {
  api,
  formatCurrency,
  formatDaysRemaining,
  formatDisplayDate,
  formatNumber,
  getRiskStyles,
} from '../lib/api.ts';

interface InventoryViewProps {
  products: ProductWithRisk[];
  categories: string[];
  loading: boolean;
  onAddProduct: () => void;
  onInspectProduct: (product: ProductWithRisk) => void;
  onEditProduct: (product: ProductWithRisk) => void;
  onQuickSale: (product: ProductWithRisk) => void;
  onDeleted: (message: string) => void;
}

export function InventoryView({
  products,
  categories,
  loading,
  onAddProduct,
  onInspectProduct,
  onEditProduct,
  onQuickSale,
  onDeleted,
}: InventoryViewProps) {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [selectedRisk, setSelectedRisk] = useState<'All' | RiskLevel>('All');
  const [sortField, setSortField] = useState<'risk' | 'expiry' | 'waste' | 'name'>('risk');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (q && !p.name.toLowerCase().includes(q) && !p.category.toLowerCase().includes(q)) {
        return false;
      }
      if (selectedCategory !== 'All' && p.category !== selectedCategory) {
        return false;
      }
      if (selectedRisk !== 'All' && p.riskLevel !== selectedRisk) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortField === 'risk') {
        return b.wasteRiskScore - a.wasteRiskScore || b.estimatedWasteValue - a.estimatedWasteValue;
      }
      if (sortField === 'expiry') {
        return a.daysRemaining - b.daysRemaining;
      }
      if (sortField === 'waste') {
        return b.estimatedWasteValue - a.estimatedWasteValue;
      }
      return a.name.localeCompare(b.name);
    });
  }, [products, search, selectedCategory, selectedRisk, sortField]);

  async function handleDelete(id: number, name: string) {
    setError(null);
    setDeletingId(id);
    try {
      await api.deleteProduct(id);
      setConfirmDeleteId(null);
      if (expandedId === id) setExpandedId(null);
      onDeleted(`Removed "${name}" from inventory.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete product.');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-4 backdrop-blur-md">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search products or category..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950/70 py-2 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
              />
            </div>

            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              aria-label="Filter by category"
              className="rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="All">All Categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <div className="relative flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/80 p-1">
              {(['All', 'Critical', 'High', 'Medium', 'Low'] as const).map((level) => {
                const active = selectedRisk === level;
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setSelectedRisk(level)}
                    className={`relative rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                      active ? 'text-cyan-200' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="inventory-risk-pill"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-md bg-slate-800 border border-slate-700"
                      />
                    )}
                    <span className="relative z-10">{level}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <select
              value={sortField}
              onChange={(e) => setSortField(e.target.value as 'risk' | 'expiry' | 'waste' | 'name')}
              aria-label="Sort inventory"
              className="rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="risk">Sort: Highest Risk</option>
              <option value="expiry">Sort: Soonest Expiry</option>
              <option value="waste">Sort: Waste Value (₹)</option>
              <option value="name">Sort: Product Name</option>
            </select>

            <button
              type="button"
              onClick={onAddProduct}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:brightness-105 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              Add Product
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-500/35 bg-rose-500/15 px-3.5 py-2 text-sm text-rose-200">
            {error}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-100">
            Inventory & Expiry Risk Ledger
          </h2>
          <span className="text-xs text-slate-400 tabular-nums">
            Showing {filtered.length} of {products.length} products
          </span>
        </div>

        {loading && products.length === 0 ? (
          <div className="space-y-2 p-5">
            {[...Array(6)].map((_, i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-800/60" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-200">No matching products found.</p>
            <p className="mt-1 text-xs text-slate-400">
              Try clearing your filters or add a new grocery item to start tracking expiry risk.
            </p>
            <button
              type="button"
              onClick={onAddProduct}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Product
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/50 text-xs font-medium text-slate-400">
                  <th className="px-4 py-3">Product</th>
                  <th className="px-3 py-3 text-right">Stock</th>
                  <th className="px-3 py-3 text-right">Cost / Sell (₹)</th>
                  <th className="px-3 py-3 text-right">Expiry Date</th>
                  <th className="px-3 py-3 text-right">Daily Sales</th>
                  <th className="px-3 py-3 text-right">Expected Sold</th>
                  <th className="px-3 py-3 text-right">Pred. Unsold</th>
                  <th className="px-3 py-3 text-right">Est. Waste</th>
                  <th className="px-3 py-3 text-right">Risk Score</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filtered.map((item) => {
                  const styles = getRiskStyles(item.riskLevel);
                  const isConfirming = confirmDeleteId === item.id;
                  const isExpanded = expandedId === item.id;
                  return (
                    <Fragment key={item.id}>
                      <tr className="transition-colors hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setExpandedId(isExpanded ? null : item.id)}
                              aria-label={`Toggle details for ${item.name}`}
                              className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
                            >
                              <ChevronDown
                                className={`h-3.5 w-3.5 transition-transform duration-150 ${
                                  isExpanded ? 'rotate-180 text-cyan-300' : ''
                                }`}
                              />
                            </button>
                            <div>
                              <div className="font-medium text-slate-100">{item.name}</div>
                              <div className="text-xs text-slate-400">{item.category}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-100 whitespace-nowrap">
                          {formatNumber(item.quantity)}{' '}
                          <span className="text-xs text-slate-400">{item.unit}</span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-400 whitespace-nowrap">
                          <div>{formatCurrency(item.purchase_price)}</div>
                          <div className="font-medium text-slate-100">
                            {formatCurrency(item.selling_price)}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          <div className="text-slate-200">{formatDisplayDate(item.expiry_date)}</div>
                          <div
                            className={
                              item.daysRemaining < 0
                                ? 'font-medium text-rose-300'
                                : item.daysRemaining <= 3
                                  ? 'font-medium text-orange-300'
                                  : 'text-slate-400'
                            }
                          >
                            {formatDaysRemaining(item.daysRemaining)}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                          {formatNumber(item.avg_daily_sales)} {item.unit}/d
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-cyan-300 whitespace-nowrap">
                          {formatNumber(item.expectedSalesBeforeExpiry)} {item.unit}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <span
                            className={
                              item.predictedUnsoldUnits > 0
                                ? 'font-semibold text-rose-300'
                                : 'text-slate-400'
                            }
                          >
                            {formatNumber(item.predictedUnsoldUnits)} {item.unit}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-medium tabular-nums text-slate-100 whitespace-nowrap">
                          {formatCurrency(item.estimatedWasteValue)}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums whitespace-nowrap ${styles.bg} ${styles.text} ${styles.border}`}
                          >
                            {item.riskLevel} · {item.wasteRiskScore}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isConfirming ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={deletingId === item.id}
                                onClick={() => handleDelete(item.id, item.name)}
                                className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                              >
                                {deletingId === item.id ? '...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                title="Inspect Risk Details"
                                onClick={() => onInspectProduct(item)}
                                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                title="Record Sale"
                                disabled={item.quantity <= 0}
                                onClick={() => onQuickSale(item)}
                                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-emerald-300 disabled:opacity-40"
                              >
                                <ShoppingBag className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                title="Edit Product"
                                onClick={() => onEditProduct(item)}
                                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                title="Delete Product"
                                onClick={() => setConfirmDeleteId(item.id)}
                                className="rounded-md p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>

                      <AnimatePresence>
                        {isExpanded && (
                          <tr className="bg-slate-950/60">
                            <td colSpan={10} className="px-6 py-0">
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                exit={{ opacity: 0, height: 0 }}
                                transition={{ duration: 0.2 }}
                                className="overflow-hidden py-3.5"
                              >
                                <div className="flex flex-col gap-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                                  <div className="space-y-1">
                                    <span className="font-semibold text-cyan-300">
                                      Recommended Action:{' '}
                                    </span>
                                    <span className="text-slate-200">{item.deterministicAction}</span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-slate-400 shrink-0">
                                    <span>
                                      Stock Cost:{' '}
                                      <strong className="text-slate-200">
                                        {formatCurrency(item.inventoryCostValue)}
                                      </strong>
                                    </span>
                                    <span>
                                      Days Coverage:{' '}
                                      <strong className="text-slate-200">
                                        {item.daysOfStockLeft !== null ? `${item.daysOfStockLeft}d` : 'N/A'}
                                      </strong>
                                    </span>
                                  </div>
                                </div>
                              </motion.div>
                            </td>
                          </tr>
                        )}
                      </AnimatePresence>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-800/90 bg-slate-900/60 px-5 py-4 text-xs text-slate-400">
        <span className="font-semibold text-slate-200">Deterministic Waste-Risk Formula: </span>
        Expected sales before expiry = <span className="font-mono text-cyan-300">min(Stock, Avg Daily Sales × max(0, Days Left))</span>.
        Predicted unsold units = <span className="font-mono text-cyan-300">Stock − Expected Sold</span>.
        Estimated waste value is valued at purchase cost (<span className="font-mono text-cyan-300">Predicted Unsold × Purchase Price in ₹</span>).
        Risk Score (<span className="font-mono text-cyan-300">0–100</span>) combines predicted unsold ratio and expiry proximity.
      </div>
    </div>
  );
}
