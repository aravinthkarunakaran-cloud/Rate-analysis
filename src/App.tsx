import React, { useState } from 'react';
import {
  Briefcase,
  Building2,
  Calculator,
  ClipboardList,
  Cloud,
  CloudOff,
  Coins,
  Eye,
  FileBarChart2,
  FileCheck2,
  FilePlus2,
  FileSpreadsheet,
  HardHat,
  IndianRupee,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Ruler,
  Scale,
  Settings,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { NavRoute } from './types';
import { useApp } from './context/AppContext';
import { computeCommercialReconciliation } from './utils/commercialReconciliation';
import { capWarnings, paymentCount, poCount, quoteCount } from './utils/recordCounts';
import { DashboardView } from './components/views/DashboardView';
import { QuoteTrackingView } from './components/views/QuoteTrackingView';
import { RateAnalysisBuilderView } from './components/views/RateAnalysisBuilderView';
import { MasterRegisterView } from './components/views/MasterRegisterView';
import { BomGeneratorView } from './components/views/BomGeneratorView';
import { CarpentryCalculatorView } from './components/views/CarpentryCalculatorView';
import { MaterialLibraryView } from './components/views/MaterialLibraryView';
import { LabourLibraryView } from './components/views/LabourLibraryView';
import { SettingsView } from './components/views/SettingsView';
import { CommercialDashboardView } from './components/views/CommercialDashboardView';
import { ProjectRegisterView } from './components/views/ProjectRegisterView';
import { PoRegisterView } from './components/views/PoRegisterView';
import { PaymentRegisterView } from './components/views/PaymentRegisterView';
import { OtherCostsView } from './components/views/OtherCostsView';
import { PettyCashLedgerView } from './components/views/PettyCashLedgerView';
import { OutstandingSummaryView } from './components/views/OutstandingSummaryView';
import { PaymentRequestRegisterView } from './components/views/PaymentRequestRegisterView';
import { CommercialReconciliationView } from './components/views/CommercialReconciliationView';
import { CommercialReportsView } from './components/views/CommercialReportsView';
import { ToastContainer } from './components/ui/ToastContainer';
import { GoogleSignInButton } from './components/ui/GoogleSignInButton';

const NAV_ITEMS: Array<{ id: NavRoute; label: string; icon: React.ElementType }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'quotes', label: 'Quote Tracking', icon: Briefcase },
  { id: 'builder', label: 'Rate Analysis Builder', icon: Calculator },
  { id: 'register', label: 'Master Register', icon: ClipboardList },
  { id: 'bom', label: 'BOM Generator', icon: Layers },
  { id: 'carpentry', label: 'Carpentry Calculator', icon: Ruler },
  { id: 'materials', label: 'Material Library', icon: Package },
  { id: 'labour', label: 'Labour Library', icon: HardHat },
];

const COMMERCIAL_NAV_ITEMS: Array<{ id: NavRoute; label: string; icon: React.ElementType }> = [
  { id: 'comm_dashboard', label: 'Commercial Dashboard', icon: IndianRupee },
  { id: 'comm_projects', label: 'Project Register', icon: Building2 },
  { id: 'comm_pos', label: 'PO Register', icon: FileSpreadsheet },
  { id: 'comm_payments', label: 'Payment Register', icon: Wallet },
  { id: 'comm_costs', label: 'Other Project Costs', icon: Receipt },
  { id: 'comm_petty_cash', label: 'Petty Cash Ledger', icon: Coins },
  { id: 'comm_outstanding', label: 'Outstanding Summary', icon: Scale },
  { id: 'comm_payment_requests', label: 'Payment Requests', icon: FileCheck2 },
  { id: 'comm_reconciliation', label: 'Audit & Reconcile', icon: ShieldCheck },
  { id: 'comm_reports', label: 'Reports & Export', icon: FileBarChart2 },
];

const SYSTEM_NAV_ITEMS: Array<{ id: NavRoute; label: string; icon: React.ElementType }> = [
  { id: 'settings', label: 'Settings & Data', icon: Settings },
];

export default function App() {
  const {
    isLoading,
    storageError,
    saveStatus,
    route,
    setRoute,
    analyses,
    materials,
    labour,
    quotes,
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    paymentRequests,
    pettyCashEntries,
    cloudUser,
    isSigningIn,
    workspaceMeta,
    switchWorkspace,
    currentRole,
    canEdit,
    cloudError,
    signInWithGoogle,
    signOutCloud,
    createBlankAnalysis,
  } = useApp();

  const reconIssueCount = React.useMemo(
    () =>
      computeCommercialReconciliation({
        projects: commercialProjects,
        purchaseOrders,
        payments,
      }).totalActionableIssues,
    [commercialProjects, purchaseOrders, payments]
  );

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('fitoutrate_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('fitoutrate_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  // Badge shows TOTAL records (same as register/export); excluded
  // (cancelled/reversed/archived) named in tooltip via countLabelFor.
  const countFor = (id: NavRoute) => {
    if (id === 'quotes') return quoteCount(quotes).total;
    if (id === 'register') return analyses.length;
    if (id === 'materials') return materials.length;
    if (id === 'labour') return labour.length;
    if (id === 'comm_projects') return commercialProjects.length;
    if (id === 'comm_pos') return poCount(purchaseOrders).total;
    if (id === 'comm_payments') return paymentCount(payments).total;
    if (id === 'comm_costs') return otherCosts.length;
    if (id === 'comm_petty_cash') return pettyCashEntries.length;
    if (id === 'comm_payment_requests') {
      return paymentRequests.filter((r) => r.status === 'Submitted' || r.status === 'Approved').length;
    }
    if (id === 'comm_reconciliation') {
      return reconIssueCount;
    }
    return null;
  };

  const countLabelFor = (id: NavRoute): string | undefined => {
    if (id === 'quotes') return quoteCount(quotes).label;
    if (id === 'comm_pos') return poCount(purchaseOrders).label;
    if (id === 'comm_payments') return paymentCount(payments).label;
    return undefined;
  };

  const syncCapWarnings = capWarnings({
    materials: materials.length,
    labour: labour.length,
    analyses: analyses.length,
    quotes: quotes.length,
    commercialProjects: commercialProjects.length,
    purchaseOrders: purchaseOrders.length,
    payments: payments.length,
    otherCosts: otherCosts.length,
    paymentRequests: paymentRequests.length,
    pettyCashEntries: pettyCashEntries.length,
  });

  const renderView = () => {
    switch (route) {
      case 'dashboard':
        return <DashboardView />;
      case 'quotes':
        return <QuoteTrackingView />;
      case 'builder':
        return <RateAnalysisBuilderView />;
      case 'register':
        return <MasterRegisterView />;
      case 'bom':
        return <BomGeneratorView />;
      case 'carpentry':
        return <CarpentryCalculatorView />;
      case 'materials':
        return <MaterialLibraryView />;
      case 'labour':
        return <LabourLibraryView />;
      case 'comm_dashboard':
        return <CommercialDashboardView />;
      case 'comm_projects':
        return <ProjectRegisterView />;
      case 'comm_pos':
        return <PoRegisterView />;
      case 'comm_payments':
        return <PaymentRegisterView />;
      case 'comm_costs':
        return <OtherCostsView />;
      case 'comm_petty_cash':
        return <PettyCashLedgerView />;
      case 'comm_outstanding':
        return <OutstandingSummaryView />;
      case 'comm_payment_requests':
        return <PaymentRequestRegisterView />;
      case 'comm_reconciliation':
        return <CommercialReconciliationView />;
      case 'comm_reports':
        return <CommercialReportsView />;
      case 'settings':
        return <SettingsView />;
    }
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col bg-slate-900 text-slate-100 transition-all duration-200 lg:static ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        } ${
          sidebarCollapsed
            ? 'lg:w-0 lg:overflow-hidden lg:opacity-0 lg:pointer-events-none lg:translate-x-0'
            : 'lg:w-64 lg:translate-x-0 lg:opacity-100'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800 px-5 whitespace-nowrap">
          <button
            type="button"
            onClick={() => {
              setRoute('dashboard');
              setMobileMenuOpen(false);
            }}
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap"
          >
            FitOutRate
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title="Collapse side menu"
              aria-label="Collapse side menu"
              className="hidden rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:inline-flex"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
              aria-label="Close navigation menu"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="px-4 pt-4 pb-2">
          {canEdit ? (
            <button
              type="button"
              onClick={async () => {
                await createBlankAnalysis();
                setMobileMenuOpen(false);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-teal-600 px-3 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-teal-500 whitespace-nowrap"
            >
              <FilePlus2 className="h-4 w-4 shrink-0" />
              + New Rate Analysis
            </button>
          ) : (
            <div className="flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300">
              <Eye className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              View-Only Access
            </div>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4" aria-label="Main navigation">
          <div className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = route === item.id;
              const count = countFor(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setRoute(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-teal-400' : 'text-slate-400'}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {count !== null && (
                    <span title={countLabelFor(item.id)} className="font-mono text-[11px] tabular-nums text-slate-400">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="space-y-1 border-t border-slate-800 pt-3">
            <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Commercial Tracker
            </div>
            {COMMERCIAL_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = route === item.id;
              const count = countFor(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setRoute(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-teal-400' : 'text-slate-400'}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {count !== null && (
                    <span title={countLabelFor(item.id)} className="font-mono text-[11px] tabular-nums text-slate-400">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="space-y-1 border-t border-slate-800 pt-3">
            {SYSTEM_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setRoute(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-teal-400' : 'text-slate-400'}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="space-y-3 border-t border-slate-800 px-4 py-3.5 text-[11px] text-slate-400">
          {cloudUser ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-medium text-teal-400">
                    <Cloud className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {saveStatus === 'saving'
                        ? 'Syncing…'
                        : workspaceMeta && workspaceMeta.memberIds.length > 1
                          ? `Live · ${workspaceMeta.memberIds.length} members`
                          : 'Cloud Sync Active'}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-300">
                    {cloudUser.email}
                  </div>
                  {workspaceMeta && (
                    <div className="mt-1 space-y-1">
                      <div className="truncate text-[11px] font-semibold text-slate-200" title={workspaceMeta.workspaceId}>
                        {workspaceMeta.name || workspaceMeta.workspaceId}
                      </div>
                      {(workspaceMeta.availableWorkspaces?.length || 0) >= 1 && (
                        <select
                          aria-label="Switch workspace"
                          value={workspaceMeta.workspaceId}
                          onChange={(e) => switchWorkspace(e.target.value)}
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[11px] text-slate-200"
                        >
                          {workspaceMeta.availableWorkspaces!.map((w) => (
                            <option key={w.id} value={w.id}>{w.name} · {w.memberCount} members</option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
                  {workspaceMeta?.lookupNote && (
                    <div className="mt-1 text-[10px] font-medium text-amber-300">{workspaceMeta.lookupNote}</div>
                  )}
                  {saveStatus === 'error' && (
                    <div className="mt-1 text-[10px] font-medium text-red-300">
                      Sync error — changes may be local only. Check connection and retry.
                    </div>
                  )}
                  {syncCapWarnings.map((w) => (
                    <div key={w} className="mt-1 text-[10px] font-medium text-amber-300">{w}</div>
                  ))}
                  {currentRole === 'viewer' && (
                    <div className="mt-1 inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                      <Eye className="h-2.5 w-2.5" /> View-Only
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={signOutCloud}
                  title="Sign out"
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-medium text-slate-300">
                <CloudOff className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span>Local Mode (IndexedDB)</span>
              </div>
              <GoogleSignInButton
                onClick={signInWithGoogle}
                disabled={isSigningIn}
                label={isSigningIn ? 'Signing in…' : 'Sync across devices'}
                compact
              />
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="rounded-md p-2 text-slate-700 hover:bg-slate-100"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-display text-base font-bold text-slate-900">FitOutRate</span>
          {canEdit ? (
            <button
              type="button"
              onClick={createBlankAnalysis}
              className="rounded-md bg-teal-700 px-2.5 py-1.5 text-xs font-medium text-white whitespace-nowrap"
            >
              + New
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-600">
              <Eye className="h-3 w-3" /> Read-Only
            </span>
          )}
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {sidebarCollapsed && (
            <div className="mb-4 hidden items-center justify-between border-b border-slate-200 pb-3 lg:flex">
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                title="Open side menu"
              >
                <PanelLeftOpen className="h-4 w-4 text-slate-600" />
                Open Menu
              </button>
              <span className="font-display text-sm font-bold tracking-tight text-slate-900">
                FitOutRate
              </span>
            </div>
          )}
          {storageError && (
            <div className="mb-5 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              Storage Error: {storageError}
            </div>
          )}
          {cloudError && (
            <div className="mb-5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              Cloud Sync Notice: {cloudError}
            </div>
          )}
          {isLoading ? (
            <div className="mx-auto max-w-4xl space-y-4 py-12">
              <div className="h-7 w-48 animate-pulse rounded bg-slate-200" />
              <div className="h-28 w-full animate-pulse rounded-lg bg-slate-200" />
              <div className="h-64 w-full animate-pulse rounded-lg bg-slate-200" />
            </div>
          ) : (
            renderView()
          )}
        </main>
      </div>

      <ToastContainer />
    </div>
  );
}
