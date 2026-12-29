import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  BarChart3,
  CheckSquare,
  Columns3,
  Download,
  FileSpreadsheet,
  FileText,
  List,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import type { QuoteBoqType, QuoteRecord, QuoteStatus } from '../../types';
import { useApp } from '../../context/AppContext';
import {
  computeQuoteDashboardMetrics,
  filterQuotes,
  formatInr,
  formatInrCompact,
  QUOTE_BOQ_TYPES,
  QUOTE_STATUSES,
  type QuoteVersionMode,
} from '../../utils/quoteCalculations';
import { formatDateShort, formatDateTimeShort } from '../../utils/formatters';
import {
  downloadQuoteImportTemplate,
  exportQuoteDashboardToExcel,
  exportQuotesToCsv,
  exportQuotesToExcel,
} from '../../services/quoteExportService';
import {
  exportQuoteDashboardPdf,
  exportQuoteRegisterPdf,
} from '../../services/quotePdfService';
import { QuoteCharts } from '../ui/QuoteCharts';
import { QuoteDetailView } from '../ui/QuoteDetailView';
import { QuoteImportModal } from '../ui/QuoteImportModal';
import { CustomColumnManager } from '../ui/CustomColumnManager';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { compareSortValues, SortableTh, type SortState, toggleSort as toggleSortState } from '../ui/SortableTh';

type TabMode = 'dashboard' | 'register';
type SortField = string;
type FirmSummarySortKey = 'label' | 'count' | 'totalValue' | 'wonValue';

interface ColumnDef {
  id: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  isCustom?: boolean;
  sortKey?: SortField;
}

const DEFAULT_BASE_COLUMNS: ColumnDef[] = [
  { id: 'quoteId', label: 'Quote ID', sortKey: 'quoteId' },
  { id: 'firmName', label: 'Firm Name', sortKey: 'firmName' },
  { id: 'projectName', label: 'Project Name', sortKey: 'projectName' },
  { id: 'boqVersion', label: 'BOQ Version', align: 'center', sortKey: 'boqVersion' },
  { id: 'dateSubmitted', label: 'Date Submitted', sortKey: 'dateSubmitted' },
  { id: 'dateDrawingReceived', label: 'Drawing Received', sortKey: 'dateDrawingReceived' },
  { id: 'boqType', label: 'BOQ Type', sortKey: 'boqType' },
  { id: 'status', label: 'Current Status', sortKey: 'status' },
  { id: 'boqValue', label: 'BOQ Value', align: 'right', sortKey: 'boqValue' },
  { id: 'designFee', label: 'Design Fee', align: 'right', sortKey: 'designFee' },
  { id: 'pmcFee', label: 'PMC Fee', align: 'right', sortKey: 'pmcFee' },
  { id: 'gstAmount', label: 'GST Amount', align: 'right', sortKey: 'gstAmount' },
  { id: 'totalValue', label: 'Total Value', align: 'right', sortKey: 'totalValue' },
  { id: 'updatedAt', label: 'Last Updated', sortKey: 'updatedAt' },
];

const PREFS_STORAGE_KEY = 'fitoutrate_quote_table_prefs_v1';

interface SavedPrefs {
  hiddenColumnIds: string[];
  columnOrder: string[];
  versionMode: QuoteVersionMode;
  pageSize: number;
}

function loadPrefs(): SavedPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) throw new Error('empty');
    const parsed = JSON.parse(raw) as Partial<SavedPrefs>;
    return {
      hiddenColumnIds: Array.isArray(parsed.hiddenColumnIds) ? parsed.hiddenColumnIds : [],
      columnOrder: Array.isArray(parsed.columnOrder) ? parsed.columnOrder : [],
      versionMode: parsed.versionMode === 'all' ? 'all' : 'latest',
      pageSize: typeof parsed.pageSize === 'number' && parsed.pageSize >= 10 ? parsed.pageSize : 25,
    };
  } catch {
    return { hiddenColumnIds: [], columnOrder: [], versionMode: 'latest', pageSize: 25 };
  }
}

const STATUS_BADGE: Record<QuoteStatus, string> = {
  Won: 'bg-teal-50 text-teal-800 border-teal-200',
  'BOQ Pending': 'bg-amber-50 text-amber-800 border-amber-200',
  'Under Negotiation': 'bg-blue-50 text-blue-800 border-blue-200',
  Dropped: 'bg-red-50 text-red-800 border-red-200',
};

export const QuoteTrackingView: React.FC = () => {
  const {
    quotes,
    customColumns,
    settings,
    activeQuoteId,
    setActiveQuoteId,
    bulkUpdateQuoteStatus,
    bulkArchiveQuotes,
    deleteQuotesBulk,
    pushToast,
  } = useApp();

  const quoteCustomCols = useMemo(
    () => customColumns.filter((c) => c.scope === 'quote'),
    [customColumns]
  );

  const [creatingNew, setCreatingNew] = useState(false);
  const [tab, setTab] = useState<TabMode>('dashboard');
  const [importOpen, setImportOpen] = useState(false);
  const [customColsOpen, setCustomColsOpen] = useState(false);
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<QuoteStatus | 'All'>('All');
  const [boqTypeFilter, setBoqTypeFilter] = useState<QuoteBoqType | 'All'>('All');
  const [firmFilter, setFirmFilter] = useState<string | 'All'>('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  // Table state persisted in localStorage
  const [prefs, setPrefs] = useState<SavedPrefs>(loadPrefs);
  const [sort, setSort] = useState<SortState<SortField>>({ key: 'dateSubmitted', dir: 'desc' });
  const [firmSort, setFirmSort] = useState<SortState<FirmSummarySortKey>>({ key: 'totalValue', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkStatusTarget, setBulkStatusTarget] = useState<QuoteStatus>('Under Negotiation');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [confirmBulkArchive, setConfirmBulkArchive] = useState<boolean | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage errors
    }
  }, [prefs]);

  const firmOptions = useMemo(
    () =>
      Array.from(new Set(quotes.map((q) => q.firmName.trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b)
      ),
    [quotes]
  );

  // Columns merged with custom quote columns and saved order
  const allColumns = useMemo<ColumnDef[]>(() => {
    const customDefs: ColumnDef[] = quoteCustomCols.map((c) => ({
      id: `custom:${c.id}`,
      label: c.name,
      align: c.dataType === 'currency' || c.dataType === 'number' || c.dataType === 'percentage' ? 'right' : c.dataType === 'checkbox' ? 'center' : 'left',
      isCustom: true,
      sortKey: `custom:${c.id}`,
    }));
    const combined = [...DEFAULT_BASE_COLUMNS, ...customDefs];
    if (prefs.columnOrder.length === 0) return combined;
    const rank = new Map(prefs.columnOrder.map((id, i) => [id, i]));
    return [...combined].sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id)! : 999;
      const rb = rank.has(b.id) ? rank.get(b.id)! : 999;
      return ra - rb;
    });
  }, [quoteCustomCols, prefs.columnOrder]);

  const visibleColumns = useMemo(
    () => allColumns.filter((c) => !prefs.hiddenColumnIds.includes(c.id)),
    [allColumns, prefs.hiddenColumnIds]
  );

  const filteredQuotes = useMemo(() => {
    const list = filterQuotes(quotes, {
      search,
      status: statusFilter,
      boqType: boqTypeFilter,
      firmName: firmFilter,
      dateFrom,
      dateTo,
      includeArchived: showArchived,
    });
    const sorted = [...list].sort((a, b) => {
      if (sort.key.startsWith('custom:')) {
        const cId = sort.key.slice(7);
        const def = quoteCustomCols.find((c) => c.id === cId);
        const av = a.customFields?.[cId];
        const bv = b.customFields?.[cId];
        if (def && (def.dataType === 'currency' || def.dataType === 'number' || def.dataType === 'percentage')) {
          return compareSortValues(
            av === undefined || av === '' || av === null ? null : Number(av),
            bv === undefined || bv === '' || bv === null ? null : Number(bv),
            sort.dir
          );
        }
        return compareSortValues(av, bv, sort.dir);
      }
      return compareSortValues(
        (a as unknown as Record<string, unknown>)[sort.key],
        (b as unknown as Record<string, unknown>)[sort.key],
        sort.dir
      );
    });
    return sorted;
  }, [quotes, search, statusFilter, boqTypeFilter, firmFilter, dateFrom, dateTo, showArchived, sort, quoteCustomCols]);

  const dashboardMetrics = useMemo(
    () =>
      computeQuoteDashboardMetrics(quotes, {
        versionMode: prefs.versionMode,
        filters: {
          search,
          status: statusFilter,
          boqType: boqTypeFilter,
          firmName: firmFilter,
          dateFrom,
          dateTo,
        },
      }),
    [quotes, prefs.versionMode, search, statusFilter, boqTypeFilter, firmFilter, dateFrom, dateTo]
  );

  const sortedValueByFirm = useMemo(() => {
    return [...dashboardMetrics.valueByFirm].sort((a, b) =>
      compareSortValues(a[firmSort.key], b[firmSort.key], firmSort.dir)
    );
  }, [dashboardMetrics.valueByFirm, firmSort]);

  const handleFirmSort = (key: FirmSummarySortKey) => {
    setFirmSort((prev) => toggleSortState(prev, key, key === 'label' ? 'asc' : 'desc'));
  };

  const totalPages = Math.max(1, Math.ceil(filteredQuotes.length / prefs.pageSize));
  const safePage = Math.min(page, totalPages);
  const pageQuotes = useMemo(() => {
    const start = (safePage - 1) * prefs.pageSize;
    return filteredQuotes.slice(start, start + prefs.pageSize);
  }, [filteredQuotes, safePage, prefs.pageSize]);

  const selectedQuotes = useMemo(
    () => quotes.filter((q) => selectedIds.has(q.id)),
    [quotes, selectedIds]
  );

  const hasFilters = Boolean(
    search.trim() ||
      statusFilter !== 'All' ||
      boqTypeFilter !== 'All' ||
      firmFilter !== 'All' ||
      dateFrom ||
      dateTo ||
      showArchived
  );

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('All');
    setBoqTypeFilter('All');
    setFirmFilter('All');
    setDateFrom('');
    setDateTo('');
    setShowArchived(false);
    setPage(1);
  };

  const toggleSort = (key: SortField) => {
    const descDefault = [
      'boqValue',
      'designFee',
      'pmcFee',
      'gstAmount',
      'totalValue',
      'dateSubmitted',
      'dateDrawingReceived',
      'updatedAt',
    ];
    setSort((prev) => toggleSortState(prev, key, descDefault.includes(key) ? 'desc' : 'asc'));
  };

  const toggleColumnVisibility = (id: string) => {
    setPrefs((prev) => {
      const hidden = new Set(prev.hiddenColumnIds);
      if (hidden.has(id)) hidden.delete(id);
      else hidden.add(id);
      return { ...prev, hiddenColumnIds: Array.from(hidden) };
    });
  };

  const moveColumn = (id: string, dir: -1 | 1) => {
    const ids = allColumns.map((c) => c.id);
    const idx = ids.indexOf(id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= ids.length) return;
    [ids[idx], ids[swapIdx]] = [ids[swapIdx], ids[idx]];
    setPrefs((prev) => ({ ...prev, columnOrder: ids }));
  };

  const toggleSelectAllOnPage = () => {
    const pageIds = pageQuotes.map((q) => q.id);
    const allChecked = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allChecked) pageIds.forEach((id) => next.delete(id));
      else pageIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const toggleRowSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderCell = (q: QuoteRecord, col: ColumnDef) => {
    if (col.isCustom) {
      const cId = col.id.replace('custom:', '');
      const def = quoteCustomCols.find((c) => c.id === cId);
      const val = q.customFields?.[cId];
      if (!def || val === undefined || val === '' || val === null) return <span className="text-slate-300">—</span>;
      if (def.dataType === 'checkbox') return val ? 'Yes' : 'No';
      if (def.dataType === 'currency') return <span className="font-mono tabular-nums">{formatInr(Number(val) || 0, 0)}</span>;
      if (def.dataType === 'percentage') return <span className="font-mono tabular-nums">{val}%</span>;
      if (def.dataType === 'date') return formatDateShort(String(val));
      return String(val);
    }

    switch (col.id) {
      case 'quoteId':
        return (
          <span className="font-mono font-semibold text-teal-800 whitespace-nowrap">
            {q.quoteId}
            {q.archived && <span className="ml-1.5 text-[10px] font-normal text-slate-400">(Arch)</span>}
          </span>
        );
      case 'firmName':
        return <span className="font-medium text-slate-900">{q.firmName || '—'}</span>;
      case 'projectName':
        return <span className="text-slate-800">{q.projectName || '—'}</span>;
      case 'boqVersion':
        return (
          <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700">
            {q.boqVersion}
          </span>
        );
      case 'dateSubmitted':
        return <span className="whitespace-nowrap text-slate-600">{formatDateShort(q.dateSubmitted)}</span>;
      case 'dateDrawingReceived':
        return <span className="whitespace-nowrap text-slate-600">{formatDateShort(q.dateDrawingReceived)}</span>;
      case 'boqType':
        return <span className="whitespace-nowrap text-slate-700">{q.boqType}</span>;
      case 'status':
        return (
          <span className={`inline-block whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[q.status]}`}>
            {q.status}
          </span>
        );
      case 'boqValue':
        return <span className="font-mono tabular-nums">{formatInr(q.boqValue, 0)}</span>;
      case 'designFee':
        return <span className="font-mono tabular-nums">{formatInr(q.designFee, 0)}</span>;
      case 'pmcFee':
        return <span className="font-mono tabular-nums">{formatInr(q.pmcFee, 0)}</span>;
      case 'gstAmount':
        return <span className="font-mono tabular-nums text-slate-600">{formatInr(q.gstAmount, 0)}</span>;
      case 'totalValue':
        return <span className="font-mono font-semibold tabular-nums text-slate-900">{formatInr(q.totalValue, 0)}</span>;
      case 'updatedAt':
        return <span className="whitespace-nowrap text-[11px] text-slate-500">{formatDateTimeShort(q.updatedAt)}</span>;
      default:
        return null;
    }
  };

  // Detail/Create full view takes over cleanly when active
  const activeQuote = activeQuoteId ? quotes.find((q) => q.id === activeQuoteId) || null : null;
  if (creatingNew || activeQuote) {
    return (
      <>
        <QuoteDetailView
          existingQuote={creatingNew ? null : activeQuote}
          onBack={() => {
            setCreatingNew(false);
            setActiveQuoteId(null);
            window.location.hash = '#/quotes';
          }}
          onSelectQuote={(id) => {
            setCreatingNew(false);
            setActiveQuoteId(id);
            window.location.hash = `#/quotes/${id}`;
          }}
          onOpenCustomColumns={() => setCustomColsOpen(true)}
        />
        <CustomColumnManager
          open={customColsOpen}
          onClose={() => setCustomColsOpen(false)}
          scope="quote"
        />
      </>
    );
  }

  const filterSummaryText = [
    statusFilter !== 'All' ? `Status: ${statusFilter}` : '',
    boqTypeFilter !== 'All' ? `Type: ${boqTypeFilter}` : '',
    firmFilter !== 'All' ? `Firm: ${firmFilter}` : '',
    dateFrom || dateTo ? `Dates: ${dateFrom || 'Start'} to ${dateTo || 'Now'}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 pb-12">
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-4 lg:flex-row lg:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Quote Tracking & Tenders
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Track submitted BOQs, revisions, win rate, client firms, and commercial totals in INR (₹) using a GST-exclusive calculation model.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCustomColsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Custom Columns
          </button>

          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Import Excel / CSV
          </button>

          {/* Export Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setExportMenuOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export
            </button>
            {exportMenuOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setExportMenuOpen(false)} />
                <div className="absolute right-0 z-30 mt-1.5 w-64 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg text-xs">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Excel Workbooks (.xlsx)
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      exportQuotesToExcel(quotes, customColumns, {
                        filenamePrefix: 'FitOutRate_All_Quotes',
                        versionMode: prefs.versionMode,
                      });
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700" />
                    Export All Quotes (Excel)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportQuotesToExcel(filteredQuotes, customColumns, {
                        filenamePrefix: 'FitOutRate_Filtered_Quotes',
                        versionMode: prefs.versionMode,
                      });
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700" />
                    Export Filtered Quotes ({filteredQuotes.length})
                  </button>
                  <button
                    type="button"
                    disabled={selectedQuotes.length === 0}
                    onClick={() => {
                      exportQuotesToExcel(selectedQuotes, customColumns, {
                        filenamePrefix: 'FitOutRate_Selected_Quotes',
                        versionMode: prefs.versionMode,
                      });
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700" />
                    Export Selected Quotes ({selectedQuotes.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportQuoteDashboardToExcel(dashboardMetrics);
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
                  >
                    <BarChart3 className="h-3.5 w-3.5 text-teal-700" />
                    Export Dashboard Summary (Excel)
                  </button>

                  <div className="my-1 border-t border-slate-100" />
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    CSV Exports
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      exportQuotesToCsv(quotes, customColumns, 'FitOutRate_All_Quotes');
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
                  >
                    All Quotes (CSV)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportQuotesToCsv(filteredQuotes, customColumns, 'FitOutRate_Filtered_Quotes');
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
                  >
                    Filtered Quotes ({filteredQuotes.length}) (CSV)
                  </button>
                  <button
                    type="button"
                    disabled={selectedQuotes.length === 0}
                    onClick={() => {
                      exportQuotesToCsv(selectedQuotes, customColumns, 'FitOutRate_Selected_Quotes');
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  >
                    Selected Quotes ({selectedQuotes.length}) (CSV)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      downloadQuoteImportTemplate(customColumns);
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-500 hover:bg-slate-100"
                  >
                    Blank Import Template (CSV)
                  </button>

                  <div className="my-1 border-t border-slate-100" />
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    PDF Reports
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      exportQuoteRegisterPdf(filteredQuotes, settings, 'Filtered Quote Register');
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
                  >
                    <FileText className="h-3.5 w-3.5 text-slate-500" />
                    Filtered Register (PDF)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportQuoteRegisterPdf(quotes.filter((q) => !q.archived), settings, 'Full Quote Register');
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
                  >
                    <FileText className="h-3.5 w-3.5 text-slate-500" />
                    Full Active Register (PDF)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportQuoteDashboardPdf(dashboardMetrics, settings, filterSummaryText);
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
                  >
                    <FileText className="h-3.5 w-3.5 text-teal-700" />
                    Dashboard Summary (PDF)
                  </button>
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setCreatingNew(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            New Quote
          </button>
        </div>
      </div>

      {/* Tabs + Version Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setTab('dashboard')}
            className={`inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'dashboard'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Dashboard
          </button>
          <button
            type="button"
            onClick={() => setTab('register')}
            className={`inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'register'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <List className="h-3.5 w-3.5" />
            Quote Register ({filteredQuotes.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Dashboard Revision Rule:</span>
          <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setPrefs((p) => ({ ...p, versionMode: 'latest' }))}
              className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                prefs.versionMode === 'latest'
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
              title="Counts only the highest BOQ version per quote group to prevent double-counting"
            >
              Latest Version Only
            </button>
            <button
              type="button"
              onClick={() => setPrefs((p) => ({ ...p, versionMode: 'all' }))}
              className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                prefs.versionMode === 'all'
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              All Versions
            </button>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search Firm, Project, Quote ID, Version…"
              className="w-full rounded-md border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as QuoteStatus | 'All');
              setPage(1);
            }}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
          >
            <option value="All">All Statuses</option>
            {QUOTE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={boqTypeFilter}
            onChange={(e) => {
              setBoqTypeFilter(e.target.value as QuoteBoqType | 'All');
              setPage(1);
            }}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
          >
            <option value="All">All BOQ Types</option>
            {QUOTE_BOQ_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            value={firmFilter}
            onChange={(e) => {
              setFirmFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
          >
            <option value="All">All Firms</option>
            {firmOptions.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              title="From Submission Date"
              className="w-full min-w-0 rounded-md border border-slate-300 px-2 py-1.5 text-[11px] focus:border-teal-700 focus:outline-none"
            />
            <span className="text-slate-400">–</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              title="To Submission Date"
              className="w-full min-w-0 rounded-md border border-slate-300 px-2 py-1.5 text-[11px] focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            {tab === 'register' && (
              <label className="flex cursor-pointer items-center gap-1.5 text-slate-600">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => {
                    setShowArchived(e.target.checked);
                    setPage(1);
                  }}
                  className="accent-teal-700"
                />
                Show Archived
              </label>
            )}
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                Reset Filters
              </button>
            )}
          </div>
          <div className="text-[11px] text-slate-500">
            {tab === 'dashboard'
              ? `Showing ${dashboardMetrics.totalQuotes} quote(s) (${
                  prefs.versionMode === 'latest' ? 'latest active version per group' : 'all versions'
                }, archived excluded)`
              : `${filteredQuotes.length} matching record(s)`}
          </div>
        </div>
      </div>

      {/* DASHBOARD TAB */}
      {tab === 'dashboard' && (
        <div className="space-y-5">
          {/* KPI Cards */}
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Total Quotes
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {dashboardMetrics.totalQuotes}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {prefs.versionMode === 'latest' ? 'Latest versions' : 'All versions'}
              </div>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-amber-800">
                BOQ Pending
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-900">
                {dashboardMetrics.boqPending}
              </div>
              <div className="mt-0.5 text-[11px] text-amber-700">Awaiting client action</div>
            </div>

            <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-blue-800">
                Under Negotiation
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-blue-900">
                {dashboardMetrics.underNegotiation}
              </div>
              <div className="mt-0.5 text-[11px] text-blue-700">Active commercial talks</div>
            </div>

            <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-teal-800">
                Won Quotes
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-900">
                {dashboardMetrics.wonQuotes}
              </div>
              <div className="mt-0.5 text-[11px] text-teal-700">Awarded projects</div>
            </div>

            <div className="rounded-lg border border-red-200 bg-red-50/40 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-red-800">
                Dropped Quotes
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-red-900">
                {dashboardMetrics.droppedQuotes}
              </div>
              <div className="mt-0.5 text-[11px] text-red-700">Closed lost / dropped</div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Total Quoted Value
              </div>
              <div
                className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900"
                title={formatInr(dashboardMetrics.totalQuotedValue)}
              >
                {formatInrCompact(dashboardMetrics.totalQuotedValue)}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                {formatInr(dashboardMetrics.totalQuotedValue, 0)}
              </div>
            </div>

            <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-teal-800">
                Total Won Value
              </div>
              <div
                className="mt-1 font-mono text-xl font-bold tabular-nums text-teal-950"
                title={formatInr(dashboardMetrics.totalWonValue)}
              >
                {formatInrCompact(dashboardMetrics.totalWonValue)}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-teal-700">
                {formatInr(dashboardMetrics.totalWonValue, 0)}
              </div>
            </div>

            <div className="rounded-lg border border-slate-900 bg-slate-900 p-4 text-white">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-300">
                Win Rate
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-300">
                {dashboardMetrics.winRateLabel}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-300">
                Won ÷ (Won + Dropped) · {dashboardMetrics.closedQuotes} closed
              </div>
            </div>
          </div>

          <QuoteCharts metrics={dashboardMetrics} />

          {/* Summary Table by Firm */}
          {dashboardMetrics.valueByFirm.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Summary by Client / Firm
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <SortableTh label="Firm Name" sortKey="label" sort={firmSort} onSort={handleFirmSort} className="px-5" />
                      <SortableTh label="Quotes" sortKey="count" sort={firmSort} onSort={handleFirmSort} align="right" className="px-5" />
                      <SortableTh label="Total Quoted (INR)" sortKey="totalValue" sort={firmSort} onSort={handleFirmSort} align="right" className="px-5" />
                      <SortableTh label="Total Won (INR)" sortKey="wonValue" sort={firmSort} onSort={handleFirmSort} align="right" className="px-5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sortedValueByFirm.map((f) => (
                      <tr key={f.label} className="hover:bg-slate-50">
                        <td className="px-5 py-2.5 font-medium text-slate-900">{f.label}</td>
                        <td className="px-5 py-2.5 text-right font-mono tabular-nums">{f.count}</td>
                        <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-900">
                          {formatInr(f.totalValue)}
                        </td>
                        <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums text-teal-800">
                          {formatInr(f.wonValue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {quotes.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
              <p className="text-sm font-semibold text-slate-800">No quotes tracked yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Create your first quote manually or import an existing Excel/CSV tracker.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setCreatingNew(true)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Quote
                </button>
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Excel / CSV
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* REGISTER TAB */}
      {tab === 'register' && (
        <div className="space-y-3">
          {/* Register Toolbar (Column controls + Bulk Actions) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {selectedIds.size > 0 ? (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-teal-900">
                  <CheckSquare className="h-3.5 w-3.5" />
                  {selectedIds.size} selected
                </span>
                <select
                  value={bulkStatusTarget}
                  onChange={(e) => setBulkStatusTarget(e.target.value as QuoteStatus)}
                  className="rounded border border-teal-300 bg-white px-2 py-1 text-[11px]"
                >
                  {QUOTE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    await bulkUpdateQuoteStatus(Array.from(selectedIds), bulkStatusTarget);
                    setSelectedIds(new Set());
                  }}
                  className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
                >
                  Update Status
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBulkArchive(true)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Archive className="h-3 w-3" />
                  Archive
                </button>
                {showArchived && (
                  <button
                    type="button"
                    onClick={() => setConfirmBulkArchive(false)}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <ArchiveRestore className="h-3 w-3" />
                    Restore
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(true)}
                  className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-[11px] text-slate-500 hover:underline"
                >
                  Clear
                </button>
              </div>
            ) : (
              <div className="text-xs text-slate-500">
                Click any row to open full quote details, revisions, and linked rate analyses.
              </div>
            )}

            {/* Column Show/Hide/Reorder Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setColMenuOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Columns3 className="h-3.5 w-3.5" />
                Columns ({visibleColumns.length}/{allColumns.length})
              </button>
              {colMenuOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setColMenuOpen(false)} />
                  <div className="absolute right-0 z-30 mt-1.5 max-h-96 w-72 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-lg text-xs">
                    <div className="mb-1.5 flex items-center justify-between border-b border-slate-100 pb-1.5">
                      <span className="font-semibold text-slate-800">Show / Reorder Columns</span>
                      <button
                        type="button"
                        onClick={() => setPrefs((p) => ({ ...p, hiddenColumnIds: [], columnOrder: [] }))}
                        className="text-[11px] text-teal-700 hover:underline"
                      >
                        Reset
                      </button>
                    </div>
                    <div className="space-y-1">
                      {allColumns.map((col, idx) => {
                        const visible = !prefs.hiddenColumnIds.includes(col.id);
                        return (
                          <div
                            key={col.id}
                            className="flex items-center justify-between gap-2 rounded px-1.5 py-1 hover:bg-slate-50"
                          >
                            <label className="flex flex-1 cursor-pointer items-center gap-2 truncate">
                              <input
                                type="checkbox"
                                checked={visible}
                                onChange={() => toggleColumnVisibility(col.id)}
                                className="accent-teal-700"
                              />
                              <span className="truncate">{col.label}</span>
                            </label>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveColumn(col.id, -1)}
                                className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 disabled:opacity-30"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === allColumns.length - 1}
                                onClick={() => moveColumn(col.id, 1)}
                                className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 disabled:opacity-30"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Data Table */}
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="w-10 px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={
                          pageQuotes.length > 0 && pageQuotes.every((q) => selectedIds.has(q.id))
                        }
                        onChange={toggleSelectAllOnPage}
                        className="accent-teal-700"
                      />
                    </th>
                    {visibleColumns.map((col) => (
                      <SortableTh
                        key={col.id}
                        label={col.label}
                        sortKey={col.sortKey || col.id}
                        sort={sort}
                        onSort={toggleSort}
                        align={col.align}
                        className="whitespace-nowrap"
                      />
                    ))}
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pageQuotes.length === 0 ? (
                    <tr>
                      <td
                        colSpan={visibleColumns.length + 2}
                        className="px-6 py-14 text-center text-xs text-slate-500"
                      >
                        <p className="text-sm font-semibold text-slate-700">
                          {quotes.length === 0
                            ? 'No quotes in your register yet'
                            : 'No quotes match the active filters'}
                        </p>
                        <p className="mt-1">
                          {quotes.length === 0
                            ? 'Click "+ New Quote" or import an Excel/CSV file to get started.'
                            : 'Try clearing search terms or resetting filters.'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    pageQuotes.map((q) => (
                      <tr
                        key={q.id}
                        onClick={() => {
                          setActiveQuoteId(q.id);
                          window.location.hash = `#/quotes/${q.id}`;
                        }}
                        className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                          q.archived ? 'bg-slate-50/70 opacity-75' : ''
                        } ${selectedIds.has(q.id) ? 'bg-teal-50/40' : ''}`}
                      >
                        <td
                          className="px-3 py-2.5 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={selectedIds.has(q.id)}
                            onChange={() => toggleRowSelect(q.id)}
                            className="accent-teal-700"
                          />
                        </td>
                        {visibleColumns.map((col) => (
                          <td
                            key={col.id}
                            className={`px-3 py-2.5 ${
                              col.align === 'right'
                                ? 'text-right'
                                : col.align === 'center'
                                  ? 'text-center'
                                  : 'text-left'
                            }`}
                          >
                            {renderCell(q, col)}
                          </td>
                        ))}
                        <td
                          className="px-3 py-2.5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setActiveQuoteId(q.id);
                              window.location.hash = `#/quotes/${q.id}`;
                            }}
                            className="rounded px-2 py-1 text-[11px] font-medium text-teal-700 hover:bg-teal-50"
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            {filteredQuotes.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <span>
                    Showing {(safePage - 1) * prefs.pageSize + 1}–
                    {Math.min(safePage * prefs.pageSize, filteredQuotes.length)} of{' '}
                    {filteredQuotes.length}
                  </span>
                  <select
                    value={prefs.pageSize}
                    onChange={(e) => {
                      setPrefs((p) => ({ ...p, pageSize: Number(e.target.value) }));
                      setPage(1);
                    }}
                    className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px]"
                  >
                    <option value={25}>25 / page</option>
                    <option value={50}>50 / page</option>
                    <option value={100}>100 / page</option>
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span className="px-2 font-mono text-[11px]">
                    Page {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modals & Confirmations */}
      <QuoteImportModal open={importOpen} onClose={() => setImportOpen(false)} />
      <CustomColumnManager
        open={customColsOpen}
        onClose={() => setCustomColsOpen(false)}
        scope="quote"
      />

      <ConfirmDialog
        open={confirmBulkArchive !== null}
        onCancel={() => setConfirmBulkArchive(null)}
        onConfirm={async () => {
          if (confirmBulkArchive !== null) {
            await bulkArchiveQuotes(Array.from(selectedIds), confirmBulkArchive);
            setSelectedIds(new Set());
          }
          setConfirmBulkArchive(null);
        }}
        title={confirmBulkArchive ? 'Archive Selected Quotes?' : 'Restore Selected Quotes?'}
        message={
          confirmBulkArchive
            ? `Archive ${selectedIds.size} selected quote(s)? They will be hidden from active views and dashboard totals, and can be restored anytime.`
            : `Restore ${selectedIds.size} selected quote(s) back to the active register?`
        }
        confirmLabel={confirmBulkArchive ? 'Archive Selected' : 'Restore Selected'}
        destructive={false}
      />

      <ConfirmDialog
        open={confirmBulkDelete}
        onCancel={() => setConfirmBulkDelete(false)}
        onConfirm={async () => {
          await deleteQuotesBulk(Array.from(selectedIds));
          setSelectedIds(new Set());
          setConfirmBulkDelete(false);
        }}
        title={`Delete ${selectedIds.size} Selected Quote(s)?`}
        message="This permanently removes the selected quote records. Consider archiving instead if you need historical tender records."
        confirmLabel="Delete Permanently"
      />
    </div>
  );
};
