import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, ArrowRight, ShoppingBag, X } from 'lucide-react';
import type { ProductWithRisk } from '../../shared/types.ts';
import {
  formatCurrency,
  formatDaysRemaining,
  formatNumber,
  getRiskStyles,
} from '../lib/api.ts';

interface AlertDrawerProps {
  open: boolean;
  products: ProductWithRisk[];
  onClose: () => void;
  onInspectProduct: (product: ProductWithRisk) => void;
  onQuickSale: (product: ProductWithRisk) => void;
  onGoToAi: () => void;
}

export function AlertDrawer({
  open,
  products,
  onClose,
  onInspectProduct,
  onQuickSale,
  onGoToAi,
}: AlertDrawerProps) {
  const urgentProducts = products
    .filter((p) => p.quantity > 0 && (p.riskLevel === 'Critical' || p.riskLevel === 'High'))
    .sort((a, b) => b.wasteRiskScore - a.wasteRiskScore || b.estimatedWasteValue - a.estimatedWasteValue);

  const totalExposure = urgentProducts.reduce((sum, p) => sum + p.estimatedWasteValue, 0);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="alert-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs"
          />
          <motion.aside
            key="alert-drawer"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-slate-800 bg-slate-900/95 shadow-2xl backdrop-blur-xl"
            aria-label="Urgent expiry alerts"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-4 w-4 text-orange-400" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Expiry Risk Alerts ({urgentProducts.length})
                  </h2>
                  <p className="text-xs text-slate-400 tabular-nums">
                    Exposure across urgent items: {formatCurrency(totalExposure)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                aria-label="Close alerts"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {urgentProducts.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-6 text-center text-sm text-slate-400">
                  No Critical or High-risk products currently in stock.
                </div>
              ) : (
                urgentProducts.map((item) => {
                  const styles = getRiskStyles(item.riskLevel);
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 transition-colors hover:border-slate-700"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-medium text-slate-100">{item.name}</h3>
                          <p className="mt-0.5 text-xs text-slate-400">
                            {item.category} · {formatNumber(item.quantity)} {item.unit} · {formatDaysRemaining(item.daysRemaining)}
                          </p>
                        </div>
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums whitespace-nowrap ${styles.bg} ${styles.text} ${styles.border}`}
                        >
                          {item.riskLevel} · {item.wasteRiskScore}
                        </span>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between text-xs text-slate-400">
                        <span>
                          Est. unsold:{' '}
                          <strong className="font-mono tabular-nums text-rose-300">
                            {formatNumber(item.predictedUnsoldUnits)} {item.unit} ({formatCurrency(item.estimatedWasteValue)})
                          </strong>
                        </span>
                      </div>

                      <div className="mt-3 flex items-center gap-2 border-t border-slate-800/80 pt-3">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onInspectProduct(item);
                          }}
                          className="flex-1 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                        >
                          Inspect Risk
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onQuickSale(item);
                          }}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/30 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/25"
                        >
                          <ShoppingBag className="h-3.5 w-3.5" />
                          Log Sale
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="border-t border-slate-800 p-4">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToAi();
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:from-cyan-400 hover:to-blue-500"
              >
                Open AI Waste Advisor
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
