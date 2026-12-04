import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { PRODUCT_UNITS, type ProductInput, type ProductWithRisk } from '../../shared/types.ts';
import { addDaysToIsoDateStr, api, formatCurrency, formatDisplayDate, getLocalTodayStr } from '../lib/api.ts';

const PRESET_CATEGORIES = [
  'Dairy & Refrigerated',
  'Fresh Produce',
  'Packaged Food & Snacks',
  'Staples & Grocery',
  'Beverages',
  'Bakery & Biscuits',
  'Personal & Home Care',
  'Other',
];

interface ProductFormModalProps {
  open: boolean;
  editingProduct: ProductWithRisk | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function ProductFormModal({
  open,
  editingProduct,
  onClose,
  onSaved,
}: ProductFormModalProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Dairy & Refrigerated');
  const [customCategory, setCustomCategory] = useState('');
  const [quantity, setQuantity] = useState('20');
  const [unit, setUnit] = useState<string>('packet');
  const [purchasePrice, setPurchasePrice] = useState('25');
  const [sellingPrice, setSellingPrice] = useState('29');
  const [expiryDate, setExpiryDate] = useState(getLocalTodayStr());
  const [avgDailySales, setAvgDailySales] = useState('6');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingProduct) {
      setName(editingProduct.name);
      if (PRESET_CATEGORIES.includes(editingProduct.category)) {
        setCategory(editingProduct.category);
        setCustomCategory('');
      } else {
        setCategory('Other');
        setCustomCategory(editingProduct.category);
      }
      setQuantity(String(editingProduct.quantity));
      setUnit(editingProduct.unit || 'packet');
      setPurchasePrice(String(editingProduct.purchase_price));
      setSellingPrice(String(editingProduct.selling_price));
      setExpiryDate(editingProduct.expiry_date);
      setAvgDailySales(String(editingProduct.avg_daily_sales));
    } else {
      setName('');
      setCategory('Dairy & Refrigerated');
      setCustomCategory('');
      setQuantity('20');
      setUnit('packet');
      setPurchasePrice('25');
      setSellingPrice('29');
      setExpiryDate(addDaysToIsoDateStr(getLocalTodayStr(), 3));
      setAvgDailySales('5');
    }
  }, [open, editingProduct]);

  const qtyNum = Number(quantity) || 0;
  const costNum = Number(purchasePrice) || 0;
  const dailyNum = Number(avgDailySales) || 0;

  let previewDays = 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    const today = getLocalTodayStr();
    const [ty, tm, td] = expiryDate.split('-').map(Number);
    const [fy, fm, fd] = today.split('-').map(Number);
    previewDays = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
  }
  const previewExpected =
    previewDays < 0 ? 0 : Math.min(qtyNum, Math.round((dailyNum * Math.max(0, previewDays) + Number.EPSILON) * 1000) / 1000);
  const previewUnsold =
    previewDays < 0 ? qtyNum : Math.max(0, Math.round((qtyNum - previewExpected + Number.EPSILON) * 1000) / 1000);
  const previewWasteCost = Math.round((previewUnsold * costNum + Number.EPSILON) * 100) / 100;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const finalCategory = category === 'Other' && customCategory.trim() ? customCategory.trim() : category;

    const payload: ProductInput = {
      name: name.trim(),
      category: finalCategory,
      quantity: Number(quantity),
      unit,
      purchase_price: Number(purchasePrice),
      selling_price: Number(sellingPrice),
      expiry_date: expiryDate,
      avg_daily_sales: Number(avgDailySales),
    };

    setSubmitting(true);
    try {
      if (editingProduct) {
        await api.updateProduct(editingProduct.id, payload);
        onSaved(`Updated "${payload.name}".`);
      } else {
        await api.createProduct(payload);
        onSaved(`Added "${payload.name}" to inventory.`);
      }
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="product-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
        >
          <motion.div
            key="product-modal-card"
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/95 shadow-[0_24px_80px_rgba(0,0,0,0.65)]"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
              <h2 id="product-modal-title" className="text-base font-semibold text-slate-100">
                {editingProduct ? 'Edit Inventory Product' : 'Add Inventory Product'}
              </h2>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
              {error && (
                <div className="rounded-lg border border-rose-500/35 bg-rose-500/15 px-3.5 py-2.5 text-sm text-rose-200">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Product Name & Pack Size
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Amul Taaza Milk (500 ml)"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                  >
                    {PRESET_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                {category === 'Other' ? (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Custom Category Name
                    </label>
                    <input
                      type="text"
                      required
                      value={customCategory}
                      onChange={(e) => setCustomCategory(e.target.value)}
                      placeholder="e.g. Dry Fruits"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Expiry Date ({formatDisplayDate(expiryDate)})
                    </label>
                    <input
                      type="date"
                      required
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-sm text-slate-100 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                    />
                  </div>
                )}

                {category === 'Other' && (
                  <div className="sm:col-span-2">
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Expiry Date ({formatDisplayDate(expiryDate)})
                    </label>
                    <input
                      type="date"
                      required
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-sm text-slate-100 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Quantity in Stock
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={0}
                      step="any"
                      required
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                    />
                    <select
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                      aria-label="Stock unit"
                      className="rounded-lg border border-slate-700 bg-slate-950/80 px-2.5 py-2 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
                    >
                      {PRODUCT_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Average Daily Sales ({unit} / day)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    required
                    value={avgDailySales}
                    onChange={(e) => setAvgDailySales(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Purchase Price (₹ / {unit})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={purchasePrice}
                    onChange={(e) => setPurchasePrice(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Selling Price (₹ / {unit})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-400">
                <span>
                  Live Estimate:{' '}
                  <strong className="font-mono tabular-nums text-slate-100">{previewDays}d</strong> left ·{' '}
                  <strong className="font-mono tabular-nums text-cyan-300">
                    {previewExpected} {unit}
                  </strong>{' '}
                  expected sales
                </span>
                <span>
                  Predicted Unsold:{' '}
                  <strong
                    className={`font-mono tabular-nums ${
                      previewUnsold > 0 ? 'text-rose-300' : 'text-emerald-300'
                    }`}
                  >
                    {previewUnsold} {unit} ({formatCurrency(previewWasteCost)})
                  </strong>
                </span>
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-700 bg-slate-800/70 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:brightness-105 disabled:opacity-60"
                >
                  {submitting ? 'Saving...' : editingProduct ? 'Save Changes' : 'Add Product'}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
