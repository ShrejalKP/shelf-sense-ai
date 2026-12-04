import type {
  AiAnalysisRecord,
  AuthStatusResponse,
  AuthUser,
  CsvPreviewResponse,
  DashboardSummary,
  ProductInput,
  ProductWithRisk,
  ReportSummary,
  RiskLevel,
  SaleInput,
  SaleRecord,
} from '../../shared/types.ts';

let csrfTokenInMemory: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setCsrfToken(token: string | null): void {
  csrfTokenInMemory = token;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedCallback = handler;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const method = (options?.method ?? 'GET').toUpperCase();
  const extraHeaders: Record<string, string> = {};
  if (csrfTokenInMemory && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    extraHeaders['X-CSRF-Token'] = csrfTokenInMemory;
  }

  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
      ...(options?.headers ?? {}),
    },
    ...options,
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      csrfTokenInMemory = null;
      onUnauthorizedCallback?.();
    }
    const errMsg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }

  return parsed as T;
}

async function downloadAuthenticatedFile(url: string, fallbackFilename: string): Promise<void> {
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
  });
  if (!res.ok) {
    if (res.status === 401) {
      csrfTokenInMemory = null;
      onUnauthorizedCallback?.();
    }
    let errMsg = `Download failed with status ${res.status}`;
    try {
      const parsed = (await res.json()) as { error?: unknown };
      if (typeof parsed?.error === 'string') errMsg = parsed.error;
    } catch {
      // Ignore parse failure
    }
    throw new Error(errMsg);
  }

  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fallbackFilename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

export const api = {
  getAuthStatus: async () => {
    const res = await requestJson<AuthStatusResponse>('/api/auth/status');
    setCsrfToken(res.csrfToken ?? null);
    return res;
  },

  setupOwner: async (input: { username: string; displayName: string; password: string }) => {
    const res = await requestJson<{ user: AuthUser; csrfToken: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    setCsrfToken(res.csrfToken);
    return res;
  },

  login: async (input: { username: string; password: string }) => {
    const res = await requestJson<{ user: AuthUser; csrfToken: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    setCsrfToken(res.csrfToken);
    return res;
  },

  logout: async () => {
    try {
      await requestJson<{ loggedOut: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      setCsrfToken(null);
    }
  },

  getDashboard: () => requestJson<DashboardSummary>('/api/dashboard'),

  getProducts: (params?: { search?: string; category?: string; risk?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.category && params.category !== 'All') qs.set('category', params.category);
    if (params?.risk && params.risk !== 'All') qs.set('risk', params.risk);
    const query = qs.toString();
    return requestJson<{ products: ProductWithRisk[]; categories: string[]; todayDate: string }>(
      `/api/products${query ? `?${query}` : ''}`,
    );
  },

  createProduct: (input: ProductInput) =>
    requestJson<ProductWithRisk>('/api/products', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateProduct: (id: number, input: ProductInput) =>
    requestJson<ProductWithRisk>(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  deleteProduct: (id: number) =>
    requestJson<{ deleted: boolean; id: number }>(`/api/products/${id}`, {
      method: 'DELETE',
    }),

  previewCsv: (csvText: string) =>
    requestJson<CsvPreviewResponse>('/api/products/import-csv/preview', {
      method: 'POST',
      body: JSON.stringify({ csvText }),
    }),

  commitCsv: (rows: ProductInput[]) =>
    requestJson<{ importedCount: number; products: ProductWithRisk[] }>('/api/products/import-csv/commit', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),

  downloadSampleCsv: () =>
    downloadAuthenticatedFile('/api/products/sample-csv', 'sample-indian-grocery-inventory.csv'),

  getSales: () =>
    requestJson<{
      sales: SaleRecord[];
      stats: {
        totalRecords: number;
        totalUnitsSold: number;
        totalRevenue: number;
        todayUnits: number;
        todayRevenue: number;
        reversedRecords?: number;
      };
    }>('/api/sales'),

  downloadSalesCsv: (formattedDate: string) =>
    downloadAuthenticatedFile('/api/sales/export-csv', `shelfsense-sales-ledger-${formattedDate}.csv`),

  recordSale: (input: SaleInput) =>
    requestJson<{ sale: SaleRecord; updatedProduct: ProductWithRisk }>('/api/sales', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  reverseSale: (id: number, reason: string) =>
    requestJson<{ sale: SaleRecord; restoredProduct: ProductWithRisk | null }>(`/api/sales/${id}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  getLatestAiAnalysis: () => requestJson<{ analysis: AiAnalysisRecord | null }>('/api/ai/analysis'),

  runAiAnalysis: () =>
    requestJson<{ analysis: AiAnalysisRecord }>('/api/ai/analyze', {
      method: 'POST',
    }),

  getReports: () => requestJson<ReportSummary>('/api/reports'),

  downloadCsvReport: (formattedDate: string) =>
    downloadAuthenticatedFile('/api/reports/export-csv', `shelfsense-inventory-report-${formattedDate}.csv`),
};

export function formatCurrency(value: number): string {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  const hasDecimals = Math.abs(rounded - Math.round(rounded)) > 0.001;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rounded);
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 3,
  }).format(value);
}

export const IST_TIMEZONE = 'Asia/Kolkata';

export function formatDisplayDate(dateStr: string): string {
  const trimmed = dateStr.trim();
  const isoOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoOnly) {
    return `${isoOnly[3]}-${isoOnly[2]}-${isoOnly[1]}`;
  }

  let parsed: Date | null = null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    parsed = new Date(trimmed.replace(' ', 'T') + 'Z');
  } else if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    parsed = new Date(trimmed);
  }

  if (parsed && !Number.isNaN(parsed.getTime())) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: IST_TIMEZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(parsed);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${get('day')}-${get('month')}-${get('year')} ${get('hour')}:${get('minute')} IST`;
  }

  return dateStr;
}

export function formatDaysRemaining(days: number): string {
  if (days < 0) {
    const abs = Math.abs(days);
    return `Expired ${abs}d ago`;
  }
  if (days === 0) return 'Expires today';
  if (days === 1) return '1 day left';
  return `${days} days left`;
}

export function getRiskStyles(level: RiskLevel | string): {
  text: string;
  bg: string;
  border: string;
  bar: string;
  glow: string;
} {
  switch (level) {
    case 'Critical':
      return {
        text: 'text-rose-300',
        bg: 'bg-rose-500/15',
        border: 'border-rose-500/35',
        bar: 'bg-rose-500',
        glow: 'shadow-[0_0_12px_rgba(244,63,94,0.22)]',
      };
    case 'High':
      return {
        text: 'text-orange-300',
        bg: 'bg-orange-500/15',
        border: 'border-orange-500/35',
        bar: 'bg-orange-500',
        glow: 'shadow-[0_0_12px_rgba(249,115,22,0.18)]',
      };
    case 'Medium':
      return {
        text: 'text-amber-300',
        bg: 'bg-amber-500/15',
        border: 'border-amber-500/35',
        bar: 'bg-amber-400',
        glow: 'shadow-[0_0_10px_rgba(251,191,36,0.15)]',
      };
    default:
      return {
        text: 'text-emerald-300',
        bg: 'bg-emerald-500/15',
        border: 'border-emerald-500/35',
        bar: 'bg-emerald-400',
        glow: 'shadow-[0_0_10px_rgba(52,211,153,0.15)]',
      };
  }
}

export function getLocalTodayStr(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDaysToIsoDateStr(baseDateStr: string, days: number): string {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}
