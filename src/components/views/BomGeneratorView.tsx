import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipboardPlus,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Layers,
  Plus,
  Ruler,
  Search,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { BomLineItem, BomProject } from '../../types';
import { calculateAnalysis } from '../../utils/calculations';
import {
  explodeBomProject,
  exportBomToExcel,
  exportBomToPdf,
} from '../../services/bomExportService';
import {
  formatCurrency,
  formatNumber,
  generateUid,
  nowIso,
  STANDARD_UNITS,
  todayIsoDate,
} from '../../utils/formatters';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';

const STORAGE_KEY = 'fitoutrate_bom_projects_v1';

type BomTab = 'boq' | 'materials' | 'labour';

function createDefaultProject(preparedBy: string, name = 'Interior Fit-Out BOM'): BomProject {
  return {
    id: generateUid('bom'),
    name,
    clientName: '',
    projectLocation: '',
    preparedBy,
    date: todayIsoDate(),
    items: [],
    updatedAt: nowIso(),
  };
}

function loadSavedProjects(preparedBy: string): BomProject[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [createDefaultProject(preparedBy)];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter(
        (p): p is BomProject =>
          p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.items)
      );
    }
  } catch {
    // Fallback cleanly if localStorage is corrupted or unavailable
  }
  return [createDefaultProject(preparedBy)];
}

export const BomGeneratorView: React.FC = () => {
  const {
    analyses,
    customColumns,
    settings,
    setRoute,
    pushToast,
    pendingBomItems,
    consumePendingBomItems,
  } = useApp();

  const [projects, setProjects] = useState<BomProject[]>(() =>
    loadSavedProjects(settings.defaultPreparedBy || '')
  );
  const [activeProjectId, setActiveProjectId] = useState<string>(
    () => projects[0]?.id || ''
  );
  const [activeTab, setActiveTab] = useState<BomTab>('boq');

  // Picker modal state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [selectedRaIds, setSelectedRaIds] = useState<Record<string, boolean>>({});
  const [defaultImportQty, setDefaultImportQty] = useState<number>(100);
  const [defaultImportWastage, setDefaultImportWastage] = useState<number>(0);

  // Manual item modal state
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDesc, setManualDesc] = useState('');
  const [manualSpec, setManualSpec] = useState('');
  const [manualUnit, setManualUnit] = useState('Sft');
  const [manualQty, setManualQty] = useState<number>(1);
  const [manualWastage, setManualWastage] = useState<number>(0);
  const [manualMatRate, setManualMatRate] = useState<number>(0);
  const [manualLabRate, setManualLabRate] = useState<number>(0);

  // Search filters inside consolidated tabs
  const [resourceQuery, setResourceQuery] = useState('');

  // Confirm dialogs
  const [deleteProjectOpen, setDeleteProjectOpen] = useState(false);
  const [deleteLineId, setDeleteLineId] = useState<string | null>(null);

  // New project dialog
  const [newProjOpen, setNewProjOpen] = useState(false);
  const [newProjName, setNewProjName] = useState('');

  // Persist projects to localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
    } catch {
      // Ignore quota errors
    }
  }, [projects]);

  // Ensure activeProjectId always points to an existing project
  const activeProject = useMemo(() => {
    return projects.find((p) => p.id === activeProjectId) || projects[0];
  }, [projects, activeProjectId]);

  useEffect(() => {
    if (activeProject && activeProject.id !== activeProjectId) {
      setActiveProjectId(activeProject.id);
    }
  }, [activeProject, activeProjectId]);

  // Consume queued items transferred from Carpentry Calculator
  useEffect(() => {
    if (pendingBomItems.length === 0) return;
    const incoming = consumePendingBomItems();
    if (incoming.length === 0) return;

    setProjects((prev) => {
      const targetId = prev.some((p) => p.id === activeProjectId)
        ? activeProjectId
        : prev[0]?.id;
      if (!targetId) {
        const created = createDefaultProject(settings.defaultPreparedBy || '');
        created.items = incoming;
        setActiveProjectId(created.id);
        return [created];
      }
      return prev.map((p) =>
        p.id === targetId
          ? { ...p, items: [...p.items, ...incoming], updatedAt: nowIso() }
          : p
      );
    });
    setActiveTab('boq');
    pushToast(`Added ${incoming.length} item(s) to BOM Generator.`);
  }, [
    pendingBomItems,
    consumePendingBomItems,
    activeProjectId,
    settings.defaultPreparedBy,
    pushToast,
  ]);

  const updateActiveProject = (updater: (proj: BomProject) => BomProject) => {
    if (!activeProject) return;
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id ? { ...updater(p), updatedAt: nowIso() } : p
      )
    );
  };

  const explosion = useMemo(() => {
    if (!activeProject) {
      return explodeBomProject(
        createDefaultProject(''),
        analyses,
        customColumns
      );
    }
    return explodeBomProject(activeProject, analyses, customColumns);
  }, [activeProject, analyses, customColumns]);

  const analysisMetaMap = useMemo(() => {
    const map = new Map<
      string,
      { unitFinalRate: number; unitMat: number; unitLab: number; unit: string }
    >();
    for (const ra of analyses) {
      const calc = calculateAnalysis(ra, customColumns);
      const q = calc.analysisQuantity > 0 ? calc.analysisQuantity : 1;
      map.set(ra.id, {
        unitFinalRate: calc.finalUnitRate,
        unitMat: calc.materialSubtotal / q,
        unitLab: calc.labourSubtotal / q,
        unit: ra.unit,
      });
    }
    return map;
  }, [analyses, customColumns]);

  const filteredAnalyses = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return analyses;
    return analyses.filter(
      (a) =>
        a.analysisCode.toLowerCase().includes(q) ||
        a.itemDescription.toLowerCase().includes(q) ||
        a.specification.toLowerCase().includes(q) ||
        a.unit.toLowerCase().includes(q)
    );
  }, [analyses, pickerQuery]);

  const selectedCount = Object.values(selectedRaIds).filter(Boolean).length;

  const handleImportSelectedAnalyses = () => {
    const chosen = analyses.filter((a) => selectedRaIds[a.id]);
    if (chosen.length === 0) return;

    const newLines: BomLineItem[] = chosen.map((ra) => ({
      id: generateUid('bl'),
      sourceType: 'rate_analysis',
      analysisId: ra.id,
      analysisCode: ra.analysisCode,
      description: ra.itemDescription || ra.analysisCode,
      specification: ra.specification,
      unit: ra.unit || 'Sft',
      boqQuantity: Math.max(0, defaultImportQty || 1),
      wastagePercent: Math.max(0, defaultImportWastage || 0),
    }));

    updateActiveProject((p) => ({ ...p, items: [...p.items, ...newLines] }));
    setSelectedRaIds({});
    setPickerQuery('');
    setPickerOpen(false);
    setActiveTab('boq');
    pushToast(`Imported ${newLines.length} rate analysis item(s) into BOM.`);
  };

  const handleAddManualItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualDesc.trim()) return;
    const item: BomLineItem = {
      id: generateUid('bl'),
      sourceType: 'manual',
      description: manualDesc.trim(),
      specification: manualSpec.trim(),
      unit: manualUnit.trim() || 'Sft',
      boqQuantity: Math.max(0, manualQty || 0),
      wastagePercent: Math.max(0, manualWastage || 0),
      manualMaterialRate: Math.max(0, manualMatRate || 0),
      manualLabourRate: Math.max(0, manualLabRate || 0),
      manualUnitRate: Math.max(0, (manualMatRate || 0) + (manualLabRate || 0)),
    };
    updateActiveProject((p) => ({ ...p, items: [...p.items, item] }));
    setManualDesc('');
    setManualSpec('');
    setManualQty(1);
    setManualWastage(0);
    setManualMatRate(0);
    setManualLabRate(0);
    setManualOpen(false);
    pushToast('Added manual line item to BOM.');
  };

  const handleUpdateLine = (id: string, patch: Partial<BomLineItem>) => {
    updateActiveProject((p) => ({
      ...p,
      items: p.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const handleDuplicateLine = (id: string) => {
    const src = activeProject?.items.find((i) => i.id === id);
    if (!src) return;
    const copy: BomLineItem = { ...src, id: generateUid('bl') };
    updateActiveProject((p) => {
      const idx = p.items.findIndex((i) => i.id === id);
      const next = [...p.items];
      next.splice(idx + 1, 0, copy);
      return { ...p, items: next };
    });
    pushToast('Duplicated BOM line item.');
  };

  const handleDeleteLine = () => {
    if (!deleteLineId) return;
    updateActiveProject((p) => ({
      ...p,
      items: p.items.filter((i) => i.id !== deleteLineId),
    }));
    setDeleteLineId(null);
    pushToast('Removed line item from BOM.', 'info');
  };

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProjName.trim() || `BOM Project ${projects.length + 1}`;
    const created = createDefaultProject(settings.defaultPreparedBy || '', trimmed);
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    setNewProjName('');
    setNewProjOpen(false);
    pushToast(`Created BOM project "${trimmed}".`);
  };

  const handleDeleteProject = () => {
    if (!activeProject) return;
    setDeleteProjectOpen(false);
    if (projects.length <= 1) {
      const fresh = createDefaultProject(settings.defaultPreparedBy || '');
      setProjects([fresh]);
      setActiveProjectId(fresh.id);
      pushToast('Reset BOM workspace to a clean project.', 'info');
      return;
    }
    const remaining = projects.filter((p) => p.id !== activeProject.id);
    setProjects(remaining);
    setActiveProjectId(remaining[0].id);
    pushToast(`Deleted BOM project "${activeProject.name}".`, 'info');
  };

  const filteredMaterials = useMemo(() => {
    const q = resourceQuery.trim().toLowerCase();
    if (!q) return explosion.materials;
    return explosion.materials.filter(
      (m) =>
        m.code.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.specification.toLowerCase().includes(q) ||
        m.usedIn.some((u) => u.toLowerCase().includes(q))
    );
  }, [explosion.materials, resourceQuery]);

  const filteredLabour = useMemo(() => {
    const q = resourceQuery.trim().toLowerCase();
    if (!q) return explosion.labour;
    return explosion.labour.filter(
      (l) =>
        l.code.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q) ||
        l.usedIn.some((u) => u.toLowerCase().includes(q))
    );
  }, [explosion.labour, resourceQuery]);

  const filteredOther = useMemo(() => {
    const q = resourceQuery.trim().toLowerCase();
    if (!q) return explosion.otherResources;
    return explosion.otherResources.filter(
      (o) =>
        o.code.toLowerCase().includes(q) ||
        o.description.toLowerCase().includes(q) ||
        o.usedIn.some((u) => u.toLowerCase().includes(q))
    );
  }, [explosion.otherResources, resourceQuery]);

  const matShare =
    explosion.totalDirectCost > 0
      ? (explosion.totalMaterialCost / explosion.totalDirectCost) * 100
      : 0;
  const labShare =
    explosion.totalDirectCost > 0
      ? (explosion.totalLabourCost / explosion.totalDirectCost) * 100
      : 0;

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 lg:flex-row lg:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            BOM Generator
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Select existing rate analyses, assign BoQ quantities, and explode consolidated material and labour requirements.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeProject?.id || ''}
            onChange={(e) => setActiveProjectId(e.target.value)}
            aria-label="Select BOM project"
            className="h-9 min-w-[180px] rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-teal-600 focus:outline-none"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.items.length})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setNewProjOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New BOM
          </button>
          <button
            type="button"
            onClick={() => activeProject && exportBomToExcel(activeProject, explosion, settings)}
            disabled={!activeProject || activeProject.items.length === 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => activeProject && exportBomToPdf(activeProject, explosion, settings)}
            disabled={!activeProject || activeProject.items.length === 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileText className="h-3.5 w-3.5 text-slate-700" />
            Export PDF
          </button>
          <button
            type="button"
            onClick={() => setDeleteProjectOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
            title="Delete or reset this BOM project"
            aria-label="Delete BOM project"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Project Metadata Strip */}
      {activeProject && (
        <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              BOM / Project Name
            </span>
            <input
              type="text"
              value={activeProject.name}
              onChange={(e) => updateActiveProject((p) => ({ ...p, name: e.target.value }))}
              className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Client / Reference
            </span>
            <input
              type="text"
              placeholder="e.g. Horizon Interiors"
              value={activeProject.clientName}
              onChange={(e) => updateActiveProject((p) => ({ ...p, clientName: e.target.value }))}
              className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Location / Site
            </span>
            <input
              type="text"
              placeholder="e.g. Level 4 Fit-Out"
              value={activeProject.projectLocation}
              onChange={(e) =>
                updateActiveProject((p) => ({ ...p, projectLocation: e.target.value }))
              }
              className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Date
            </span>
            <input
              type="date"
              value={activeProject.date}
              onChange={(e) => updateActiveProject((p) => ({ ...p, date: e.target.value }))}
              className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </label>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Total Tender Value
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
            {formatCurrency(explosion.grandTotal, settings)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {explosion.lines.length} BoQ item(s) · {explosion.materials.length} unique materials
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Material Cost
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-teal-700">
            {formatCurrency(explosion.totalMaterialCost, settings)}
          </div>
          <div className="mt-1 font-mono text-xs tabular-nums text-slate-500">
            {formatNumber(matShare, 1)}% of direct cost
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Labour Cost
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
            {formatCurrency(explosion.totalLabourCost, settings)}
          </div>
          <div className="mt-1 font-mono text-xs tabular-nums text-slate-500">
            {formatNumber(labShare, 1)}% of direct cost
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            OH, Profit & Markups
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
            {formatCurrency(explosion.totalMarkups, settings)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Direct cost:{' '}
            <span className="font-mono tabular-nums">
              {formatCurrency(explosion.totalDirectCost, settings)}
            </span>
          </div>
        </div>
      </div>

      {/* Action Toolbar & Segmented Tabs */}
      <div className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 lg:flex-row lg:items-center">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-teal-700 px-3.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            <ClipboardPlus className="h-3.5 w-3.5" />
            Import Existing Rate Analysis
          </button>
          <button
            type="button"
            onClick={() => setManualOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Manual Item
          </button>
          <button
            type="button"
            onClick={() => setRoute('carpentry')}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Ruler className="h-3.5 w-3.5 text-teal-700" />
            Carpentry Calculator
          </button>
        </div>

        <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
          {(
            [
              { id: 'boq', label: `BoQ Schedule (${explosion.lines.length})` },
              { id: 'materials', label: `Material BOM (${explosion.materials.length})` },
              {
                id: 'labour',
                label: `Labour & Other (${explosion.labour.length + explosion.otherResources.length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'boq' && (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          {explosion.lines.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <Layers className="mx-auto h-9 w-9 text-slate-300" />
              <h2 className="mt-3 text-sm font-semibold text-slate-800">
                No items in this BOM yet
              </h2>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
                Import one or more existing rate analyses from your Master Register, add custom carpentry storage quantities, or enter a manual BoQ line.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-teal-700 px-3.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
                >
                  <ClipboardPlus className="h-3.5 w-3.5" />
                  Select Rate Analyses
                </button>
                <button
                  type="button"
                  onClick={() => setRoute('carpentry')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Ruler className="h-3.5 w-3.5" />
                  Open Carpentry Calculator
                </button>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="w-10 px-3 py-2.5 text-center">#</th>
                    <th className="px-3 py-2.5">Source / Description</th>
                    <th className="w-16 px-3 py-2.5">Unit</th>
                    <th className="w-24 px-3 py-2.5 text-right">BoQ Qty</th>
                    <th className="w-20 px-3 py-2.5 text-right">Waste %</th>
                    <th className="w-24 px-3 py-2.5 text-right">Unit Mat.</th>
                    <th className="w-24 px-3 py-2.5 text-right">Unit Lab.</th>
                    <th className="w-28 px-3 py-2.5 text-right">Unit Rate</th>
                    <th className="w-32 px-3 py-2.5 text-right">Line Total</th>
                    <th className="w-20 px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {explosion.lines.map((line, idx) => {
                    const isManual = !line.item.analysisId;
                    return (
                      <tr key={line.item.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-start gap-2">
                            <div className="min-w-0 flex-1">
                              <input
                                type="text"
                                value={line.item.description}
                                onChange={(e) =>
                                  handleUpdateLine(line.item.id, { description: e.target.value })
                                }
                                className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 font-medium text-slate-900 hover:border-slate-200 focus:border-teal-600 focus:bg-white focus:outline-none"
                              />
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 px-1 text-[11px] text-slate-500">
                                <span className="font-mono text-slate-600">
                                  {line.item.analysisCode ||
                                    (line.item.sourceType === 'carpentry'
                                      ? 'Carpentry Takeoff'
                                      : 'Manual Item')}
                                </span>
                                {line.item.specification && (
                                  <>
                                    <span>·</span>
                                    <span className="truncate max-w-md">{line.item.specification}</span>
                                  </>
                                )}
                                {line.item.analysisId && (
                                  <button
                                    type="button"
                                    onClick={() => setRoute('builder', line.item.analysisId)}
                                    className="inline-flex items-center gap-0.5 text-teal-700 hover:underline"
                                  >
                                    Open RA
                                    <ExternalLink className="h-2.5 w-2.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700">{line.item.unit}</td>
                        <td className="px-3 py-2.5 text-right">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={line.item.boqQuantity}
                            onChange={(e) =>
                              handleUpdateLine(line.item.id, {
                                boqQuantity: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="w-20 rounded border border-slate-200 bg-white px-2 py-1 text-right font-mono tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={line.item.wastagePercent}
                            onChange={(e) =>
                              handleUpdateLine(line.item.id, {
                                wastagePercent: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="w-16 rounded border border-slate-200 bg-white px-2 py-1 text-right font-mono tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {isManual ? (
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={line.item.manualMaterialRate ?? line.item.manualUnitRate ?? 0}
                              onChange={(e) => {
                                const val = Math.max(0, parseFloat(e.target.value) || 0);
                                handleUpdateLine(line.item.id, {
                                  manualMaterialRate: val,
                                  manualUnitRate: val + (line.item.manualLabourRate || 0),
                                });
                              }}
                              className="w-20 rounded border border-slate-200 bg-white px-2 py-1 text-right font-mono tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
                            />
                          ) : (
                            formatNumber(line.unitMaterialCost, settings.decimalPrecision)
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {isManual ? (
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={line.item.manualLabourRate ?? 0}
                              onChange={(e) => {
                                const val = Math.max(0, parseFloat(e.target.value) || 0);
                                handleUpdateLine(line.item.id, {
                                  manualLabourRate: val,
                                  manualUnitRate:
                                    (line.item.manualMaterialRate ?? line.item.manualUnitRate ?? 0) +
                                    val,
                                });
                              }}
                              className="w-20 rounded border border-slate-200 bg-white px-2 py-1 text-right font-mono tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
                            />
                          ) : (
                            formatNumber(line.unitLabourCost, settings.decimalPrecision)
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-medium tabular-nums text-slate-900">
                          {formatNumber(line.unitFinalRate, settings.decimalPrecision)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatCurrency(line.totalAmount, settings)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDuplicateLine(line.item.id)}
                              title="Duplicate row"
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteLineId(line.item.id)}
                              title="Remove row"
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                    <td colSpan={8} className="px-3 py-3 text-right text-xs uppercase tracking-wider text-slate-600">
                      Grand Total (Incl. Wastage & Markups)
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-sm font-bold tabular-nums text-teal-800">
                      {formatCurrency(explosion.grandTotal, settings)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'materials' && (
        <div className="space-y-3">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div className="relative max-w-sm flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search consolidated materials or source RA…"
                value={resourceQuery}
                onChange={(e) => setResourceQuery(e.target.value)}
                className="h-9 w-full rounded-md border border-slate-300 bg-white pr-3 pl-9 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div className="text-xs text-slate-500">
              Total consolidated material spend:{' '}
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {formatCurrency(explosion.totalMaterialCost, settings)}
              </span>
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            {filteredMaterials.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs text-slate-500">
                No consolidated material rows match the current BOM or search filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="w-10 px-3 py-2.5 text-center">#</th>
                      <th className="w-24 px-3 py-2.5">Code</th>
                      <th className="px-3 py-2.5">Material Description</th>
                      <th className="w-16 px-3 py-2.5">Unit</th>
                      <th className="w-28 px-3 py-2.5 text-right">Total Qty</th>
                      <th className="w-28 px-3 py-2.5 text-right">Avg Rate</th>
                      <th className="w-32 px-3 py-2.5 text-right">Total Amount</th>
                      <th className="px-3 py-2.5">Used In</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredMaterials.map((m, idx) => (
                      <tr key={m.key} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600">{m.code}</td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-slate-900">{m.description}</div>
                          {m.specification && (
                            <div className="mt-0.5 text-[11px] text-slate-500">{m.specification}</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700">{m.unit}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-teal-800">
                          {formatNumber(m.totalQty, settings.decimalPrecision)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatNumber(m.weightedRate, settings.decimalPrecision)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatCurrency(m.totalAmount, settings)}
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-500">
                          {m.usedIn.join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'labour' && (
        <div className="space-y-4">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div className="relative max-w-sm flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search labour or equipment resources…"
                value={resourceQuery}
                onChange={(e) => setResourceQuery(e.target.value)}
                className="h-9 w-full rounded-md border border-slate-300 bg-white pr-3 pl-9 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div className="text-xs text-slate-500">
              Total consolidated labour spend:{' '}
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {formatCurrency(explosion.totalLabourCost, settings)}
              </span>
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-800">
              Consolidated Labour Schedule
            </div>
            {filteredLabour.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No labour rows extracted from linked rate analyses.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="w-24 px-3 py-2">Code</th>
                      <th className="px-3 py-2">Labour Description</th>
                      <th className="w-16 px-3 py-2">Unit</th>
                      <th className="w-28 px-3 py-2 text-right">Total Qty</th>
                      <th className="w-28 px-3 py-2 text-right">Avg Rate</th>
                      <th className="w-32 px-3 py-2 text-right">Total Amount</th>
                      <th className="px-3 py-2">Used In</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLabour.map((l) => (
                      <tr key={l.key} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-mono text-slate-600">{l.code}</td>
                        <td className="px-3 py-2.5 font-medium text-slate-900">{l.description}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-700">{l.unit}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatNumber(l.totalQty, settings.decimalPrecision)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatNumber(l.weightedRate, settings.decimalPrecision)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatCurrency(l.totalAmount, settings)}
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-500">
                          {l.usedIn.join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {filteredOther.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-800">
                Equipment & Other Resources
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="w-24 px-3 py-2">Code</th>
                      <th className="px-3 py-2">Description</th>
                      <th className="w-16 px-3 py-2">Unit</th>
                      <th className="w-28 px-3 py-2 text-right">Total Qty</th>
                      <th className="w-28 px-3 py-2 text-right">Avg Rate</th>
                      <th className="w-32 px-3 py-2 text-right">Total Amount</th>
                      <th className="px-3 py-2">Used In</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredOther.map((o) => (
                      <tr key={o.key} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-mono text-slate-600">{o.code}</td>
                        <td className="px-3 py-2.5 font-medium text-slate-900">{o.description}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-700">{o.unit}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">
                          {formatNumber(o.totalQty, settings.decimalPrecision)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatNumber(o.weightedRate, settings.decimalPrecision)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatCurrency(o.totalAmount, settings)}
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-500">
                          {o.usedIn.join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      <p className="text-[11px] text-slate-500">
        BOM project drafts are saved locally in this browser. Export to multi-sheet Excel or PDF to share or archive schedules.
      </p>

      {/* Import Existing Rate Analysis Modal */}
      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="Import Existing Rate Analyses"
        subtitle="Select one or more rate analyses from your Master Register to add to this BOM and explode into consolidated materials & labour."
        maxWidth="max-w-3xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              {selectedCount} selected
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleImportSelectedAnalyses}
                disabled={selectedCount === 0}
                className="rounded-md bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
              >
                Add {selectedCount > 0 ? `${selectedCount} Selected` : 'Selected'}
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="relative sm:col-span-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search analyses…"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                className="h-9 w-full rounded-md border border-slate-300 bg-white pr-3 pl-9 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <label className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
              <span className="text-slate-600">Default BoQ Qty</span>
              <input
                type="number"
                min={0.01}
                step="any"
                value={defaultImportQty}
                onChange={(e) => setDefaultImportQty(Math.max(0, parseFloat(e.target.value) || 0))}
                className="w-20 rounded border border-slate-300 bg-white px-2 py-0.5 text-right font-mono tabular-nums"
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
              <span className="text-slate-600">Default Waste %</span>
              <input
                type="number"
                min={0}
                step="any"
                value={defaultImportWastage}
                onChange={(e) =>
                  setDefaultImportWastage(Math.max(0, parseFloat(e.target.value) || 0))
                }
                className="w-16 rounded border border-slate-300 bg-white px-2 py-0.5 text-right font-mono tabular-nums"
              />
            </label>
          </div>

          <div className="max-h-80 overflow-y-auto rounded-md border border-slate-200">
            {filteredAnalyses.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500">
                No rate analyses found matching your search.
              </div>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="w-10 px-3 py-2 text-center">Pick</th>
                    <th className="w-24 px-3 py-2">Code</th>
                    <th className="px-3 py-2">Item Description</th>
                    <th className="w-16 px-3 py-2">Unit</th>
                    <th className="w-28 px-3 py-2 text-right">Final Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAnalyses.map((ra) => {
                    const meta = analysisMetaMap.get(ra.id);
                    const checked = Boolean(selectedRaIds[ra.id]);
                    return (
                      <tr
                        key={ra.id}
                        onClick={() =>
                          setSelectedRaIds((prev) => ({ ...prev, [ra.id]: !prev[ra.id] }))
                        }
                        className={`cursor-pointer transition-colors ${
                          checked ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {}}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                          />
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600">
                          {ra.analysisCode}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-slate-900">
                            {ra.itemDescription || 'Untitled Analysis'}
                          </div>
                          {ra.specification && (
                            <div className="line-clamp-1 text-[11px] text-slate-500">
                              {ra.specification}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700">{ra.unit}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatCurrency(meta?.unitFinalRate || 0, settings)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </Modal>

      {/* Add Manual Item Modal */}
      <Modal
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        title="Add Manual BOM Item"
        subtitle="Add a bespoke item not yet linked to a Master Register rate analysis."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleAddManualItem} className="space-y-4">
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Description *</span>
            <input
              type="text"
              required
              placeholder="e.g. Custom laminate veneer edging"
              value={manualDesc}
              onChange={(e) => setManualDesc(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-slate-300 px-3 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Specification / Remarks</span>
            <input
              type="text"
              placeholder="Optional thickness, finish, or brand details"
              value={manualSpec}
              onChange={(e) => setManualSpec(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-slate-300 px-3 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-3 gap-3">
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Unit</span>
              <select
                value={manualUnit}
                onChange={(e) => setManualUnit(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                {STANDARD_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">BoQ Qty</span>
              <input
                type="number"
                min={0}
                step="any"
                value={manualQty}
                onChange={(e) => setManualQty(parseFloat(e.target.value) || 0)}
                className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Wastage %</span>
              <input
                type="number"
                min={0}
                step="any"
                value={manualWastage}
                onChange={(e) => setManualWastage(parseFloat(e.target.value) || 0)}
                className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Material Rate / Unit</span>
              <input
                type="number"
                min={0}
                step="any"
                value={manualMatRate}
                onChange={(e) => setManualMatRate(parseFloat(e.target.value) || 0)}
                className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Labour Rate / Unit</span>
              <input
                type="number"
                min={0}
                step="any"
                value={manualLabRate}
                onChange={(e) => setManualLabRate(parseFloat(e.target.value) || 0)}
                className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setManualOpen(false)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              Add Line Item
            </button>
          </div>
        </form>
      </Modal>

      {/* New Project Modal */}
      <Modal
        open={newProjOpen}
        onClose={() => setNewProjOpen(false)}
        title="New BOM Project"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCreateProject} className="space-y-4">
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Project Name</span>
            <input
              type="text"
              autoFocus
              required
              placeholder="e.g. Executive Floor Joinery BOM"
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-slate-300 px-3 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNewProjOpen(false)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              Create BOM Project
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteProjectOpen}
        onCancel={() => setDeleteProjectOpen(false)}
        onConfirm={handleDeleteProject}
        title={projects.length <= 1 ? 'Reset BOM Project?' : 'Delete BOM Project?'}
        message={
          projects.length <= 1
            ? `This will clear all items from "${activeProject?.name}". Your Master Register and Rate Libraries will not be affected.`
            : `Delete "${activeProject?.name}" and its ${activeProject?.items.length || 0} line item(s)? Your Master Register and Rate Libraries will not be affected.`
        }
        confirmLabel={projects.length <= 1 ? 'Reset' : 'Delete'}
      />

      <ConfirmDialog
        open={Boolean(deleteLineId)}
        onCancel={() => setDeleteLineId(null)}
        onConfirm={handleDeleteLine}
        title="Remove BOM Line Item?"
        message="This removes the selected row from this BOM schedule. The linked rate analysis remains untouched."
        confirmLabel="Remove"
      />
    </div>
  );
};
