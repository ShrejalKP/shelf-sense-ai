import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  BarChart3,
  Bell,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Layers,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ShoppingCart,
  Sparkles,
  X,
} from 'lucide-react';
import type { AiAnalysisRecord, AuthUser, DashboardSummary, ProductWithRisk } from '../shared/types.ts';
import { AiAdvisorView } from './components/AiAdvisorView.tsx';
import { AlertDrawer } from './components/AlertDrawer.tsx';
import { AuthView } from './components/AuthView.tsx';
import { CsvImportView } from './components/CsvImportView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { InventoryView } from './components/InventoryView.tsx';
import { ProductDetailModal } from './components/ProductDetailModal.tsx';
import { ProductFormModal } from './components/ProductFormModal.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SalesView } from './components/SalesView.tsx';
import { api, setUnauthorizedHandler } from './lib/api.ts';

type TabKey = 'dashboard' | 'inventory' | 'csv' | 'sales' | 'ai' | 'reports';

const NAV_ITEMS: { key: TabKey; label: string; icon: typeof BarChart3 }[] = [
  { key: 'dashboard', label: 'Dashboard', icon: BarChart3 },
  { key: 'inventory', label: 'Inventory & Expiry', icon: Package },
  { key: 'csv', label: 'CSV Import', icon: FileSpreadsheet },
  { key: 'sales', label: 'Sales Management', icon: ShoppingCart },
  { key: 'ai', label: 'AI Waste Advisor', icon: Sparkles },
  { key: 'reports', label: 'Reports', icon: FileText },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [alertDrawerOpen, setAlertDrawerOpen] = useState(false);

  const [authChecking, setAuthChecking] = useState(true);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const [dashboardData, setDashboardData] = useState<DashboardSummary | null>(null);
  const [products, setProducts] = useState<ProductWithRisk[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [latestAi, setLatestAi] = useState<AiAnalysisRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductWithRisk | null>(null);
  const [inspectingProduct, setInspectingProduct] = useState<ProductWithRisk | null>(null);
  const [preselectedSaleProductId, setPreselectedSaleProductId] = useState<number | null>(null);
  const [dataVersion, setDataVersion] = useState(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((current) => (current === msg ? null : current));
    }, 4500);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthUser(null);
      setDashboardData(null);
      setProducts([]);
      setLatestAi(null);
      setSessionNotice('Your session expired or was signed out. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    let active = true;
    async function checkAuth() {
      setAuthChecking(true);
      try {
        const status = await api.getAuthStatus();
        if (!active) return;
        setNeedsSetup(status.needsSetup);
        setAuthUser(status.authenticated ? status.user : null);
      } catch {
        if (!active) return;
        setAuthUser(null);
      } finally {
        if (active) setAuthChecking(false);
      }
    }
    void checkAuth();
    return () => {
      active = false;
    };
  }, []);

  const refreshAll = useCallback(async () => {
    if (!authUser) return;
    setLoading(true);
    setGlobalError(null);
    try {
      const [dash, inv, aiRes] = await Promise.all([
        api.getDashboard(),
        api.getProducts(),
        api.getLatestAiAnalysis().catch(() => ({ analysis: null })),
      ]);
      setDashboardData(dash);
      setProducts(inv.products);
      setCategories(inv.categories);
      setLatestAi(aiRes.analysis);
      setDataVersion((v) => v + 1);
    } catch (err: unknown) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to connect to inventory backend.');
    } finally {
      setLoading(false);
    }
  }, [authUser]);

  useEffect(() => {
    if (authUser) {
      void refreshAll();
    }
  }, [authUser, refreshAll]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await api.logout();
    } finally {
      setAuthUser(null);
      setDashboardData(null);
      setProducts([]);
      setLatestAi(null);
      setAlertDrawerOpen(false);
      setModalOpen(false);
      setInspectingProduct(null);
      setSessionNotice('Signed out securely.');
      setLoggingOut(false);
    }
  }

  function openAddModal() {
    setEditingProduct(null);
    setModalOpen(true);
  }

  function openEditModal(product: ProductWithRisk) {
    setEditingProduct(product);
    setModalOpen(true);
  }

  function handleQuickSale(product: ProductWithRisk) {
    setPreselectedSaleProductId(product.id);
    setActiveTab('sales');
  }

  const urgentCount = products.filter(
    (p) => p.quantity > 0 && (p.riskLevel === 'Critical' || p.riskLevel === 'High'),
  ).length;

  const activeNavMeta = NAV_ITEMS.find((n) => n.key === activeTab) ?? NAV_ITEMS[0];

  if (authChecking) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="flex min-h-screen items-center justify-center text-slate-300">
          <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/85 px-5 py-3.5 text-sm backdrop-blur-xl">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-cyan-400 border-t-transparent" />
            <span>Verifying store session...</span>
          </div>
        </div>
      </MotionConfig>
    );
  }

  if (!authUser) {
    return (
      <MotionConfig reducedMotion="user">
        <AuthView
          needsSetup={needsSetup}
          sessionNotice={sessionNotice}
          onAuthenticated={(user) => {
            setAuthUser(user);
            setNeedsSetup(false);
            setSessionNotice(null);
          }}
        />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen text-slate-100 lg:flex">
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              key="mobile-nav-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 z-40 bg-slate-950/75 backdrop-blur-xs lg:hidden"
              onClick={() => setMobileMenuOpen(false)}
            />
          )}
        </AnimatePresence>

        <aside
          className={`no-print fixed inset-y-0 left-0 z-50 flex flex-col border-r border-slate-800/90 bg-slate-950/90 backdrop-blur-xl transition-all duration-200 lg:static lg:translate-x-0 ${
            mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
          } ${sidebarCollapsed ? 'lg:w-[76px] w-64' : 'w-64'}`}
        >
          <div className="flex h-16 items-center justify-between border-b border-slate-800/80 px-4">
            <button
              type="button"
              onClick={() => {
                setActiveTab('dashboard');
                setMobileMenuOpen(false);
              }}
              className="flex items-center gap-2.5 overflow-hidden text-left"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-400 via-blue-500 to-violet-500 text-slate-950 shadow-[0_0_16px_rgba(56,189,248,0.28)]">
                <Layers className="h-4 w-4" />
              </span>
              {!sidebarCollapsed && (
                <span className="font-display text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap">
                  ShelfSense AI
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 lg:hidden"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <nav className="flex-1 space-y-1 p-3" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  title={sidebarCollapsed ? item.label : undefined}
                  onClick={() => {
                    setActiveTab(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium whitespace-nowrap transition-colors ${
                    isActive
                      ? 'text-cyan-200'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                  } ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''}`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="sidebar-active-bg"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-lg border border-cyan-500/30 bg-gradient-to-r from-cyan-500/15 to-blue-500/10"
                    />
                  )}
                  <Icon
                    className={`relative z-10 h-4 w-4 shrink-0 ${
                      isActive ? 'text-cyan-300' : 'text-slate-400'
                    }`}
                  />
                  {!sidebarCollapsed && <span className="relative z-10">{item.label}</span>}
                </button>
              );
            })}
          </nav>

          <div className="border-t border-slate-800/80 p-4 text-xs text-slate-400">
            {sidebarCollapsed ? (
              <div className="text-center font-mono text-[10px] text-slate-500">AI</div>
            ) : (
              <>
                <div className="font-semibold text-slate-200">ShelfSense AI</div>
                <div className="mt-0.5 leading-snug text-slate-400">
                  AI Smart Inventory Expiry and Waste Predictor
                </div>
              </>
            )}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-800/80 bg-[#060A14]/80 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-lg border border-slate-800 bg-slate-900/70 p-2 text-slate-300 hover:bg-slate-800 lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setSidebarCollapsed((c) => !c)}
                className="hidden rounded-lg border border-slate-800 bg-slate-900/70 p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 lg:inline-flex"
                aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>
              <h1 className="truncate text-base font-semibold text-slate-100 sm:text-lg">
                {activeNavMeta.label}
              </h1>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setAlertDrawerOpen(true)}
                className="relative inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-700 hover:bg-slate-800 whitespace-nowrap"
                aria-label="Open expiry risk alerts"
              >
                <Bell className={`h-4 w-4 ${urgentCount > 0 ? 'text-orange-300' : 'text-slate-400'}`} />
                <span className="hidden sm:inline">Alerts</span>
                <span
                  className={`font-mono text-xs font-semibold tabular-nums ${
                    urgentCount > 0 ? 'text-rose-300' : 'text-slate-400'
                  }`}
                >
                  {urgentCount}
                </span>
              </button>

              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-[0_0_18px_rgba(56,189,248,0.22)] transition-transform hover:brightness-105 active:scale-[0.98] sm:text-sm whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                Add Product
              </button>

              <button
                type="button"
                onClick={() => void handleLogout()}
                disabled={loggingOut}
                title={`Signed in as ${authUser.display_name} (@${authUser.username})`}
                aria-label="Sign out"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-800 hover:text-white disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5 text-slate-400" />
                <span className="hidden md:inline">{loggingOut ? 'Signing out...' : 'Sign Out'}</span>
              </button>
            </div>
          </header>

          <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-[1440px] space-y-5">
              {globalError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
                  {globalError}
                </div>
              )}

              <AnimatePresence mode="wait">
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                >
                  {activeTab === 'dashboard' && (
                    <DashboardView
                      data={dashboardData}
                      products={products}
                      latestAi={latestAi}
                      loading={loading}
                      onNavigate={(tab) => setActiveTab(tab)}
                      onInspectProduct={(p) => setInspectingProduct(p)}
                      onAddProduct={openAddModal}
                    />
                  )}

                  {activeTab === 'inventory' && (
                    <InventoryView
                      products={products}
                      categories={categories}
                      loading={loading}
                      onAddProduct={openAddModal}
                      onInspectProduct={(p) => setInspectingProduct(p)}
                      onEditProduct={openEditModal}
                      onQuickSale={handleQuickSale}
                      onDeleted={(msg) => {
                        showToast(msg);
                        void refreshAll();
                      }}
                    />
                  )}

                  {activeTab === 'csv' && (
                    <CsvImportView
                      onImported={(msg) => {
                        showToast(msg);
                        void refreshAll();
                        setActiveTab('inventory');
                      }}
                    />
                  )}

                  {activeTab === 'sales' && (
                    <SalesView
                      products={products}
                      salesTrend={dashboardData?.recentSalesTrend ?? []}
                      preselectedProductId={preselectedSaleProductId}
                      refreshKey={dataVersion}
                      onClearPreselect={() => setPreselectedSaleProductId(null)}
                      onSaleRecorded={(msg) => {
                        showToast(msg);
                        void refreshAll();
                      }}
                    />
                  )}

                  {activeTab === 'ai' && (
                    <AiAdvisorView
                      products={products}
                      refreshKey={dataVersion}
                      onAnalysisUpdated={(analysis) => {
                        setLatestAi(analysis);
                        setDataVersion((v) => v + 1);
                      }}
                    />
                  )}

                  {activeTab === 'reports' && <ReportsView refreshKey={dataVersion} />}
                </motion.div>
              </AnimatePresence>
            </div>
          </main>
        </div>

        <AnimatePresence>
          {toast && (
            <motion.div
              key="toast-banner"
              initial={{ opacity: 0, y: 20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 380, damping: 28 }}
              role="status"
              className="no-print fixed bottom-5 right-5 z-50 flex max-w-md items-center gap-3 rounded-xl border border-emerald-500/35 bg-slate-900/95 px-4 py-3 text-sm text-emerald-200 shadow-[0_16px_40px_rgba(0,0,0,0.5)] backdrop-blur-xl"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span className="flex-1">{toast}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AlertDrawer
          open={alertDrawerOpen}
          products={products}
          onClose={() => setAlertDrawerOpen(false)}
          onInspectProduct={(p) => setInspectingProduct(p)}
          onQuickSale={handleQuickSale}
          onGoToAi={() => setActiveTab('ai')}
        />

        <ProductDetailModal
          product={inspectingProduct}
          onClose={() => setInspectingProduct(null)}
          onEdit={openEditModal}
          onQuickSale={handleQuickSale}
        />

        <ProductFormModal
          open={modalOpen}
          editingProduct={editingProduct}
          onClose={() => setModalOpen(false)}
          onSaved={(msg) => {
            showToast(msg);
            void refreshAll();
          }}
        />
      </div>
    </MotionConfig>
  );
}
