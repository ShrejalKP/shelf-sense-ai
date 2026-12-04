import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Download, FileSpreadsheet, Upload, XCircle } from 'lucide-react';
import type { CsvPreviewResponse, ProductInput } from '../../shared/types.ts';
import { api, formatCurrency, formatDisplayDate } from '../lib/api.ts';

interface CsvImportViewProps {
  onImported: (message: string) => void;
}

export function CsvImportView({ onImported }: CsvImportViewProps) {
  const [fileName, setFileName] = useState<string>('');
  const [preview, setPreview] = useState<CsvPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  async function processCsvText(text: string, name: string) {
    setError(null);
    setFileName(name);
    setLoadingPreview(true);
    try {
      const result = await api.previewCsv(text);
      setPreview(result);
    } catch (err: unknown) {
      setPreview(null);
      setError(err instanceof Error ? err.message : 'Failed to parse CSV.');
    } finally {
      setLoadingPreview(false);
    }
  }

  function handleFileSelected(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv') {
      setError('Please upload a .csv file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      void processCsvText(content, file.name);
    };
    reader.onerror = () => {
      setError('Unable to read the selected file.');
    };
    reader.readAsText(file);
  }

  async function handleCommitValid() {
    if (!preview) return;
    const validRows: ProductInput[] = preview.rows
      .filter((r) => r.valid && r.data !== null)
      .map((r) => r.data as ProductInput);

    if (validRows.length === 0) {
      setError('There are no valid rows to import.');
      return;
    }

    setError(null);
    setCommitting(true);
    try {
      const res = await api.commitCsv(validRows);
      setPreview(null);
      setFileName('');
      onImported(`Imported ${res.importedCount} validated product(s) into inventory.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to import validated rows.');
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-6 backdrop-blur-md">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Import Grocery Inventory via CSV</h2>
            <p className="mt-1 text-sm text-slate-400">
              Upload a CSV file to validate product names, units, INR (₹) purchase/selling prices, expiry dates (DD-MM-YYYY or YYYY-MM-DD), and daily sales before saving.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setError(null);
              void api.downloadSampleCsv().catch((err: unknown) => {
                setError(err instanceof Error ? err.message : 'Failed to download sample CSV.');
              });
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-800 hover:text-white whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4 text-cyan-400" />
            Download Sample CSV
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            handleFileSelected(e.dataTransfer.files?.[0]);
          }}
          className={`mt-5 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-all ${
            dragActive
              ? 'border-cyan-400 bg-cyan-500/10 shadow-[0_0_24px_rgba(56,189,248,0.16)]'
              : 'border-slate-700/80 bg-slate-950/50 hover:border-slate-600'
          }`}
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/80">
            <FileSpreadsheet className="h-6 w-6 text-cyan-400" />
          </div>
          <p className="mt-3 text-sm font-medium text-slate-200">
            Drop your inventory CSV here, or select a file from your computer
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Columns:{' '}
            <span className="font-mono text-cyan-300">
              name, category, quantity, unit, purchase_price, selling_price, expiry_date (DD-MM-YYYY), avg_daily_sales
            </span>
          </p>
          <label className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 px-4 py-2 text-sm font-semibold text-slate-950 transition-transform hover:brightness-105 active:scale-[0.98]">
            <Upload className="h-4 w-4" />
            <span>{loadingPreview ? 'Validating...' : 'Choose CSV File'}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                handleFileSelected(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          {fileName && (
            <p className="mt-3 text-xs text-slate-400">
              Loaded file: <span className="font-mono font-medium text-cyan-300">{fileName}</span>
            </p>
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-rose-500/35 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}
      </div>

      <AnimatePresence>
        {preview && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className="rounded-xl border border-slate-800/90 bg-slate-900/75 backdrop-blur-md"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 px-6 py-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">Validation Preview</h3>
                <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                  {preview.totalRows} row(s) parsed ·{' '}
                  <span className="font-medium text-emerald-300">{preview.validCount} valid</span> ·{' '}
                  <span className={preview.invalidCount > 0 ? 'font-medium text-rose-300' : 'text-slate-400'}>
                    {preview.invalidCount} invalid
                  </span>
                </p>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setPreview(null);
                    setFileName('');
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  Clear Preview
                </button>
                <button
                  type="button"
                  disabled={preview.validCount === 0 || committing}
                  onClick={handleCommitValid}
                  className="rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:brightness-105 disabled:opacity-50"
                >
                  {committing
                    ? 'Saving to Database...'
                    : `Import ${preview.validCount} Valid Product${preview.validCount === 1 ? '' : 's'}`}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/50 text-xs font-medium text-slate-400">
                    <th className="px-4 py-2.5">Row</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Product</th>
                    <th className="px-3 py-2.5">Category</th>
                    <th className="px-3 py-2.5 text-right">Qty & Unit</th>
                    <th className="px-3 py-2.5 text-right">Purchase (₹)</th>
                    <th className="px-3 py-2.5 text-right">Selling (₹)</th>
                    <th className="px-3 py-2.5 text-right">Expiry</th>
                    <th className="px-3 py-2.5 text-right">Daily Sales</th>
                    <th className="px-4 py-2.5">Validation Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {preview.rows.map((row) => (
                    <tr key={row.rowNumber} className={row.valid ? 'hover:bg-slate-800/35' : 'bg-rose-500/10'}>
                      <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-slate-400">
                        #{row.rowNumber}
                      </td>
                      <td className="px-3 py-2.5">
                        {row.valid ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Valid
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-300">
                            <XCircle className="h-3.5 w-3.5" />
                            Invalid
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-100">
                        {row.data?.name || row.raw.name || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-300">
                        {row.data?.category || row.raw.category || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                        {row.data
                          ? `${row.data.quantity} ${row.data.unit}`
                          : `${row.raw.quantity || '—'} ${row.raw.unit || ''}`}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-300">
                        {row.data ? formatCurrency(row.data.purchase_price) : row.raw.purchase_price || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-200">
                        {row.data ? formatCurrency(row.data.selling_price) : row.raw.selling_price || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-300 whitespace-nowrap">
                        {row.data ? formatDisplayDate(row.data.expiry_date) : row.raw.expiry_date || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-300">
                        {row.data ? row.data.avg_daily_sales : row.raw.avg_daily_sales || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-rose-300">
                        {row.valid ? <span className="text-slate-400">Ready to save</span> : row.errors.join(' ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
