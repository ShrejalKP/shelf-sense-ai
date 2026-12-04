import { AnimatePresence, motion } from 'motion/react';
import { Pencil, ShoppingBag, X } from 'lucide-react';
import type { ProductWithRisk } from '../../shared/types.ts';
import {
  formatCurrency,
  formatDaysRemaining,
  formatDisplayDate,
  formatNumber,
  getRiskStyles,
} from '../lib/api.ts';

interface ProductDetailModalProps {
  product: ProductWithRisk | null;
  onClose: () => void;
  onEdit: (product: ProductWithRisk) => void;
  onQuickSale: (product: ProductWithRisk) => void;
}

export function ProductDetailModal({
  product,
  onClose,
  onEdit,
  onQuickSale,
}: ProductDetailModalProps) {
  return (
    <AnimatePresence>
      {product && (
        <motion.div
          key="detail-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-detail-title"
        >
          <motion.div
            key={`detail-card-${product.id}`}
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/95 shadow-[0_24px_80px_rgba(0,0,0,0.65)]"
          >
            {(() => {
              const styles = getRiskStyles(product.riskLevel);
              const margin = Math.round((product.selling_price - product.purchase_price) * 100) / 100;
              const marginPct =
                product.selling_price > 0
                  ? Math.round((margin / product.selling_price) * 100)
                  : 0;
              const expectedPct =
                product.quantity > 0
                  ? Math.min(100, Math.round((product.expectedSalesBeforeExpiry / product.quantity) * 100))
                  : 0;

              return (
                <>
                  <div className="flex items-start justify-between gap-4 border-b border-slate-800 bg-slate-900/80 px-6 py-5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 id="product-detail-title" className="text-lg font-semibold text-slate-100">
                          {product.name}
                        </h2>
                        <span
                          className={`inline-block rounded-md border px-2.5 py-0.5 text-xs font-medium tabular-nums ${styles.bg} ${styles.text} ${styles.border} ${styles.glow}`}
                        >
                          {product.riskLevel} · {product.wasteRiskScore}/100
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400">
                        {product.category} · Expiry {formatDisplayDate(product.expiry_date)} ({formatDaysRemaining(product.daysRemaining)})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
                      aria-label="Close product inspector"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="space-y-5 px-6 py-5">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                        <div className="text-xs text-slate-400">Current Stock</div>
                        <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-100">
                          {formatNumber(product.quantity)} <span className="text-xs font-normal text-slate-400">{product.unit}</span>
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                        <div className="text-xs text-slate-400">Expected Sold</div>
                        <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-cyan-300">
                          {formatNumber(product.expectedSalesBeforeExpiry)} <span className="text-xs font-normal text-slate-400">{product.unit}</span>
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                        <div className="text-xs text-slate-400">Predicted Unsold</div>
                        <div className={`mt-1 font-mono text-lg font-semibold tabular-nums ${product.predictedUnsoldUnits > 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                          {formatNumber(product.predictedUnsoldUnits)} <span className="text-xs font-normal text-slate-400">{product.unit}</span>
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                        <div className="text-xs text-slate-400">Est. Waste Cost</div>
                        <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-rose-300">
                          {formatCurrency(product.estimatedWasteValue)}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-300">
                          Projected Sell-Through Before Expiry
                        </span>
                        <span className="font-mono tabular-nums text-cyan-300">
                          {expectedPct}% expected to sell ({product.avg_daily_sales} {product.unit}/day)
                        </span>
                      </div>
                      <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${expectedPct}%` }}
                          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                          className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-blue-500"
                        />
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-800/80 pt-3 text-xs sm:grid-cols-3">
                        <div>
                          <span className="text-slate-400">Purchase / Selling</span>
                          <div className="mt-0.5 font-mono font-medium tabular-nums text-slate-200">
                            {formatCurrency(product.purchase_price)} / {formatCurrency(product.selling_price)}
                          </div>
                        </div>
                        <div>
                          <span className="text-slate-400">Unit Margin</span>
                          <div className="mt-0.5 font-mono font-medium tabular-nums text-emerald-300">
                            {formatCurrency(margin)} ({marginPct}%)
                          </div>
                        </div>
                        <div>
                          <span className="text-slate-400">Stock Value (Cost)</span>
                          <div className="mt-0.5 font-mono font-medium tabular-nums text-slate-200">
                            {formatCurrency(product.inventoryCostValue)}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-4">
                      <div className="text-xs font-semibold text-cyan-300">
                        Deterministic Action Guidance
                      </div>
                      <p className="mt-1 text-sm leading-relaxed text-slate-200">
                        {product.deterministicAction}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-900/80 px-6 py-4">
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-lg border border-slate-700 bg-slate-800/70 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                    >
                      Close
                    </button>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onEdit(product);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit Product
                      </button>
                      <button
                        type="button"
                        disabled={product.quantity <= 0}
                        onClick={() => {
                          onClose();
                          onQuickSale(product);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2 text-xs font-semibold text-slate-950 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-40"
                      >
                        <ShoppingBag className="h-3.5 w-3.5" />
                        Record Sale
                      </button>
                    </div>
                  </div>
                </>
              );
            })()}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
