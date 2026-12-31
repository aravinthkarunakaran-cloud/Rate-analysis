import React, { useMemo, useState } from 'react';
import { CheckCircle2, Columns3, Download, Pencil, Plus, Search, Trash2, Upload, XCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { CommercialProject, CommercialProjectStatus, GstCostBasis } from '../../types';
import {
  computeProjectCommercials,
  generateSequentialCode,
  PROJECT_STATUSES,
  safeNum,
} from '../../utils/commercialCalculations';
import { formatCurrency, generateUid, nowIso, todayIsoDate } from '../../utils/formatters';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { CustomColumnManager } from '../ui/CustomColumnManager';
import { CommercialImportModal } from '../ui/CommercialImportModal';
import { ProjectDetailView } from '../ui/ProjectDetailView';
import { compareSortValues, SortableTh, type SortState, toggleSort } from '../ui/SortableTh';
import { exportProjectsToExcel } from '../../services/commercialExportService';
import { missingCellClass, projectCompleteness, readIncompleteOnlyFlag, initialMissingValues } from '../../utils/completeness';
import { CompletenessBadge, IncompleteOnlyChip } from '../ui/CompletenessBadge';
import { MissingDataModal } from '../ui/MissingDataModal';
import { RegisterCountLabel } from '../ui/RegisterCountLabel';

type ProjectSortKey = string;

const defaultTargetBudget = (awarded: number): number =>
  Math.round(Math.max(0, safeNum(awarded)) * 0.7 * 100) / 100;

export const ProjectRegisterView: React.FC = () => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    paymentRequests,
    customColumns,
    settings,
    activeProjectId,
    setActiveProjectId,
    saveCommercialProject,
    deleteCommercialProject,
  } = useApp();

  const projectCols = useMemo(
    () => customColumns.filter((c) => c.scope === 'project'),
    [customColumns]
  );

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<CommercialProjectStatus | 'All'>('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [colManagerOpen, setColManagerOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<CommercialProject | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CommercialProject | null>(null);
  const [sort, setSort] = useState<SortState<ProjectSortKey> | null>(null);
  const [incompleteOnly, setIncompleteOnly] = useState(() => readIncompleteOnlyFlag('comm_projects'));
  const completenessById = useMemo(() => new Map(commercialProjects.map((p) => [p.id, projectCompleteness(p)])), [commercialProjects]);

  const [fixRecord, setFixRecord] = useState<CommercialProject | null>(null);
  const [fixFocusKey, setFixFocusKey] = useState<string | undefined>(undefined);
  const openFix = (record: CommercialProject, focusKey?: string) => { setFixRecord(record); setFixFocusKey(focusKey); };
  const saveFix = async (values: Record<string, string>) => {
    if (!fixRecord) return [];
    const nextAwarded = values.awardedValue !== undefined ? Number(values.awardedValue) : fixRecord.awardedValue;
    const nextTarget =
      values.targetBudget !== undefined
        ? Number(values.targetBudget)
        : fixRecord.targetBudget > 0
          ? fixRecord.targetBudget
          : defaultTargetBudget(nextAwarded);
    const merged = {
      ...fixRecord,
      ...values,
      awardedValue: nextAwarded,
      targetBudget: nextTarget,
      updatedAt: new Date().toISOString(),
    };
    await saveCommercialProject(merged);
    setFixRecord(merged);
    return projectCompleteness(merged).missing;
  };
  const incompleteCount = useMemo(() => Array.from(completenessById.values()).filter((c) => c.isIncomplete).length, [completenessById]);

  const handleSort = (key: ProjectSortKey) => {
    const descDefault = ['revisedAwarded', 'poInclGst', 'estCost', 'estProfit', 'marginPct'].includes(key);
    setSort((prev) => toggleSort(prev, key, descDefault ? 'desc' : 'asc'));
  };

  // Form state
  const [projectCode, setProjectCode] = useState('');
  const [projectName, setProjectName] = useState('');
  const [clientName, setClientName] = useState('');
  const [location, setLocation] = useState('');
  const [projectManager, setProjectManager] = useState('');
  const [awardedValue, setAwardedValue] = useState(0);
  const [approvedVariationValue, setApprovedVariationValue] = useState(0);
  const [targetBudget, setTargetBudget] = useState(0);
  const [targetBudgetTouched, setTargetBudgetTouched] = useState(false);
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [expectedCompletionDate, setExpectedCompletionDate] = useState('');
  const [status, setStatus] = useState<CommercialProjectStatus>('Active');
  const [costBasisOverride, setCostBasisOverride] = useState<'' | GstCostBasis>('');
  const [remarks, setRemarks] = useState('');
  const [customFields, setCustomFields] = useState<Record<string, string | number | boolean>>({});
  const [formError, setFormError] = useState('');

  const activeProject = useMemo(
    () => commercialProjects.find((p) => p.id === activeProjectId) || null,
    [commercialProjects, activeProjectId]
  );

  const statusCounts = useMemo(() => {
    const counts = { All: commercialProjects.length, Active: 0, 'On Hold': 0, Completed: 0, Closed: 0 };
    for (const p of commercialProjects) {
      if (p.status in counts) counts[p.status] += 1;
    }
    return counts;
  }, [commercialProjects]);

  const handleToggleActiveClosed = async (p: CommercialProject) => {
    const nextStatus: CommercialProjectStatus = p.status === 'Closed' ? 'Active' : 'Closed';
    try {
      await saveCommercialProject({ ...p, status: nextStatus, updatedAt: nowIso() });
    } catch {
      // Cloud sync error toast already shown by AppContext
    }
  };

  const getStatusBadgeClass = (st: CommercialProjectStatus): string => {
    switch (st) {
      case 'Active':
        return 'bg-emerald-50 text-emerald-800 border border-emerald-200';
      case 'On Hold':
        return 'bg-amber-50 text-amber-800 border border-amber-200';
      case 'Completed':
        return 'bg-sky-50 text-sky-800 border border-sky-200';
      case 'Closed':
        return 'bg-slate-200 text-slate-700 border border-slate-300';
      default:
        return 'bg-slate-100 text-slate-700 border border-slate-200';
    }
  };

  const summaries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = commercialProjects
      .filter((p) => {
        if (statusFilter !== 'All' && p.status !== statusFilter) return false;
        if (incompleteOnly && !completenessById.get(p.id)?.isIncomplete) return false;
        if (q) {
          const hit =
            p.projectCode.toLowerCase().includes(q) ||
            p.projectName.toLowerCase().includes(q) ||
            p.clientName.toLowerCase().includes(q) ||
            p.location.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .map((p) =>
        computeProjectCommercials(p, purchaseOrders, payments, otherCosts, paymentRequests, {
          defaultCostBasis: settings.defaultCommercialCostBasis || 'excl_gst',
          outstandingBasis: settings.defaultPaymentRequestBasis || 'incl_gst',
        })
      );

    if (!sort) return list;
    return [...list].sort((a, b) => {
      if (sort.key.startsWith('cc:')) {
        const colId = sort.key.slice(3);
        const col = projectCols.find((c) => c.id === colId);
        const av = a.project.customFields?.[colId];
        const bv = b.project.customFields?.[colId];
        if (col && (col.dataType === 'number' || col.dataType === 'currency' || col.dataType === 'percentage')) {
          return compareSortValues(
            av === undefined || av === '' ? null : Number(av),
            bv === undefined || bv === '' ? null : Number(bv),
            sort.dir
          );
        }
        return compareSortValues(av, bv, sort.dir);
      }
      switch (sort.key) {
        case 'code':
          return compareSortValues(a.project.projectCode, b.project.projectCode, sort.dir);
        case 'name':
          return compareSortValues(a.project.projectName, b.project.projectName, sort.dir);
        case 'client':
          return compareSortValues(a.project.clientName, b.project.clientName, sort.dir);
        case 'status':
          return compareSortValues(a.project.status, b.project.status, sort.dir);
        case 'revisedAwarded':
          return compareSortValues(a.revisedAwardedValue, b.revisedAwardedValue, sort.dir);
        case 'poInclGst':
          return compareSortValues(a.totalPoValueInclGst, b.totalPoValueInclGst, sort.dir);
        case 'estCost':
          return compareSortValues(a.estimatedProjectCost, b.estimatedProjectCost, sort.dir);
        case 'estProfit':
          return compareSortValues(a.estimatedProjectProfit, b.estimatedProjectProfit, sort.dir);
        case 'marginPct':
          return compareSortValues(a.estimatedMarginPercent, b.estimatedMarginPercent, sort.dir);
        default:
          return 0;
      }
    });
  }, [commercialProjects, purchaseOrders, payments, otherCosts, paymentRequests, search, statusFilter, settings, sort, projectCols, incompleteOnly, completenessById]);

  if (activeProject) {
    return (
      <ProjectDetailView
        project={activeProject}
        onBack={() => setActiveProjectId(null)}
      />
    );
  }

  const openCreate = () => {
    setEditing(null);
    setProjectCode(generateSequentialCode(commercialProjects.map((p) => p.projectCode), 'PRJ'));
    setProjectName('');
    setClientName('');
    setLocation('');
    setProjectManager(settings.defaultPreparedBy || '');
    setAwardedValue(0);
    setApprovedVariationValue(0);
    setTargetBudget(0);
    setTargetBudgetTouched(false);
    setStartDate(todayIsoDate());
    setExpectedCompletionDate('');
    setStatus('Active');
    setCostBasisOverride('');
    setRemarks('');
    setCustomFields({});
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (p: CommercialProject) => {
    setEditing(p);
    setProjectCode(p.projectCode);
    setProjectName(p.projectName);
    setClientName(p.clientName);
    setLocation(p.location);
    setProjectManager(p.projectManager);
    setAwardedValue(p.awardedValue);
    setApprovedVariationValue(p.approvedVariationValue);
    if (p.targetBudget > 0) {
      setTargetBudget(p.targetBudget);
      setTargetBudgetTouched(true);
    } else {
      setTargetBudget(defaultTargetBudget(p.awardedValue));
      setTargetBudgetTouched(false);
    }
    setStartDate(p.startDate);
    setExpectedCompletionDate(p.expectedCompletionDate);
    setStatus(p.status);
    setCostBasisOverride(p.costBasisOverride || '');
    setRemarks(p.remarks);
    setCustomFields({ ...(p.customFields || {}) });
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!projectName.trim()) {
      setFormError('Project Name is required.');
      return;
    }
    const ts = nowIso();
    const cleanAwarded = Math.max(0, safeNum(awardedValue));
    const resolvedTargetBudget = targetBudgetTouched
      ? Math.max(0, safeNum(targetBudget))
      : defaultTargetBudget(cleanAwarded);
    const record: CommercialProject = {
      id: editing?.id || generateUid('prj'),
      projectCode: projectCode.trim() || generateSequentialCode(commercialProjects.map((p) => p.projectCode), 'PRJ'),
      projectName: projectName.trim(),
      clientName: clientName.trim(),
      location: location.trim(),
      projectManager: projectManager.trim(),
      awardedValue: cleanAwarded,
      approvedVariationValue: safeNum(approvedVariationValue),
      targetBudget: resolvedTargetBudget,
      startDate,
      expectedCompletionDate,
      status,
      costBasisOverride: costBasisOverride || undefined,
      remarks: remarks.trim(),
      customFields,
      createdAt: editing?.createdAt || ts,
      updatedAt: ts,
    };
    try {
      await saveCommercialProject(record);
      setModalOpen(false);
    } catch {
      // Cloud sync error toast already shown by AppContext
    }
  };

  const revisedPreview = Math.max(0, safeNum(awardedValue)) + safeNum(approvedVariationValue);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Project Register</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Click any project row to open its full 7-tab commercial workspace.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setColManagerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Columns3 className="h-3.5 w-3.5" /> Custom Fields
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" /> Import
          </button>
          <button
            type="button"
            onClick={() => exportProjectsToExcel(summaries, customColumns, 'xlsx')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" /> Export Excel
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
          >
            <Plus className="h-3.5 w-3.5" /> New Project
          </button>
        </div>
      </div>

      {/* Status Count Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {(['All', ...PROJECT_STATUSES] as Array<CommercialProjectStatus | 'All'>).map((st) => {
          const isSelected = statusFilter === st;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-md border px-3 py-2 text-left transition-colors ${
                isSelected
                  ? 'border-teal-700 bg-teal-50 text-teal-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <div className="text-[10.5px] font-medium opacity-75">{st === 'All' ? 'Total Projects' : st}</div>
              <div className="mt-0.5 text-base font-bold tabular-nums">{statusCounts[st]}</div>
            </button>
          );
        })}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by code, project name, client, location…"
            className="w-full rounded border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-teal-700 focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as CommercialProjectStatus | 'All')}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="All">All Statuses</option>
          {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <IncompleteOnlyChip active={incompleteOnly} count={incompleteCount} onToggle={() => setIncompleteOnly((v) => !v)} />
      </div>

      <RegisterCountLabel
        shown={summaries.length}
        total={commercialProjects.length}
        activeFilters={[
          ...(statusFilter !== 'All' ? [`status: ${statusFilter}`] : []),
          ...(incompleteOnly ? ['incomplete only'] : []),
          ...(search.trim() ? [`search: "${search.trim()}"`] : []),
        ]}
        note={statusCounts.Closed > 0 ? `total includes ${statusCounts.Closed} closed` : undefined}
      />

      {/* Register Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[960px] text-left text-xs">
          <thead className="bg-slate-50 text-[11px] text-slate-600">
            <tr>
              <SortableTh label="Code" sortKey="code" sort={sort} onSort={handleSort} />
              <SortableTh label="Project Name" sortKey="name" sort={sort} onSort={handleSort} />
              <SortableTh label="Client" sortKey="client" sort={sort} onSort={handleSort} />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={handleSort} />
              <SortableTh label="Revised Awarded" sortKey="revisedAwarded" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="POs (Incl. GST)" sortKey="poInclGst" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Est. Cost" sortKey="estCost" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Est. Profit" sortKey="estProfit" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Margin %" sortKey="marginPct" sort={sort} onSort={handleSort} align="right" />
              {projectCols.map((c) => (
                <SortableTh
                  key={c.id}
                  label={c.name}
                  sortKey={`cc:${c.id}`}
                  sort={sort}
                  onSort={handleSort}
                  align={
                    c.dataType === 'number' || c.dataType === 'currency' || c.dataType === 'percentage'
                      ? 'right'
                      : c.dataType === 'checkbox'
                        ? 'center'
                        : 'left'
                  }
                />
              ))}
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {summaries.length === 0 ? (
              <tr>
                <td colSpan={10 + projectCols.length} className="px-4 py-10 text-center text-slate-400">
                  No commercial projects yet. Click "+ New Project" or import from Excel/CSV.
                </td>
              </tr>
            ) : (
              summaries.map((s) => (
                <tr
                  key={s.project.id}
                  onClick={() => setActiveProjectId(s.project.id)}
                  className="cursor-pointer hover:bg-slate-50"
                >
                  <td className="px-3 py-2.5 font-semibold text-teal-700">{s.project.projectCode}<CompletenessBadge result={completenessById.get(s.project.id)} onClick={() => openFix(s.project)} /></td>
                  <td className="px-3 py-2.5 font-medium text-slate-900">
                    {s.project.projectName}
                    {s.project.location && (
                      <div className="text-[10px] text-slate-400">{s.project.location}</div>
                    )}
                  </td>
                  <td className={`px-3 py-2.5 ${s.project.clientName ? 'text-slate-700' : 'text-slate-400'}`}>
                    {s.project.clientName || '—'}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-[10px] font-semibold ${getStatusBadgeClass(s.project.status)}`}>
                      {s.project.status}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                    {formatCurrency(s.revisedAwardedValue, settings)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                    {formatCurrency(s.totalPoValueInclGst, settings)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                    {formatCurrency(s.estimatedProjectCost, settings)}
                  </td>
                  <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${s.estimatedProjectProfit < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                    {formatCurrency(s.estimatedProjectProfit, settings)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                    {s.estimatedMarginPercent !== null ? `${s.estimatedMarginPercent.toFixed(1)}%` : 'N/A'}
                  </td>
                  {projectCols.map((c) => {
                    const v = s.project.customFields?.[c.id];
                    return (
                      <td key={c.id} className="px-3 py-2.5 text-slate-600">
                        {typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v ?? '—')}
                      </td>
                    );
                  })}
                  <td className="whitespace-nowrap px-3 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => void handleToggleActiveClosed(s.project)}
                      className={`mr-1 inline-flex items-center gap-1 rounded border px-2 py-1 text-[10.5px] font-medium transition-colors ${
                        s.project.status === 'Closed'
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                      title={s.project.status === 'Closed' ? 'Reopen as Active' : 'Mark project Closed'}
                    >
                      {s.project.status === 'Closed' ? (
                        <>
                          <CheckCircle2 className="h-3 w-3" /> Active
                        </>
                      ) : (
                        <>
                          <XCircle className="h-3 w-3" /> Close
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(s.project)}
                      className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                      title="Edit project"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(s.project)}
                      className="ml-1 rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"
                      title="Delete project"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Project — ${editing.projectCode}` : 'New Commercial Project'}
        maxWidth="max-w-3xl"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700">
              Cancel
            </button>
            <button type="button" onClick={handleSave} className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800">
              Save Project
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          {formError && <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">{formError}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Project Code</label>
              <input value={projectCode} onChange={(e) => setProjectCode(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Project Name *</label>
              <input value={projectName} onChange={(e) => setProjectName(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Client Name (Optional)</label>
              <input value={clientName} onChange={(e) => setClientName(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Location (Optional)</label>
              <input value={location} onChange={(e) => setLocation(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Project Manager</label>
              <input value={projectManager} onChange={(e) => setProjectManager(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Awarded Value ({settings.currencySymbol})</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={awardedValue}
                onChange={(e) => {
                  const next = safeNum(e.target.value);
                  setAwardedValue(next);
                  if (!targetBudgetTouched) {
                    setTargetBudget(defaultTargetBudget(next));
                  }
                }}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Approved Variation Value</label>
              <input type="number" step="0.01" value={approvedVariationValue} onChange={(e) => setApprovedVariationValue(safeNum(e.target.value))} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Revised Awarded (Auto)</label>
              <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold tabular-nums text-slate-900">
                {formatCurrency(revisedPreview, settings)}
              </div>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between gap-1">
                <label className="block text-[11px] font-medium text-slate-700">Target Budget</label>
                {targetBudgetTouched && awardedValue > 0 && Math.abs(targetBudget - defaultTargetBudget(awardedValue)) > 0.01 && (
                  <button
                    type="button"
                    onClick={() => {
                      setTargetBudget(defaultTargetBudget(awardedValue));
                      setTargetBudgetTouched(false);
                    }}
                    className="text-[10px] font-medium text-teal-700 hover:underline"
                  >
                    Reset to 70%
                  </button>
                )}
              </div>
              <input
                type="number"
                min={0}
                step="0.01"
                value={targetBudget}
                onChange={(e) => {
                  setTargetBudget(safeNum(e.target.value));
                  setTargetBudgetTouched(true);
                }}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
              />
              <p className="mt-0.5 text-[10px] text-slate-500">
                {awardedValue > 0
                  ? `Default: 30% below awarded (${formatCurrency(defaultTargetBudget(awardedValue), settings)})`
                  : 'Defaults to 30% below awarded value'}
              </p>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Start Date</label>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Expected Completion</label>
              <input type="date" value={expectedCompletionDate} onChange={(e) => setExpectedCompletionDate(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Project Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as CommercialProjectStatus)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                {PROJECT_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">GST Recoverability Basis (Optional Override)</label>
              <select value={costBasisOverride} onChange={(e) => setCostBasisOverride(e.target.value as '' | GstCostBasis)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                <option value="">Use Workspace Default ({settings.defaultCommercialCostBasis === 'incl_gst' ? 'Incl. GST' : 'Excl. GST / Recoverable'})</option>
                <option value="excl_gst">Before GST (Recoverable GST)</option>
                <option value="incl_gst">Including GST (Non-Recoverable)</option>
              </select>
            </div>
          </div>

          {projectCols.length > 0 && (
            <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-3">
              {projectCols.map((c) => {
                const v = customFields[c.id];
                if (c.dataType === 'checkbox') {
                  return (
                    <label key={c.id} className="inline-flex items-center gap-2 pt-4 text-xs">
                      <input type="checkbox" checked={Boolean(v)} onChange={(e) => setCustomFields((p) => ({ ...p, [c.id]: e.target.checked }))} />
                      {c.name}
                    </label>
                  );
                }
                if (c.dataType === 'dropdown') {
                  return (
                    <div key={c.id}>
                      <label className="mb-1 block text-[11px] font-medium text-slate-700">{c.name}</label>
                      <select value={String(v ?? '')} onChange={(e) => setCustomFields((p) => ({ ...p, [c.id]: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs">
                        <option value="">—</option>
                        {(c.dropdownOptions || []).map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                    </div>
                  );
                }
                return (
                  <div key={c.id}>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">{c.name}</label>
                    <input
                      type={c.dataType === 'date' ? 'date' : ['number', 'currency', 'percentage'].includes(c.dataType) ? 'number' : 'text'}
                      value={String(v ?? '')}
                      onChange={(e) => setCustomFields((p) => ({ ...p, [c.id]: e.target.value }))}
                      className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                    />
                  </div>
                );
              })}
            </div>
          )}

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Remarks</label>
            <textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
          </div>
        </div>
      </Modal>

      <CustomColumnManager open={colManagerOpen} onClose={() => setColManagerOpen(false)} scope="project" />
      <CommercialImportModal open={importOpen} onClose={() => setImportOpen(false)} entity="projects" />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteCommercialProject(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        title="Delete Commercial Project?"
        message={`Delete "${deleteTarget?.projectName}"? Linked POs, payments, and requests will remain preserved.`}
        confirmLabel="Delete Project"
      />
      {fixRecord && (
        <MissingDataModal
          open
          title="Fill missing project details"
          recordLabel={`${fixRecord.projectCode} — ${fixRecord.projectName}`}
          missing={completenessById.get(fixRecord.id)?.missing || []}
          initialValues={initialMissingValues(fixRecord as unknown as Record<string, unknown>, completenessById.get(fixRecord.id)?.missing || [])}
          focusKey={fixFocusKey}
        projects={commercialProjects}
          onClose={() => setFixRecord(null)}
          onSave={saveFix}
        />
      )}
    </div>
  );
};
