import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookmarkPlus,
  Layers,
  Link2,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Trash2,
  Unlink,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { AnalysisRow, BomLineItem, RateAnalysisRecord } from '../../types';
import {
  calculateCarpentryStorage,
  CarpentryAccessoryItem,
  CarpentryCategory,
  CarpentryInput,
  createDefaultAccessories,
  DimUnit,
  DrawerPlacement,
  DrawerStyle,
  fromFeet,
  ShutterType,
  toFeet,
} from '../../utils/carpentry';
import { SHEET_PRESETS } from '../../utils/cuttingSchedule';
import { calculateAnalysis, DEFAULT_MARKUP_RULES } from '../../utils/calculations';
import {
  formatCurrency,
  formatNumber,
  generateNextCode,
  generateUid,
  nowIso,
  todayIsoDate,
} from '../../utils/formatters';
import { Modal } from '../ui/Modal';

type CostSlotKey =
  | 'baseCarcass'
  | 'backPanel'
  | 'shuttersCore'
  | 'internalFinish'
  | 'externalFinish'
  | 'labour';

type ScheduleGroupKey =
  | 'baseCarcass'
  | 'backPanel'
  | 'shuttersCore'
  | 'internalFinish'
  | 'externalFinish';

interface SlotBinding {
  sourceType: 'manual' | 'rate_analysis' | 'material' | 'labour';
  sourceId?: string;
  sourceCode?: string;
  sourceName?: string;
  unitRate: number;
}

const DEFAULT_INPUT: CarpentryInput = {
  unitName: '3-Door Hinged Wardrobe',
  category: 'wardrobe',
  dimUnit: 'mm',
  width: 1800,
  height: 2100,
  depth: 600,
  boardThicknessMm: 18,
  backThicknessMm: 6,
  skirtingHeight: 100,
  includeLoft: false,
  loftHeight: 600,
  verticals: 2,
  horizontalsMode: 'per_bay',
  horizontals: 3,
  includeTopBottom: true,
  includeSides: true,
  includeBackPanel: true,
  shutterType: 'hinged',
  slidingOverlapPct: 5,
  drawerCount: 2,
  drawerHeight: 200,
  drawerDepthPct: 85,
  drawerStyle: 'ply_box',
  drawerPlacement: 'internal',
  exposeLeftSide: true,
  exposeRightSide: false,
  exposeTop: false,
  exposeBack: false,
  autoWastage: true,
  sheetWidthMm: 2440,
  sheetHeightMm: 1220,
  kerfMm: 3,
  trimMm: 10,
  allowRotation: true,
  baseWastagePct: 10,
  backWastagePct: 8,
  shutterWastagePct: 10,
  internalWastagePct: 10,
  externalWastagePct: 12,
  sheetAreaSft: 32.03,
  unitCount: 1,
};

interface UnitPreset {
  id: string;
  category: CarpentryCategory;
  label: string;
  subtitle: string;
  patch: Partial<CarpentryInput>;
  enableAccIds?: string[];
  accQtyOverrides?: Record<string, number>;
}

const UNIT_PRESETS: UnitPreset[] = [
  // --- Wardrobes ---
  {
    id: 'w_2door',
    category: 'wardrobe',
    label: '2-Door Hinged',
    subtitle: '1200×2100×600 · 1V · 2 Drawers',
    patch: {
      unitName: '2-Door Hinged Wardrobe',
      category: 'wardrobe',
      dimUnit: 'mm',
      width: 1200,
      height: 2100,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 1,
      horizontalsMode: 'per_bay',
      horizontals: 3,
      shutterType: 'hinged',
      drawerCount: 2,
      drawerHeight: 200,
      drawerStyle: 'ply_box',
      drawerPlacement: 'internal',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
  },
  {
    id: 'w_3door',
    category: 'wardrobe',
    label: '3-Door Hinged',
    subtitle: '1800×2100×600 · 2V · 2 Drawers',
    patch: {
      unitName: '3-Door Hinged Wardrobe',
      category: 'wardrobe',
      dimUnit: 'mm',
      width: 1800,
      height: 2100,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 2,
      horizontalsMode: 'per_bay',
      horizontals: 3,
      shutterType: 'hinged',
      drawerCount: 2,
      drawerHeight: 200,
      drawerStyle: 'ply_box',
      drawerPlacement: 'internal',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
  },
  {
    id: 'w_4door_loft',
    category: 'wardrobe',
    label: '4-Door + Loft',
    subtitle: '2400×2700×600 · 3V · 4 Drawers',
    patch: {
      unitName: '4-Door Wardrobe with Loft',
      category: 'wardrobe',
      dimUnit: 'mm',
      width: 2400,
      height: 2700,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: true,
      loftHeight: 600,
      verticals: 3,
      horizontalsMode: 'per_bay',
      horizontals: 3,
      shutterType: 'hinged',
      drawerCount: 4,
      drawerHeight: 190,
      drawerStyle: 'ply_box',
      drawerPlacement: 'internal',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
  },
  {
    id: 'w_sliding_2t',
    category: 'wardrobe',
    label: '2-Track Sliding',
    subtitle: '2100×2100×600 · 1V · 2 Drawers',
    patch: {
      unitName: '2-Track Sliding Wardrobe',
      category: 'wardrobe',
      dimUnit: 'mm',
      width: 2100,
      height: 2100,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 1,
      horizontalsMode: 'per_bay',
      horizontals: 3,
      shutterType: 'sliding',
      slidingOverlapPct: 6,
      drawerCount: 2,
      drawerHeight: 200,
      drawerStyle: 'ply_box',
      drawerPlacement: 'internal',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: true,
      exposeTop: false,
      exposeBack: false,
    },
  },
  {
    id: 'w_sliding_3t_loft',
    category: 'wardrobe',
    label: '3-Track Sliding + Loft',
    subtitle: '2700×2700×600 · 2V · 4 Drawers',
    patch: {
      unitName: '3-Track Sliding Wardrobe + Loft',
      category: 'wardrobe',
      dimUnit: 'mm',
      width: 2700,
      height: 2700,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: true,
      loftHeight: 600,
      verticals: 2,
      horizontalsMode: 'per_bay',
      horizontals: 4,
      shutterType: 'sliding',
      slidingOverlapPct: 7,
      drawerCount: 4,
      drawerHeight: 200,
      drawerStyle: 'ply_box',
      drawerPlacement: 'internal',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
  },
  {
    id: 'w_walkin',
    category: 'wardrobe',
    label: 'Walk-In Open Module',
    subtitle: '2400×2400×550 · 3V · 4 Ext. Drawers',
    patch: {
      unitName: 'Walk-In Open Wardrobe Module',
      category: 'wardrobe',
      dimUnit: 'mm',
      width: 2400,
      height: 2400,
      depth: 550,
      skirtingHeight: 75,
      includeLoft: false,
      verticals: 3,
      horizontalsMode: 'per_bay',
      horizontals: 4,
      shutterType: 'none',
      drawerCount: 4,
      drawerHeight: 200,
      drawerStyle: 'tandem_box',
      drawerPlacement: 'external',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: true,
      exposeTop: false,
      exposeBack: false,
    },
  },
  {
    id: 'w_ext_drawer',
    category: 'wardrobe',
    label: 'Wardrobe + Ext. Drawers',
    subtitle: '1800×2100×600 · 2V · 3 Ext. Drawers',
    patch: {
      unitName: 'Wardrobe with External Drawer Bank',
      category: 'wardrobe',
      dimUnit: 'mm',
      width: 1800,
      height: 2100,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 2,
      horizontalsMode: 'per_bay',
      horizontals: 3,
      shutterType: 'hinged',
      drawerCount: 3,
      drawerHeight: 200,
      drawerStyle: 'ply_box',
      drawerPlacement: 'external',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
  },
  {
    id: 'w_loft_unit',
    category: 'wardrobe',
    label: 'Standalone Loft Box',
    subtitle: '2400×600×600 · 2V · No Drawers',
    patch: {
      unitName: 'Overhead Loft Storage Box',
      category: 'wardrobe',
      dimUnit: 'mm',
      width: 2400,
      height: 600,
      depth: 600,
      skirtingHeight: 0,
      includeLoft: false,
      verticals: 2,
      horizontalsMode: 'per_bay',
      horizontals: 0,
      shutterType: 'hinged',
      drawerCount: 0,
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: true,
      exposeTop: false,
      exposeBack: false,
    },
  },

  // --- Kitchen Units ---
  {
    id: 'k_base_std',
    category: 'kitchen',
    label: 'Base Cabinet (2-Door)',
    subtitle: '900×850×600 · 1 Shelf · Hinged',
    patch: {
      unitName: 'Kitchen Base Cabinet (2-Door)',
      category: 'kitchen',
      dimUnit: 'mm',
      width: 900,
      height: 850,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 0,
      horizontalsMode: 'per_bay',
      horizontals: 1,
      shutterType: 'hinged',
      drawerCount: 0,
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: false,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
  },
  {
    id: 'k_base_3dr',
    category: 'kitchen',
    label: '3-Drawer Tandem Stack',
    subtitle: '600×850×600 · 3 Tandem Drawers',
    patch: {
      unitName: 'Kitchen 3-Drawer Tandem Base Unit',
      category: 'kitchen',
      dimUnit: 'mm',
      width: 600,
      height: 850,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 0,
      horizontalsMode: 'per_bay',
      horizontals: 0,
      shutterType: 'none',
      drawerCount: 3,
      drawerHeight: 240,
      drawerStyle: 'tandem_box',
      drawerPlacement: 'external',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: false,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
    enableAccIds: ['acc_channels', 'acc_handles', 'acc_cutlery', 'acc_tandem'],
    accQtyOverrides: { acc_tandem: 3, acc_cutlery: 1 },
  },
  {
    id: 'k_sink',
    category: 'kitchen',
    label: 'Sink Base Unit',
    subtitle: '900×850×600 · No Shelf/Back',
    patch: {
      unitName: 'Kitchen Sink Base Unit',
      category: 'kitchen',
      dimUnit: 'mm',
      width: 900,
      height: 850,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 0,
      horizontalsMode: 'per_bay',
      horizontals: 0,
      shutterType: 'hinged',
      drawerCount: 0,
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: false,
      exposeLeftSide: false,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
    enableAccIds: ['acc_hinges', 'acc_handles'],
  },
  {
    id: 'k_bpo',
    category: 'kitchen',
    label: 'Bottle Pull-Out',
    subtitle: '300×850×600 · 1 Pull-Out',
    patch: {
      unitName: 'Kitchen Bottle Pull-Out Unit',
      category: 'kitchen',
      dimUnit: 'mm',
      width: 300,
      height: 850,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 0,
      horizontalsMode: 'per_bay',
      horizontals: 0,
      shutterType: 'none',
      drawerCount: 1,
      drawerHeight: 720,
      drawerStyle: 'tandem_box',
      drawerPlacement: 'external',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: false,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
    enableAccIds: ['acc_channels', 'acc_handles', 'acc_bpo'],
    accQtyOverrides: { acc_bpo: 1 },
  },
  {
    id: 'k_corner',
    category: 'kitchen',
    label: 'Corner Carousel Base',
    subtitle: '900×850×900 · Magic Corner',
    patch: {
      unitName: 'Kitchen Corner Base Unit',
      category: 'kitchen',
      dimUnit: 'mm',
      width: 900,
      height: 850,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 0,
      horizontalsMode: 'per_bay',
      horizontals: 1,
      shutterType: 'hinged',
      drawerCount: 0,
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: false,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
    enableAccIds: ['acc_hinges', 'acc_handles', 'acc_corner'],
    accQtyOverrides: { acc_corner: 1 },
  },
  {
    id: 'k_wall_std',
    category: 'kitchen',
    label: 'Wall Cabinet (2-Door)',
    subtitle: '900×720×350 · 1 Shelf · Hinged',
    patch: {
      unitName: 'Kitchen Overhead Wall Cabinet',
      category: 'kitchen',
      dimUnit: 'mm',
      width: 900,
      height: 720,
      depth: 350,
      skirtingHeight: 0,
      includeLoft: false,
      verticals: 0,
      horizontalsMode: 'per_bay',
      horizontals: 1,
      shutterType: 'hinged',
      drawerCount: 0,
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: true,
      exposeTop: false,
      exposeBack: false,
    },
    enableAccIds: ['acc_hinges', 'acc_handles', 'acc_dishrack'],
    accQtyOverrides: { acc_dishrack: 1 },
  },
  {
    id: 'k_wall_flap',
    category: 'kitchen',
    label: 'Wall Flap-Up Unit',
    subtitle: '900×600×350 · Hydraulic Lift-Up',
    patch: {
      unitName: 'Kitchen Flap-Up Wall Cabinet',
      category: 'kitchen',
      dimUnit: 'mm',
      width: 900,
      height: 600,
      depth: 350,
      skirtingHeight: 0,
      includeLoft: false,
      verticals: 0,
      horizontalsMode: 'per_bay',
      horizontals: 1,
      shutterType: 'flap_up',
      drawerCount: 0,
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: true,
      exposeTop: false,
      exposeBack: false,
    },
    enableAccIds: ['acc_flap_stays', 'acc_handles'],
  },
  {
    id: 'k_tall_pantry',
    category: 'kitchen',
    label: 'Tall Pantry / Larder',
    subtitle: '600×2100×600 · 5 Shelves · 2 Drawers',
    patch: {
      unitName: 'Kitchen Tall Pantry Unit',
      category: 'kitchen',
      dimUnit: 'mm',
      width: 600,
      height: 2100,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 0,
      horizontalsMode: 'per_bay',
      horizontals: 5,
      shutterType: 'hinged',
      drawerCount: 2,
      drawerHeight: 200,
      drawerStyle: 'tandem_box',
      drawerPlacement: 'internal',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
    enableAccIds: ['acc_hinges', 'acc_channels', 'acc_handles', 'acc_tandem'],
    accQtyOverrides: { acc_tandem: 2 },
  },
  {
    id: 'k_oven_tower',
    category: 'kitchen',
    label: 'Appliance / Oven Tower',
    subtitle: '600×2100×600 · 2 Shelves · 2 Ext. Dr',
    patch: {
      unitName: 'Kitchen Appliance / Oven Tower',
      category: 'kitchen',
      dimUnit: 'mm',
      width: 600,
      height: 2100,
      depth: 600,
      skirtingHeight: 100,
      includeLoft: false,
      verticals: 0,
      horizontalsMode: 'per_bay',
      horizontals: 2,
      shutterType: 'hinged',
      drawerCount: 2,
      drawerHeight: 250,
      drawerStyle: 'tandem_box',
      drawerPlacement: 'external',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: false,
      exposeTop: false,
      exposeBack: false,
    },
  },

  // --- Storage ---
  {
    id: 's_bookshelf',
    category: 'storage',
    label: 'Open Bookshelf',
    subtitle: '1500×2100×350 · 2V · 5 Shelves',
    patch: {
      unitName: 'Open Library Bookshelf',
      category: 'storage',
      dimUnit: 'mm',
      width: 1500,
      height: 2100,
      depth: 350,
      skirtingHeight: 75,
      includeLoft: false,
      verticals: 2,
      horizontalsMode: 'per_bay',
      horizontals: 5,
      shutterType: 'none',
      drawerCount: 0,
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: true,
      exposeTop: true,
      exposeBack: false,
    },
  },
  {
    id: 's_credenza',
    category: 'storage',
    label: 'Low Credenza + Drawers',
    subtitle: '1800×750×450 · 2V · 3 Ext. Drawers',
    patch: {
      unitName: 'Office Credenza Storage',
      category: 'storage',
      dimUnit: 'mm',
      width: 1800,
      height: 750,
      depth: 450,
      skirtingHeight: 75,
      includeLoft: false,
      verticals: 2,
      horizontalsMode: 'per_bay',
      horizontals: 1,
      shutterType: 'hinged',
      drawerCount: 3,
      drawerHeight: 160,
      drawerStyle: 'ply_box',
      drawerPlacement: 'external',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: true,
      exposeTop: true,
      exposeBack: false,
    },
  },
  {
    id: 's_chest',
    category: 'storage',
    label: 'Chest of Drawers',
    subtitle: '900×950×500 · 4 Ext. Drawers',
    patch: {
      unitName: '4-Drawer Chest Unit',
      category: 'storage',
      dimUnit: 'mm',
      width: 900,
      height: 950,
      depth: 500,
      skirtingHeight: 75,
      includeLoft: false,
      verticals: 0,
      horizontalsMode: 'per_bay',
      horizontals: 0,
      shutterType: 'none',
      drawerCount: 4,
      drawerHeight: 200,
      drawerStyle: 'ply_box',
      drawerPlacement: 'external',
      includeTopBottom: true,
      includeSides: true,
      includeBackPanel: true,
      exposeLeftSide: true,
      exposeRightSide: true,
      exposeTop: true,
      exposeBack: false,
    },
  },
];

const INITIAL_SLOTS: Record<CostSlotKey, SlotBinding> = {
  baseCarcass: { sourceType: 'manual', unitRate: 0 },
  backPanel: { sourceType: 'manual', unitRate: 0 },
  shuttersCore: { sourceType: 'manual', unitRate: 0 },
  internalFinish: { sourceType: 'manual', unitRate: 0 },
  externalFinish: { sourceType: 'manual', unitRate: 0 },
  labour: { sourceType: 'manual', unitRate: 0 },
};

const SLOT_META: Array<{
  key: CostSlotKey;
  label: string;
  defaultTab: 'analyses' | 'materials' | 'labour';
}> = [
  { key: 'baseCarcass', label: 'Base Carcass & Drawers', defaultTab: 'analyses' },
  { key: 'backPanel', label: 'Back Panel & Drawer Bottoms', defaultTab: 'analyses' },
  { key: 'shuttersCore', label: 'Shutters Core Material', defaultTab: 'analyses' },
  { key: 'internalFinish', label: 'Internal Finish', defaultTab: 'analyses' },
  { key: 'externalFinish', label: 'External Finish', defaultTab: 'analyses' },
  { key: 'labour', label: 'Carpentry Labour (per Sft front)', defaultTab: 'labour' },
];

const SCHEDULE_GROUP_LABELS: Record<ScheduleGroupKey, string> = {
  baseCarcass: 'Base Carcass',
  backPanel: 'Back Panel',
  shuttersCore: 'Shutters',
  internalFinish: 'Internal Finish',
  externalFinish: 'External Finish',
};

const PIECE_FILLS = ['#CCFBF1', '#E2E8F0', '#DBEAFE', '#FEF3C7', '#E0E7FF', '#F1F5F9'];

export const CarpentryCalculatorView: React.FC = () => {
  const {
    analyses,
    materials,
    labour,
    customColumns,
    settings,
    saveAnalysis,
    setRoute,
    sendItemsToBom,
    pushToast,
  } = useApp();

  const [input, setInput] = useState<CarpentryInput>(DEFAULT_INPUT);
  const [presetCat, setPresetCat] = useState<CarpentryCategory>('wardrobe');
  const [slots, setSlots] = useState<Record<CostSlotKey, SlotBinding>>(INITIAL_SLOTS);
  const [accessories, setAccessories] = useState<CarpentryAccessoryItem[]>(() =>
    createDefaultAccessories('wardrobe')
  );
  const [auditTab, setAuditTab] = useState<'base' | 'internal' | 'external' | 'cutting'>('cutting');
  const [scheduleGroup, setScheduleGroup] = useState<ScheduleGroupKey>('baseCarcass');
  const [activeSheetIdx, setActiveSheetIdx] = useState<number>(0);

  // Picker modal for material/finish slots OR accessories
  const [pickerTarget, setPickerTarget] = useState<
    { kind: 'slot'; key: CostSlotKey } | { kind: 'accessory'; id: string } | null
  >(null);
  const [pickerTab, setPickerTab] = useState<'analyses' | 'materials' | 'labour'>('analyses');
  const [pickerQuery, setPickerQuery] = useState('');

  // Custom accessory modal
  const [addAccOpen, setAddAccOpen] = useState(false);
  const [newAccName, setNewAccName] = useState('');
  const [newAccUnit, setNewAccUnit] = useState('Nos');
  const [newAccQty, setNewAccQty] = useState(1);
  const [newAccRate, setNewAccRate] = useState(0);

  const result = useMemo(() => calculateCarpentryStorage(input), [input]);

  // Resolve auto-linked accessory quantities dynamically while respecting manual rows
  const resolvedAccessories = useMemo(() => {
    return accessories.map((acc) => {
      if (!acc.autoSource) return acc;
      let autoQty = acc.qty;
      switch (acc.autoSource) {
        case 'hinges':
          autoQty = result.autoAccessories.hinges;
          break;
        case 'channels':
          autoQty = result.autoAccessories.drawerChannels;
          break;
        case 'handles':
          autoQty = result.autoAccessories.handles;
          break;
        case 'rod_rft':
          autoQty = result.autoAccessories.rodRft;
          break;
        case 'rod_brackets':
          autoQty = result.autoAccessories.rodBrackets;
          break;
        case 'flap_stays':
          autoQty = result.autoAccessories.flapStays;
          break;
      }
      return { ...acc, qty: autoQty };
    });
  }, [accessories, result.autoAccessories]);

  const accessoriesTotal = useMemo(
    () =>
      resolvedAccessories.reduce(
        (sum, acc) => sum + (acc.enabled ? Math.max(0, acc.qty) * Math.max(0, acc.unitRate) : 0),
        0
      ),
    [resolvedAccessories]
  );

  const analysisRateMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const ra of analyses) {
      map.set(ra.id, calculateAnalysis(ra, customColumns).finalUnitRate);
    }
    return map;
  }, [analyses, customColumns]);

  const applyPreset = (preset: UnitPreset) => {
    setInput((prev) => ({ ...prev, ...preset.patch }));
    const baseAcc = createDefaultAccessories(preset.category);
    const updatedAcc = baseAcc.map((a) => {
      let enabled = a.enabled;
      if (preset.enableAccIds) {
        enabled = preset.enableAccIds.includes(a.id);
      }
      const overrideQty = preset.accQtyOverrides?.[a.id];
      return {
        ...a,
        enabled,
        qty: overrideQty !== undefined ? overrideQty : a.qty,
      };
    });
    setAccessories(updatedAcc);
    setActiveSheetIdx(0);
    pushToast(`Loaded preset: ${preset.label}`, 'info');
  };

  const handleUnitChange = (nextUnit: DimUnit) => {
    if (nextUnit === input.dimUnit) return;
    setInput((prev) => ({
      ...prev,
      dimUnit: nextUnit,
      width: fromFeet(toFeet(prev.width, prev.dimUnit), nextUnit),
      height: fromFeet(toFeet(prev.height, prev.dimUnit), nextUnit),
      depth: fromFeet(toFeet(prev.depth, prev.dimUnit), nextUnit),
      skirtingHeight: fromFeet(toFeet(prev.skirtingHeight, prev.dimUnit), nextUnit),
      loftHeight: fromFeet(toFeet(prev.loftHeight, prev.dimUnit), nextUnit),
      drawerHeight: fromFeet(toFeet(prev.drawerHeight, prev.dimUnit), nextUnit),
    }));
  };

  const handleSheetPresetChange = (presetId: string) => {
    const preset = SHEET_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setInput((prev) => ({
      ...prev,
      sheetWidthMm: preset.widthMm,
      sheetHeightMm: preset.heightMm,
      sheetAreaSft: Math.round((preset.widthMm * preset.heightMm) / 92903.04 * 100) / 100,
    }));
    setActiveSheetIdx(0);
  };

  const activeSheetPresetId =
    SHEET_PRESETS.find(
      (p) => p.widthMm === input.sheetWidthMm && p.heightMm === input.sheetHeightMm
    )?.id || 'custom';

  const openPickerForSlot = (slotKey: CostSlotKey) => {
    const meta = SLOT_META.find((s) => s.key === slotKey);
    setPickerTarget({ kind: 'slot', key: slotKey });
    setPickerTab(meta?.defaultTab || 'analyses');
    setPickerQuery('');
  };

  const openPickerForAccessory = (accId: string) => {
    setPickerTarget({ kind: 'accessory', id: accId });
    setPickerTab('materials');
    setPickerQuery('');
  };

  const applyPickerSelection = (binding: SlotBinding) => {
    if (!pickerTarget) return;
    if (pickerTarget.kind === 'slot') {
      setSlots((prev) => ({ ...prev, [pickerTarget.key]: binding }));
    } else {
      setAccessories((prev) =>
        prev.map((a) =>
          a.id === pickerTarget.id
            ? {
                ...a,
                unitRate: binding.unitRate,
                linkedSourceType:
                  binding.sourceType === 'rate_analysis' ? 'rate_analysis' : 'material',
                linkedSourceId: binding.sourceId,
                linkedSourceCode: binding.sourceCode,
                enabled: true,
              }
            : a
        )
      );
    }
    setPickerTarget(null);
  };

  const handleAddCustomAccessory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim()) return;
    setAccessories((prev) => [
      ...prev,
      {
        id: generateUid('acc'),
        name: newAccName.trim(),
        unit: newAccUnit.trim() || 'Nos',
        qty: Math.max(0, newAccQty || 1),
        unitRate: Math.max(0, newAccRate || 0),
        enabled: true,
      },
    ]);
    setNewAccName('');
    setNewAccQty(1);
    setNewAccRate(0);
    setAddAccOpen(false);
  };

  const slotQuantities: Record<CostSlotKey, number> = {
    baseCarcass: result.baseCarcass.grossSft,
    backPanel: result.backPanel.grossSft,
    shuttersCore: result.shuttersCore.grossSft,
    internalFinish: result.internalFinish.grossSft,
    externalFinish: result.externalFinish.grossSft,
    labour: result.frontElevationSft,
  };

  const slotTotals = useMemo(() => {
    let matLabTotal = 0;
    const bySlot: Record<CostSlotKey, number> = {
      baseCarcass: 0,
      backPanel: 0,
      shuttersCore: 0,
      internalFinish: 0,
      externalFinish: 0,
      labour: 0,
    };
    for (const meta of SLOT_META) {
      const total = slotQuantities[meta.key] * Math.max(0, slots[meta.key].unitRate || 0);
      bySlot[meta.key] = total;
      matLabTotal += total;
    }
    return { bySlot, matLabTotal, grand: matLabTotal + accessoriesTotal };
  }, [slots, slotQuantities, accessoriesTotal]);

  const ratePerFrontSft =
    result.frontElevationSft > 0 ? slotTotals.grand / result.frontElevationSft : 0;

  // Send itemized carpentry + accessories takeoff to BOM Generator
  const handleSendToBom = () => {
    const unitSpec = `${input.width}×${input.height}×${input.depth} ${input.dimUnit} · ${input.verticals}V (${result.bays} bays) · ${result.totalShelves} shelves · ${input.drawerCount} dr · ${input.shutterType} · ×${input.unitCount}`;
    const items: BomLineItem[] = [];

    const pushSlotItem = (key: CostSlotKey, label: string, qty: number, extraSpec = '') => {
      if (qty <= 0) return;
      const binding = slots[key];
      const isLinkedRa = binding.sourceType === 'rate_analysis' && binding.sourceId;
      items.push({
        id: generateUid('bl'),
        sourceType: isLinkedRa ? 'rate_analysis' : 'carpentry',
        analysisId: isLinkedRa ? binding.sourceId : undefined,
        analysisCode: isLinkedRa ? binding.sourceCode : undefined,
        description: `${input.unitName} — ${label}`,
        specification: [binding.sourceName, extraSpec, unitSpec].filter(Boolean).join(' · '),
        unit: 'Sft',
        boqQuantity: Number(qty.toFixed(2)),
        wastagePercent: 0,
        manualMaterialRate: !isLinkedRa && key !== 'labour' ? binding.unitRate : undefined,
        manualLabourRate: !isLinkedRa && key === 'labour' ? binding.unitRate : undefined,
        manualUnitRate: !isLinkedRa ? binding.unitRate : undefined,
      });
    };

    pushSlotItem(
      'baseCarcass',
      'Base Carcass & Drawers',
      result.baseCarcass.grossSft,
      `${result.baseCarcass.sheets} sht (${result.baseCarcass.appliedWastagePct}% waste)`
    );
    pushSlotItem(
      'backPanel',
      'Back Panel & Drawer Bottoms',
      result.backPanel.grossSft,
      `${result.backPanel.sheets} sht (${result.backPanel.appliedWastagePct}% waste)`
    );
    pushSlotItem(
      'shuttersCore',
      'Shutters Core',
      result.shuttersCore.grossSft,
      `${result.shuttersCore.sheets} sht (${result.shuttersCore.appliedWastagePct}% waste)`
    );
    pushSlotItem(
      'internalFinish',
      'Internal Finish',
      result.internalFinish.grossSft,
      `${result.internalFinish.sheets} sht (${result.internalFinish.appliedWastagePct}% waste)`
    );
    pushSlotItem(
      'externalFinish',
      'External Finish',
      result.externalFinish.grossSft,
      `${result.externalFinish.sheets} sht (${result.externalFinish.appliedWastagePct}% waste)`
    );
    if (slots.labour.unitRate > 0) {
      pushSlotItem('labour', 'Carpentry Labour', result.frontElevationSft, 'Front elevation area');
    }

    for (const acc of resolvedAccessories) {
      if (!acc.enabled || acc.qty <= 0) continue;
      const isRa = acc.linkedSourceType === 'rate_analysis' && acc.linkedSourceId;
      items.push({
        id: generateUid('bl'),
        sourceType: isRa ? 'rate_analysis' : 'carpentry',
        analysisId: isRa ? acc.linkedSourceId : undefined,
        analysisCode: isRa ? acc.linkedSourceCode : undefined,
        description: `${input.unitName} — ${acc.name}`,
        specification: `Hardware / Accessory · ${unitSpec}`,
        unit: acc.unit,
        boqQuantity: Number(acc.qty.toFixed(2)),
        wastagePercent: 0,
        manualMaterialRate: isRa ? undefined : acc.unitRate,
        manualUnitRate: isRa ? undefined : acc.unitRate,
      });
    }

    if (items.length === 0) {
      pushToast('Enter valid storage dimensions first.', 'warning');
      return;
    }

    sendItemsToBom(items);
  };

  // Save directly as a RateAnalysisRecord in Master Register
  const handleSaveAsRateAnalysis = async () => {
    if (result.frontElevationSft <= 0) {
      pushToast('Enter valid storage dimensions before saving.', 'warning');
      return;
    }
    const timestamp = nowIso();
    const rows: AnalysisRow[] = [];

    for (const meta of SLOT_META) {
      const qty = slotQuantities[meta.key];
      if (qty <= 0) continue;
      const binding = slots[meta.key];
      rows.push({
        id: generateUid('row'),
        resourceType: meta.key === 'labour' ? 'labour' : 'material',
        linkedLibraryId:
          binding.sourceType === 'material' || binding.sourceType === 'labour'
            ? binding.sourceId
            : undefined,
        linkedLibraryCode: binding.sourceCode,
        description: binding.sourceName ? `${meta.label} (${binding.sourceName})` : meta.label,
        specification: `${input.unitName} · ${input.width}×${input.height}×${input.depth} ${input.dimUnit}`,
        unit: 'Sft',
        quantity: Number(qty.toFixed(2)),
        rate: Math.max(0, binding.unitRate || 0),
        libraryRateAtLink: binding.unitRate || undefined,
        customFields: {},
      });
    }

    for (const acc of resolvedAccessories) {
      if (!acc.enabled || acc.qty <= 0) continue;
      rows.push({
        id: generateUid('row'),
        resourceType: 'material',
        linkedLibraryId: acc.linkedSourceType === 'material' ? acc.linkedSourceId : undefined,
        linkedLibraryCode: acc.linkedSourceCode,
        description: `Accessory: ${acc.name}`,
        specification: input.unitName,
        unit: acc.unit,
        quantity: Number(acc.qty.toFixed(2)),
        rate: Math.max(0, acc.unitRate || 0),
        customFields: {},
      });
    }

    const record: RateAnalysisRecord = {
      id: generateUid('ra'),
      analysisCode: generateNextCode(
        analyses.map((a) => a.analysisCode),
        'RA'
      ),
      itemDescription: `${input.unitName} (${input.width}×${input.height}×${input.depth} ${input.dimUnit})`,
      specification: `Auto cutting schedule (${input.sheetWidthMm}×${input.sheetHeightMm}mm) · ${input.verticals}V/${result.bays} bays · ${result.totalShelves} shelves · ${input.drawerCount} drawer(s) (${input.drawerStyle}) · ${input.shutterType} · Base: ${result.totalBaseMaterial.grossSft} Sft (${result.totalBaseMaterial.sheets} sht) · Int: ${result.internalFinish.grossSft} Sft · Ext: ${result.externalFinish.grossSft} Sft`,
      projectName: '',
      projectLocation: '',
      unit: 'Sft',
      analysisQuantity: Number(result.frontElevationSft.toFixed(2)),
      analysisDate: todayIsoDate(),
      revisionNumber: 'R0',
      preparedBy: settings.defaultPreparedBy || '',
      status: 'Draft',
      remarks: `Generated from Carpentry Calculator (${input.unitCount} unit(s)). Edge banding: ${result.edgeBandingRft} Rft.`,
      rows,
      markups: (settings.defaultMarkups || DEFAULT_MARKUP_RULES).map((m) => ({ ...m })),
      revisions: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await saveAnalysis(record, true);
    pushToast(`Saved carpentry takeoff as ${record.analysisCode}.`);
    setRoute('builder', record.id);
  };

  // Filtered picker lists
  const q = pickerQuery.trim().toLowerCase();
  const filteredAnalyses = analyses.filter(
    (a) =>
      !q ||
      a.analysisCode.toLowerCase().includes(q) ||
      a.itemDescription.toLowerCase().includes(q)
  );
  const filteredMaterials = materials.filter(
    (m) =>
      !q ||
      m.materialCode.toLowerCase().includes(q) ||
      m.name.toLowerCase().includes(q) ||
      m.category.toLowerCase().includes(q)
  );
  const filteredLabour = labour.filter(
    (l) =>
      !q ||
      l.labourCode.toLowerCase().includes(q) ||
      l.description.toLowerCase().includes(q) ||
      l.trade.toLowerCase().includes(q)
  );

  // CAD Front Elevation geometry
  const svgW = 520;
  const svgH = 290;
  const padL = 56;
  const padR = 44;
  const padT = 32;
  const padB = 46;
  const availW = svgW - padL - padR;
  const availH = svgH - padT - padB;
  const safeW = Math.max(0.1, result.widthFt);
  const safeH = Math.max(0.1, result.heightFt);
  const scale = Math.min(availW / safeW, availH / safeH);
  const drawW = safeW * scale;
  const drawH = safeH * scale;
  const x0 = padL + (availW - drawW) / 2;
  const y0 = padT + (availH - drawH) / 2;
  const skirtPx = Math.min(result.skirtingFt * scale, drawH * 0.35);
  const loftPx = input.includeLoft ? Math.min(result.loftFt * scale, (drawH - skirtPx) * 0.45) : 0;
  const bodyH = Math.max(0, drawH - skirtPx - loftPx);
  const bodyY = y0 + loftPx;
  const thkPx = Math.max(2, Math.min(5, (input.boardThicknessMm / 304.8) * scale));
  const bayCount = Math.max(1, result.bays);
  const innerX = x0 + (input.includeSides ? thkPx : 0);
  const innerW = Math.max(0, drawW - (input.includeSides ? 2 * thkPx : 0));
  const innerY = bodyY + (input.includeTopBottom ? thkPx : 0);
  const innerH = Math.max(0, bodyH - (input.includeTopBottom ? 2 * thkPx : 0));
  const dividerCount = Math.max(0, Math.floor(input.verticals || 0));
  const bayPx = (innerW - dividerCount * thkPx) / bayCount;

  const drawerCount = Math.max(0, Math.floor(input.drawerCount || 0));
  const drawerRowsPerBay = drawerCount > 0 ? Math.ceil(drawerCount / bayCount) : 0;
  const drawerRowH =
    drawerCount > 0
      ? Math.min(bodyH * 0.85, Math.max(10, toFeet(input.drawerHeight, input.dimUnit) * scale))
      : 0;
  const extDrawerStackPx =
    drawerCount > 0 && input.drawerPlacement === 'external'
      ? Math.min(bodyH, drawerRowsPerBay * drawerRowH)
      : 0;
  const upperShutterH = Math.max(0, bodyH - extDrawerStackPx);

  const shelvesPerBayList = (() => {
    if (input.horizontalsMode === 'per_bay') {
      const n = Math.max(0, Math.floor(input.horizontals || 0));
      return Array.from({ length: bayCount }, () => n);
    }
    const tot = Math.max(0, Math.floor(input.horizontals || 0));
    const base = Math.floor(tot / bayCount);
    const rem = tot % bayCount;
    return Array.from({ length: bayCount }, (_, i) => base + (i < rem ? 1 : 0));
  })();

  // Cutting Schedule selected sheet
  const currentSchedule = result.schedules[scheduleGroup];
  const clampedSheetIdx = Math.min(
    activeSheetIdx,
    Math.max(0, currentSchedule.sheets.length - 1)
  );
  const activeSheet = currentSchedule.sheets[clampedSheetIdx];

  const activeAuditLines =
    auditTab === 'base'
      ? result.baseLines
      : auditTab === 'internal'
        ? result.internalLines
        : result.externalLines;

  const visiblePresets = UNIT_PRESETS.filter((p) => p.category === presetCat);

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 lg:flex-row lg:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Carpentry Storage Calculator
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Wardrobes, kitchen units, drawers, hardware accessories, and automatic cutting-schedule wastage based on real sheet nesting.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setInput(DEFAULT_INPUT);
              setSlots(INITIAL_SLOTS);
              setAccessories(createDefaultAccessories('wardrobe'));
              setActiveSheetIdx(0);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={handleSaveAsRateAnalysis}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <BookmarkPlus className="h-3.5 w-3.5 text-teal-700" />
            Save as Rate Analysis
          </button>
          <button
            type="button"
            onClick={handleSendToBom}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-teal-700 px-3.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            Send to BOM Generator
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Organized Wardrobe / Kitchen / Storage Preset Library */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
            {(
              [
                { id: 'wardrobe', label: 'Wardrobes (8)' },
                { id: 'kitchen', label: 'Kitchen Units (9)' },
                { id: 'storage', label: 'Storage & Misc (3)' },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setPresetCat(cat.id)}
                className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  presetCat === cat.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-slate-500">
            Click a combination to pre-fill dimensions, loft, drawers, and accessories
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {visiblePresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(preset)}
              className="rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2 text-left transition-colors hover:border-teal-600 hover:bg-teal-50/50"
            >
              <div className="text-xs font-semibold text-slate-900 truncate">{preset.label}</div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500 truncate">
                {preset.subtitle}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        {/* LEFT COLUMN: Inputs */}
        <div className="space-y-4 xl:col-span-5">
          {/* 1. Dimensions */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                1. Dimensions & Unit
              </h2>
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
                {(['mm', 'ft', 'in'] as DimUnit[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => handleUnitChange(u)}
                    className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium uppercase ${
                      input.dimUnit === u
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <label className="col-span-2 block">
                <span className="text-[11px] font-medium text-slate-600">Unit Name</span>
                <input
                  type="text"
                  value={input.unitName}
                  onChange={(e) => setInput((p) => ({ ...p, unitName: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-xs font-medium focus:border-teal-600 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Nos (Count)</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={input.unitCount}
                  onChange={(e) =>
                    setInput((p) => ({
                      ...p,
                      unitCount: Math.max(1, parseInt(e.target.value, 10) || 1),
                    }))
                  }
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Width ({input.dimUnit})</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={input.width}
                  onChange={(e) =>
                    setInput((p) => ({ ...p, width: Math.max(0, parseFloat(e.target.value) || 0) }))
                  }
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs font-semibold tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Height ({input.dimUnit})</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={input.height}
                  onChange={(e) =>
                    setInput((p) => ({ ...p, height: Math.max(0, parseFloat(e.target.value) || 0) }))
                  }
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs font-semibold tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Depth ({input.dimUnit})</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={input.depth}
                  onChange={(e) =>
                    setInput((p) => ({ ...p, depth: Math.max(0, parseFloat(e.target.value) || 0) }))
                  }
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs font-semibold tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Board Thk (mm)</span>
                <input
                  type="number"
                  min={6}
                  max={50}
                  value={input.boardThicknessMm}
                  onChange={(e) =>
                    setInput((p) => ({
                      ...p,
                      boardThicknessMm: Math.max(6, parseFloat(e.target.value) || 18),
                    }))
                  }
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Skirting ({input.dimUnit})</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={input.skirtingHeight}
                  onChange={(e) =>
                    setInput((p) => ({
                      ...p,
                      skirtingHeight: Math.max(0, parseFloat(e.target.value) || 0),
                    }))
                  }
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
              <div className="space-y-1">
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                  <input
                    type="checkbox"
                    checked={input.includeLoft}
                    onChange={(e) => setInput((p) => ({ ...p, includeLoft: e.target.checked }))}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                  />
                  Loft ({input.dimUnit})
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  disabled={!input.includeLoft}
                  value={input.loftHeight}
                  onChange={(e) =>
                    setInput((p) => ({
                      ...p,
                      loftHeight: Math.max(0, parseFloat(e.target.value) || 0),
                    }))
                  }
                  className="h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums disabled:bg-slate-100 disabled:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* 2. Structure & Shutters */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
              2. Verticals, Shelves, Drawers & Shutters
            </h2>

            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Verticals (Div.)</span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={input.verticals}
                  onChange={(e) =>
                    setInput((p) => ({
                      ...p,
                      verticals: Math.max(0, parseInt(e.target.value, 10) || 0),
                    }))
                  }
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs font-semibold tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Shelf Mode</span>
                <select
                  value={input.horizontalsMode}
                  onChange={(e) =>
                    setInput((p) => ({
                      ...p,
                      horizontalsMode: e.target.value as 'per_bay' | 'total',
                    }))
                  }
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus:border-teal-600 focus:outline-none"
                >
                  <option value="per_bay">Per Bay</option>
                  <option value="total">Total Shelves</option>
                </select>
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Shelf Count</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={input.horizontals}
                  onChange={(e) =>
                    setInput((p) => ({
                      ...p,
                      horizontals: Math.max(0, parseInt(e.target.value, 10) || 0),
                    }))
                  }
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs font-semibold tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
            </div>

            {/* Drawers Block */}
            <div className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50/70 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                Drawers Configuration
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <label className="block">
                  <span className="text-[11px] text-slate-600">Drawer Count</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={input.drawerCount}
                    onChange={(e) =>
                      setInput((p) => ({
                        ...p,
                        drawerCount: Math.max(0, parseInt(e.target.value, 10) || 0),
                      }))
                    }
                    className="mt-1 h-8 w-full rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs font-semibold tabular-nums focus:border-teal-600 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-600">Height ({input.dimUnit})</span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    disabled={input.drawerCount === 0}
                    value={input.drawerHeight}
                    onChange={(e) =>
                      setInput((p) => ({
                        ...p,
                        drawerHeight: Math.max(0, parseFloat(e.target.value) || 0),
                      }))
                    }
                    className="mt-1 h-8 w-full rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs tabular-nums disabled:bg-slate-100 focus:border-teal-600 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-600">Depth %</span>
                  <input
                    type="number"
                    min={40}
                    max={100}
                    disabled={input.drawerCount === 0}
                    value={input.drawerDepthPct}
                    onChange={(e) =>
                      setInput((p) => ({
                        ...p,
                        drawerDepthPct: Math.max(40, Math.min(100, parseFloat(e.target.value) || 85)),
                      }))
                    }
                    className="mt-1 h-8 w-full rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs tabular-nums disabled:bg-slate-100 focus:border-teal-600 focus:outline-none"
                  />
                </label>
              </div>
              {input.drawerCount > 0 && (
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="text-[11px] text-slate-600">Construction</span>
                    <select
                      value={input.drawerStyle}
                      onChange={(e) =>
                        setInput((p) => ({ ...p, drawerStyle: e.target.value as DrawerStyle }))
                      }
                      className="mt-1 h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs focus:border-teal-600 focus:outline-none"
                    >
                      <option value="ply_box">Ply Box (Sides+Back+Btm)</option>
                      <option value="tandem_box">Tandem Box (Steel Sides)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-600">Placement</span>
                    <select
                      value={input.drawerPlacement}
                      onChange={(e) =>
                        setInput((p) => ({
                          ...p,
                          drawerPlacement: e.target.value as DrawerPlacement,
                        }))
                      }
                      className="mt-1 h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs focus:border-teal-600 focus:outline-none"
                    >
                      <option value="internal">Internal (Behind Shutters)</option>
                      <option value="external">External (Exposed Fronts)</option>
                    </select>
                  </label>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Shutter Type</span>
                <select
                  value={input.shutterType}
                  onChange={(e) =>
                    setInput((p) => ({ ...p, shutterType: e.target.value as ShutterType }))
                  }
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus:border-teal-600 focus:outline-none"
                >
                  <option value="hinged">Hinged Shutters</option>
                  <option value="sliding">Sliding Shutters</option>
                  <option value="flap_up">Flap-Up Lift Shutter</option>
                  <option value="none">Open (No Shutters)</option>
                </select>
              </label>
              {input.shutterType === 'sliding' && (
                <label className="block">
                  <span className="text-[11px] font-medium text-slate-600">Sliding Overlap %</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={0.5}
                    value={input.slidingOverlapPct}
                    onChange={(e) =>
                      setInput((p) => ({
                        ...p,
                        slidingOverlapPct: Math.max(0, parseFloat(e.target.value) || 0),
                      }))
                    }
                    className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
                  />
                </label>
              )}
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-slate-100 pt-3 text-xs">
              <div className="col-span-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Carcass Panels & Exposed Faces
              </div>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={input.includeSides}
                  onChange={(e) => setInput((p) => ({ ...p, includeSides: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                Left & Right Sides
              </label>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={input.exposeLeftSide}
                  onChange={(e) => setInput((p) => ({ ...p, exposeLeftSide: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                Expose Left Side
              </label>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={input.includeTopBottom}
                  onChange={(e) => setInput((p) => ({ ...p, includeTopBottom: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                Top & Bottom
              </label>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={input.exposeRightSide}
                  onChange={(e) => setInput((p) => ({ ...p, exposeRightSide: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                Expose Right Side
              </label>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={input.includeBackPanel}
                  onChange={(e) => setInput((p) => ({ ...p, includeBackPanel: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                Back Panel
              </label>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={input.exposeTop}
                  onChange={(e) => setInput((p) => ({ ...p, exposeTop: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                Expose Top
              </label>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={input.exposeBack}
                  onChange={(e) => setInput((p) => ({ ...p, exposeBack: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                Expose Back
              </label>
            </div>
          </div>

          {/* 3. Sheet Size & Automatic Cutting Schedule Wastage */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-700">
                <Scissors className="h-3.5 w-3.5 text-teal-700" />
                3. Sheet Size & Auto Wastage
              </h2>
              <label className="flex items-center gap-1.5 text-xs font-medium text-teal-800">
                <input
                  type="checkbox"
                  checked={input.autoWastage}
                  onChange={(e) => setInput((p) => ({ ...p, autoWastage: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                Auto from Schedule
              </label>
            </div>

            <label className="block">
              <span className="text-[11px] font-medium text-slate-600">Standard Sheet Preset</span>
              <select
                value={activeSheetPresetId}
                onChange={(e) => handleSheetPresetChange(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs focus:border-teal-600 focus:outline-none"
              >
                {SHEET_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
                <option value="custom">Custom Sheet Size</option>
              </select>
            </label>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="block">
                <span className="text-[10px] font-medium text-slate-600">Sheet W (mm)</span>
                <input
                  type="number"
                  min={300}
                  value={input.sheetWidthMm}
                  onChange={(e) =>
                    setInput((p) => ({
                      ...p,
                      sheetWidthMm: Math.max(300, parseFloat(e.target.value) || 2440),
                    }))
                  }
                  className="mt-1 h-8 w-full rounded border border-slate-300 px-2 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-medium text-slate-600">Sheet H (mm)</span>
                <input
                  type="number"
                  min={300}
                  value={input.sheetHeightMm}
                  onChange={(e) =>
                    setInput((p) => ({
                      ...p,
                      sheetHeightMm: Math.max(300, parseFloat(e.target.value) || 1220),
                    }))
                  }
                  className="mt-1 h-8 w-full rounded border border-slate-300 px-2 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-medium text-slate-600">Kerf (mm)</span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={input.kerfMm}
                  onChange={(e) =>
                    setInput((p) => ({ ...p, kerfMm: Math.max(0, parseFloat(e.target.value) || 0) }))
                  }
                  className="mt-1 h-8 w-full rounded border border-slate-300 px-2 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-medium text-slate-600">Trim (mm)</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={input.trimMm}
                  onChange={(e) =>
                    setInput((p) => ({ ...p, trimMm: Math.max(0, parseFloat(e.target.value) || 0) }))
                  }
                  className="mt-1 h-8 w-full rounded border border-slate-300 px-2 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </label>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={input.allowRotation}
                onChange={(e) => setInput((p) => ({ ...p, allowRotation: e.target.checked }))}
                className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
              />
              Allow 90° piece rotation (uncheck for wood-grain direction lock)
            </label>

            {input.autoWastage ? (
              <div className="grid grid-cols-2 gap-2 rounded-md border border-teal-200/80 bg-teal-50/40 p-2.5 text-[11px] sm:grid-cols-3">
                {(['baseCarcass', 'backPanel', 'shuttersCore', 'internalFinish', 'externalFinish'] as ScheduleGroupKey[]).map(
                  (gk) => {
                    const sch = result.schedules[gk];
                    return (
                      <div key={gk}>
                        <div className="text-slate-500">{SCHEDULE_GROUP_LABELS[gk]}</div>
                        <div className="font-mono font-semibold tabular-nums text-slate-900">
                          {sch.sheetsRequired > 0 ? `${sch.autoWastagePct}% · ${sch.sheetsRequired} sht` : '—'}
                        </div>
                      </div>
                    );
                  }
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {(
                  [
                    { key: 'baseWastagePct', label: 'Base %' },
                    { key: 'backWastagePct', label: 'Back %' },
                    { key: 'shutterWastagePct', label: 'Shutters %' },
                    { key: 'internalWastagePct', label: 'Internal %' },
                    { key: 'externalWastagePct', label: 'External %' },
                  ] as const
                ).map((w) => (
                  <label key={w.key} className="block">
                    <span className="text-[11px] text-slate-600">{w.label}</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={input[w.key]}
                      onChange={(e) =>
                        setInput((p) => ({
                          ...p,
                          [w.key]: Math.max(0, parseFloat(e.target.value) || 0),
                        }))
                      }
                      className="mt-1 h-8 w-full rounded border border-slate-300 px-2 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Elevation + Takeoff + Costing + Accessories + Cutting Schedule */}
        <div className="space-y-4 xl:col-span-7">
          {/* Front Elevation SVG */}
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                Front Elevation Preview
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500">
                {result.widthFt.toFixed(2)}' W × {result.heightFt.toFixed(2)}' H × {result.depthFt.toFixed(2)}' D · {result.bays} bay(s) · {drawerCount} drawer(s)
              </div>
            </div>
            <div className="overflow-hidden rounded border border-slate-200 bg-slate-50/70">
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="h-auto w-full" role="img" aria-label={input.unitName}>
                <defs>
                  <pattern id="grid20" width="20" height="20" patternUnits="userSpaceOnUse">
                    <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#E2E8F0" strokeWidth="0.6" />
                  </pattern>
                </defs>
                <rect width={svgW} height={svgH} fill="url(#grid20)" />

                {/* Outer Box */}
                <rect x={x0} y={y0} width={drawW} height={loftPx + bodyH} fill="#FFFFFF" stroke="#0F172A" strokeWidth="1.5" />

                {/* Loft divider */}
                {input.includeLoft && loftPx > 0 && (
                  <>
                    <rect x={x0} y={bodyY - thkPx / 2} width={drawW} height={thkPx} fill="#CBD5E1" stroke="#334155" strokeWidth="0.7" />
                    <text x={x0 + drawW / 2} y={y0 + loftPx / 2 + 3} textAnchor="middle" className="fill-slate-500 font-mono text-[9px]">
                      LOFT ({input.loftHeight} {input.dimUnit})
                    </text>
                  </>
                )}

                {/* Top/Bottom & Sides */}
                {input.includeTopBottom && (
                  <>
                    <rect x={x0} y={y0} width={drawW} height={thkPx} fill="#CBD5E1" stroke="#334155" strokeWidth="0.6" />
                    <rect x={x0} y={bodyY + bodyH - thkPx} width={drawW} height={thkPx} fill="#CBD5E1" stroke="#334155" strokeWidth="0.6" />
                  </>
                )}
                {input.includeSides && (
                  <>
                    <rect x={x0} y={y0} width={thkPx} height={loftPx + bodyH} fill={input.exposeLeftSide ? '#99F6E4' : '#CBD5E1'} stroke="#334155" strokeWidth="0.6" />
                    <rect x={x0 + drawW - thkPx} y={y0} width={thkPx} height={loftPx + bodyH} fill={input.exposeRightSide ? '#99F6E4' : '#CBD5E1'} stroke="#334155" strokeWidth="0.6" />
                  </>
                )}

                {/* Bays: Shelves, Verticals, and Drawers */}
                {Array.from({ length: bayCount }).map((_, bIdx) => {
                  const bx = innerX + bIdx * (bayPx + thkPx);
                  const shelves = shelvesPerBayList[bIdx] || 0;
                  const bayDrawerCount =
                    drawerCount > 0
                      ? Math.floor(drawerCount / bayCount) + (bIdx < drawerCount % bayCount ? 1 : 0)
                      : 0;
                  const bayDrStack = Math.min(innerH * 0.9, bayDrawerCount * drawerRowH);
                  const shelfZoneH = Math.max(0, innerH - bayDrStack);

                  return (
                    <g key={bIdx}>
                      {Array.from({ length: shelves }).map((__, sIdx) => {
                        const sy = innerY + ((sIdx + 1) * shelfZoneH) / (shelves + 1) - thkPx / 2;
                        return (
                          <rect key={sIdx} x={bx} y={sy} width={Math.max(0, bayPx)} height={thkPx} fill="#E2E8F0" stroke="#475569" strokeWidth="0.5" />
                        );
                      })}

                      {/* Drawers inside bay */}
                      {Array.from({ length: bayDrawerCount }).map((__, dIdx) => {
                        const dh = bayDrStack / bayDrawerCount;
                        const dy = innerY + innerH - (dIdx + 1) * dh;
                        const isExt = input.drawerPlacement === 'external';
                        return (
                          <g key={`dr_${dIdx}`}>
                            <rect
                              x={bx + 1}
                              y={dy + 1}
                              width={Math.max(0, bayPx - 2)}
                              height={Math.max(0, dh - 2)}
                              fill={isExt ? '#CCFBF1' : '#F1F5F9'}
                              stroke={isExt ? '#0F766E' : '#64748B'}
                              strokeDasharray={isExt ? undefined : '3 2'}
                              strokeWidth="0.9"
                            />
                            <line
                              x1={bx + bayPx * 0.36}
                              y1={dy + dh / 2}
                              x2={bx + bayPx * 0.64}
                              y2={dy + dh / 2}
                              stroke={isExt ? '#0F766E' : '#64748B'}
                              strokeWidth="1.5"
                              strokeLinecap="round"
                            />
                          </g>
                        );
                      })}

                      {bIdx < dividerCount && (
                        <rect x={bx + bayPx} y={innerY} width={thkPx} height={innerH} fill="#CBD5E1" stroke="#334155" strokeWidth="0.6" />
                      )}
                    </g>
                  );
                })}

                {/* Shutters indicator on upper body height */}
                {input.shutterType === 'hinged' && upperShutterH > 8 && (
                  <g stroke="#0F766E" strokeWidth="0.8" strokeDasharray="4 3" opacity="0.5">
                    {Array.from({ length: Math.max(1, Math.min(8, Math.ceil(result.widthFt / 1.75))) }).map((_, i, arr) => {
                      const dw = drawW / arr.length;
                      const dx = x0 + i * dw;
                      const flip = i % 2 === 1;
                      return (
                        <polyline
                          key={i}
                          fill="none"
                          points={
                            flip
                              ? `${dx + dw},${bodyY} ${dx},${bodyY + upperShutterH / 2} ${dx + dw},${bodyY + upperShutterH}`
                              : `${dx},${bodyY} ${dx + dw},${bodyY + upperShutterH / 2} ${dx},${bodyY + upperShutterH}`
                          }
                        />
                      );
                    })}
                  </g>
                )}

                {input.shutterType === 'flap_up' && upperShutterH > 8 && (
                  <polyline
                    fill="none"
                    stroke="#0F766E"
                    strokeWidth="0.9"
                    strokeDasharray="4 3"
                    opacity="0.7"
                    points={`${x0},${bodyY + upperShutterH} ${x0 + drawW / 2},${bodyY} ${x0 + drawW},${bodyY + upperShutterH}`}
                  />
                )}

                {input.shutterType === 'sliding' && upperShutterH > 8 && (
                  <g stroke="#0F766E" strokeWidth="0.9" strokeDasharray="5 3" opacity="0.65">
                    <line x1={x0 + drawW / 2} y1={bodyY} x2={x0 + drawW / 2} y2={bodyY + upperShutterH} />
                    <text x={x0 + drawW * 0.25} y={bodyY + 18} textAnchor="middle" className="fill-teal-700 font-mono text-[9px]">
                      SLIDE →
                    </text>
                    <text x={x0 + drawW * 0.75} y={bodyY + 18} textAnchor="middle" className="fill-teal-700 font-mono text-[9px]">
                      ← SLIDE
                    </text>
                  </g>
                )}

                {/* Skirting */}
                {skirtPx > 0 && (
                  <rect x={x0} y={y0 + loftPx + bodyH} width={drawW} height={skirtPx} fill="#334155" stroke="#0F172A" strokeWidth="1" />
                )}

                {/* Overall Dimension lines */}
                <g className="fill-slate-700 stroke-slate-500">
                  <line x1={x0} y1={y0 + drawH + 18} x2={x0 + drawW} y2={y0 + drawH + 18} strokeWidth="0.9" />
                  <line x1={x0} y1={y0 + drawH + 12} x2={x0} y2={y0 + drawH + 24} strokeWidth="0.9" />
                  <line x1={x0 + drawW} y1={y0 + drawH + 12} x2={x0 + drawW} y2={y0 + drawH + 24} strokeWidth="0.9" />
                  <text x={x0 + drawW / 2} y={y0 + drawH + 33} textAnchor="middle" stroke="none" className="font-mono text-[11px] font-semibold">
                    W: {input.width} {input.dimUnit} ({result.widthFt.toFixed(2)}')
                  </text>
                </g>
                <g className="fill-slate-700 stroke-slate-500">
                  <line x1={x0 - 18} y1={y0} x2={x0 - 18} y2={y0 + drawH} strokeWidth="0.9" />
                  <line x1={x0 - 24} y1={y0} x2={x0 - 12} y2={y0} strokeWidth="0.9" />
                  <line x1={x0 - 24} y1={y0 + drawH} x2={x0 - 12} y2={y0 + drawH} strokeWidth="0.9" />
                  <text
                    x={x0 - 26}
                    y={y0 + drawH / 2}
                    textAnchor="middle"
                    stroke="none"
                    transform={`rotate(-90 ${x0 - 26} ${y0 + drawH / 2})`}
                    className="font-mono text-[11px] font-semibold"
                  >
                    H: {input.height} {input.dimUnit}
                  </text>
                </g>
                <text x={x0 + drawW / 2} y={y0 - 10} textAnchor="middle" className="fill-slate-500 font-mono text-[10px]">
                  Depth: {input.depth} {input.dimUnit} · Sheet: {input.sheetWidthMm}×{input.sheetHeightMm}mm · Edge Banding: {formatNumber(result.edgeBandingRft, 1)} Rft
                </text>
              </svg>
            </div>
          </div>

          {/* Primary Quantities Summary */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Base Material Needed
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {formatNumber(result.totalBaseMaterial.grossSft, 1)}{' '}
                <span className="text-xs font-medium text-slate-500">Sft</span>
              </div>
              <div className="mt-1 space-y-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                <div>Net: {formatNumber(result.totalBaseMaterial.netSft, 1)} · Waste: {result.totalBaseMaterial.appliedWastagePct}%</div>
                <div className="font-semibold text-teal-700">
                  {result.totalBaseMaterial.sheets} sheet(s) total (incl. drawers/back)
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Internal Finish Qty
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {formatNumber(result.internalFinish.grossSft, 1)}{' '}
                <span className="text-xs font-medium text-slate-500">Sft</span>
              </div>
              <div className="mt-1 space-y-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                <div>Net: {formatNumber(result.internalFinish.netSft, 1)} · Waste: {result.internalFinish.appliedWastagePct}%</div>
                <div className="font-semibold text-teal-700">
                  {result.internalFinish.sheets} sheet(s)
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                External Finish Qty
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {formatNumber(result.externalFinish.grossSft, 1)}{' '}
                <span className="text-xs font-medium text-slate-500">Sft</span>
              </div>
              <div className="mt-1 space-y-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                <div>Net: {formatNumber(result.externalFinish.netSft, 1)} · Waste: {result.externalFinish.appliedWastagePct}%</div>
                <div className="font-semibold text-teal-700">
                  {result.externalFinish.sheets} sheet(s)
                </div>
              </div>
            </div>
          </div>

          {/* Cutting Schedule & Audit Tabs */}
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                {auditTab === 'cutting' ? (
                  <Scissors className="h-3.5 w-3.5 text-teal-700" />
                ) : (
                  <Layers className="h-3.5 w-3.5 text-teal-700" />
                )}
                Cutting Schedule & Area Audit
              </div>
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
                {(
                  [
                    { id: 'cutting', label: 'Cutting Schedule' },
                    { id: 'base', label: `Base (${result.baseLines.length})` },
                    { id: 'internal', label: `Internal (${result.internalLines.length})` },
                    { id: 'external', label: `External (${result.externalLines.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setAuditTab(t.id)}
                    className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                      auditTab === t.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {auditTab === 'cutting' ? (
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['baseCarcass', 'backPanel', 'shuttersCore', 'internalFinish', 'externalFinish'] as ScheduleGroupKey[]).map(
                      (gk) => {
                        const sch = result.schedules[gk];
                        return (
                          <button
                            key={gk}
                            type="button"
                            onClick={() => {
                              setScheduleGroup(gk);
                              setActiveSheetIdx(0);
                            }}
                            className={`rounded border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                              scheduleGroup === gk
                                ? 'border-teal-700 bg-teal-700 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-teal-600'
                            }`}
                          >
                            {SCHEDULE_GROUP_LABELS[gk]} ({sch.sheetsRequired})
                          </button>
                        );
                      }
                    )}
                  </div>
                  <div className="font-mono text-[11px] tabular-nums text-slate-600">
                    Util: <span className="font-semibold text-teal-800">{currentSchedule.utilizationPct}%</span> · Waste:{' '}
                    <span className="font-semibold text-amber-700">{currentSchedule.autoWastagePct}%</span> ({currentSchedule.wasteAreaSft} Sft)
                  </div>
                </div>

                {currentSchedule.oversizePieces.length > 0 && (
                  <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <div>
                      <span className="font-semibold">Oversize piece(s) exceed sheet dimensions:</span>{' '}
                      {currentSchedule.oversizePieces
                        .map((o) => `${o.label} (${Math.round(o.widthMm)}×${Math.round(o.heightMm)}mm)`)
                        .join(', ')}
                      . Increase sheet size or split unit.
                    </div>
                  </div>
                )}

                {activeSheet ? (
                  <div className="space-y-2.5">
                    {currentSchedule.sheets.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {currentSchedule.sheets.map((s, idx) => (
                          <button
                            key={s.sheetIndex}
                            type="button"
                            onClick={() => setActiveSheetIdx(idx)}
                            className={`rounded border px-2.5 py-0.5 font-mono text-[11px] ${
                              clampedSheetIdx === idx
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            Sheet {s.sheetIndex} ({s.utilizationPct}%)
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="overflow-hidden rounded border border-slate-200 bg-slate-100 p-2">
                      <svg
                        viewBox={`-20 -20 ${activeSheet.widthMm + 40} ${activeSheet.heightMm + 40}`}
                        className="h-auto max-h-64 w-full"
                        role="img"
                        aria-label={`Cutting layout sheet ${activeSheet.sheetIndex}`}
                      >
                        {/* Raw sheet */}
                        <rect
                          x={0}
                          y={0}
                          width={activeSheet.widthMm}
                          height={activeSheet.heightMm}
                          fill="#FEF2F2"
                          stroke="#0F172A"
                          strokeWidth="12"
                        />
                        {/* Usable trimmed area */}
                        <rect
                          x={activeSheet.trimMm}
                          y={activeSheet.trimMm}
                          width={activeSheet.widthMm - 2 * activeSheet.trimMm}
                          height={activeSheet.heightMm - 2 * activeSheet.trimMm}
                          fill="#FFFFFF"
                          stroke="#94A3B8"
                          strokeDasharray="18 12"
                          strokeWidth="6"
                        />
                        {activeSheet.placements.map((p, i) => {
                          const fill = PIECE_FILLS[i % PIECE_FILLS.length];
                          const showText = p.wMm > 140 && p.hMm > 90;
                          return (
                            <g key={i}>
                              <rect
                                x={p.xMm}
                                y={p.yMm}
                                width={p.wMm}
                                height={p.hMm}
                                fill={fill}
                                stroke="#0F766E"
                                strokeWidth="8"
                              />
                              {showText && (
                                <text
                                  x={p.xMm + p.wMm / 2}
                                  y={p.yMm + p.hMm / 2}
                                  textAnchor="middle"
                                  dominantBaseline="middle"
                                  className="fill-slate-900 font-mono"
                                  fontSize={Math.max(36, Math.min(82, Math.min(p.wMm, p.hMm) * 0.17))}
                                >
                                  {Math.round(p.wMm)}×{Math.round(p.hMm)}{p.rotated ? ' R' : ''}
                                </text>
                              )}
                            </g>
                          );
                        })}
                      </svg>
                    </div>

                    {/* Compact Cut List Table */}
                    <div className="max-h-44 overflow-y-auto rounded border border-slate-200">
                      <table className="w-full border-collapse text-left text-[11px]">
                        <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="px-3 py-1.5">Part</th>
                            <th className="px-3 py-1.5 text-right">W × H (mm)</th>
                            <th className="px-3 py-1.5 text-right">Qty</th>
                            <th className="px-3 py-1.5 text-right">Area (Sft)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {currentSchedule.cutList.map((row, idx) => (
                            <tr key={idx}>
                              <td className="px-3 py-1.5 text-slate-800">{row.label}</td>
                              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-600">
                                {Math.round(row.widthMm)} × {Math.round(row.heightMm)}
                              </td>
                              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900">
                                {row.qty}
                              </td>
                              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900">
                                {formatNumber(row.areaSft, 2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="rounded border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
                    No cut pieces required for {SCHEDULE_GROUP_LABELS[scheduleGroup]}.
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-2">Panel / Surface</th>
                      <th className="px-4 py-2">Formula</th>
                      <th className="w-28 px-4 py-2 text-right">Net Area (Sft)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeAuditLines.map((line, idx) => (
                      <tr key={idx}>
                        <td className="px-4 py-2 text-slate-800">{line.label}</td>
                        <td className="px-4 py-2 font-mono text-[11px] text-slate-500">{line.formula}</td>
                        <td className="px-4 py-2 text-right font-mono font-medium tabular-nums text-slate-900">
                          {formatNumber(line.areaSft, 2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Accessories & Hardware Table */}
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-800">
                  Accessories & Hardware Takeoff
                </h2>
                <p className="text-[11px] text-slate-500">
                  Hinges, drawer channels, handles, wardrobe rods & kitchen fittings auto-sync with dimensions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddAccOpen(true)}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Plus className="h-3 w-3" />
                Add Accessory
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="w-8 px-3 py-2 text-center">Use</th>
                    <th className="px-3 py-2">Accessory / Hardware</th>
                    <th className="w-16 px-3 py-2">Unit</th>
                    <th className="w-20 px-3 py-2 text-right">Qty</th>
                    <th className="w-24 px-3 py-2 text-right">Rate</th>
                    <th className="w-24 px-3 py-2 text-right">Amount</th>
                    <th className="w-16 px-3 py-2 text-right">Link</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {resolvedAccessories.map((acc) => {
                    const isAuto = Boolean(acc.autoSource);
                    const amt = acc.enabled ? acc.qty * acc.unitRate : 0;
                    return (
                      <tr key={acc.id} className={acc.enabled ? 'bg-white' : 'bg-slate-50/60 opacity-60'}>
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={acc.enabled}
                            onChange={(e) =>
                              setAccessories((prev) =>
                                prev.map((x) =>
                                  x.id === acc.id ? { ...x, enabled: e.target.checked } : x
                                )
                              )
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <span className="font-medium text-slate-900">{acc.name}</span>
                          {isAuto && (
                            <span className="ml-1.5 font-mono text-[10px] text-teal-700">auto</span>
                          )}
                          {acc.linkedSourceCode && (
                            <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                              {acc.linkedSourceCode}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">{acc.unit}</td>
                        <td className="px-3 py-2 text-right">
                          {isAuto ? (
                            <span className="font-mono font-semibold tabular-nums text-slate-900">
                              {formatNumber(acc.qty, acc.unit === 'Rft' ? 1 : 0)}
                            </span>
                          ) : (
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={acc.qty}
                              onChange={(e) =>
                                setAccessories((prev) =>
                                  prev.map((x) =>
                                    x.id === acc.id
                                      ? { ...x, qty: Math.max(0, parseFloat(e.target.value) || 0) }
                                      : x
                                  )
                                )
                              }
                              className="w-16 rounded border border-slate-200 px-1.5 py-0.5 text-right font-mono tabular-nums"
                            />
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={acc.unitRate}
                            onChange={(e) =>
                              setAccessories((prev) =>
                                prev.map((x) =>
                                  x.id === acc.id
                                    ? { ...x, unitRate: Math.max(0, parseFloat(e.target.value) || 0) }
                                    : x
                                )
                              )
                            }
                            className="w-20 rounded border border-slate-200 px-1.5 py-0.5 text-right font-mono tabular-nums"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-medium tabular-nums text-slate-900">
                          {formatCurrency(amt, settings)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openPickerForAccessory(acc.id)}
                              title="Pick rate from Library / RA"
                              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-teal-700"
                            >
                              <Link2 className="h-3.5 w-3.5" />
                            </button>
                            {!isAuto && (
                              <button
                                type="button"
                                onClick={() =>
                                  setAccessories((prev) => prev.filter((x) => x.id !== acc.id))
                                }
                                title="Remove accessory"
                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50 font-semibold">
                    <td colSpan={5} className="px-3 py-2 text-right text-[11px] uppercase tracking-wider text-slate-600">
                      Accessories & Hardware Subtotal
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                      {formatCurrency(accessoriesTotal, settings)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Cost Estimation Table linking Existing Rate Analyses */}
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-800">
                  Import Existing Rate Analysis & Total Cost
                </h2>
              </div>
              <div className="text-right">
                <span className="mr-2 text-[11px] uppercase tracking-wider text-slate-500">
                  Rate / Sft Front:
                </span>
                <span className="font-mono text-sm font-bold tabular-nums text-teal-700">
                  {formatCurrency(ratePerFrontSft, settings)}
                </span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="px-3 py-2">Component</th>
                    <th className="px-3 py-2">Linked Source</th>
                    <th className="w-24 px-3 py-2 text-right">Qty (Sft)</th>
                    <th className="w-24 px-3 py-2 text-right">Rate / Sft</th>
                    <th className="w-28 px-3 py-2 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {SLOT_META.map((meta) => {
                    const qty = slotQuantities[meta.key];
                    const binding = slots[meta.key];
                    const isLinked = binding.sourceType !== 'manual';
                    return (
                      <tr key={meta.key} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2 font-medium text-slate-900">{meta.label}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openPickerForSlot(meta.key)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-teal-600 hover:text-teal-800 whitespace-nowrap"
                            >
                              <Link2 className="h-3 w-3" />
                              {isLinked ? 'Change' : 'Pick RA / Lib'}
                            </button>
                            {isLinked && (
                              <span className="flex items-center gap-1 font-mono text-[10px] text-slate-600">
                                {binding.sourceCode}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSlots((prev) => ({
                                      ...prev,
                                      [meta.key]: {
                                        sourceType: 'manual',
                                        unitRate: prev[meta.key].unitRate,
                                      },
                                    }))
                                  }
                                  className="text-slate-400 hover:text-red-700"
                                >
                                  <Unlink className="h-3 w-3" />
                                </button>
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                          {formatNumber(qty, 1)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={binding.unitRate}
                            onChange={(e) => {
                              const val = Math.max(0, parseFloat(e.target.value) || 0);
                              setSlots((prev) => ({
                                ...prev,
                                [meta.key]: { ...prev[meta.key], unitRate: val },
                              }));
                            }}
                            className="w-20 rounded border border-slate-200 bg-white px-2 py-0.5 text-right font-mono tabular-nums focus:border-teal-600 focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatCurrency(slotTotals.bySlot[meta.key], settings)}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="bg-slate-50/60">
                    <td colSpan={4} className="px-3 py-2 font-medium text-slate-700">
                      Accessories & Hardware Subtotal
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {formatCurrency(accessoriesTotal, settings)}
                    </td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
                    <td colSpan={4} className="px-3 py-2.5 text-right text-xs uppercase tracking-wider text-slate-600">
                      Grand Total Storage Cost ({formatNumber(result.frontElevationSft, 1)} Sft front)
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-sm font-bold tabular-nums text-teal-800">
                      {formatCurrency(slotTotals.grand, settings)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Picker Modal */}
      <Modal
        open={Boolean(pickerTarget)}
        onClose={() => setPickerTarget(null)}
        title="Link Existing Rate Analysis or Library Item"
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
              {(
                [
                  { id: 'analyses', label: `Rate Analyses (${analyses.length})` },
                  { id: 'materials', label: `Materials (${materials.length})` },
                  { id: 'labour', label: `Labour (${labour.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPickerTab(tab.id)}
                  className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                    pickerTab === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search code or name…"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                className="h-9 w-full rounded-md border border-slate-300 bg-white pr-3 pl-9 text-xs focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto rounded-md border border-slate-200">
            {pickerTab === 'analyses' && (
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="w-24 px-3 py-2">Code</th>
                    <th className="px-3 py-2">Description</th>
                    <th className="w-16 px-3 py-2">Unit</th>
                    <th className="w-28 px-3 py-2 text-right">Final Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAnalyses.map((ra) => {
                    const rate = analysisRateMap.get(ra.id) || 0;
                    return (
                      <tr
                        key={ra.id}
                        onClick={() =>
                          applyPickerSelection({
                            sourceType: 'rate_analysis',
                            sourceId: ra.id,
                            sourceCode: ra.analysisCode,
                            sourceName: ra.itemDescription || ra.analysisCode,
                            unitRate: Number(rate.toFixed(settings.decimalPrecision)),
                          })
                        }
                        className="cursor-pointer hover:bg-teal-50/70"
                      >
                        <td className="px-3 py-2 font-mono text-slate-600">{ra.analysisCode}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">{ra.itemDescription}</td>
                        <td className="px-3 py-2 font-mono text-slate-700">{ra.unit}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-teal-800">
                          {formatCurrency(rate, settings)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {pickerTab === 'materials' && (
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="w-24 px-3 py-2">Code</th>
                    <th className="px-3 py-2">Material Name</th>
                    <th className="w-16 px-3 py-2">Unit</th>
                    <th className="w-28 px-3 py-2 text-right">Base Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMaterials.map((m) => (
                    <tr
                      key={m.id}
                      onClick={() =>
                        applyPickerSelection({
                          sourceType: 'material',
                          sourceId: m.id,
                          sourceCode: m.materialCode,
                          sourceName: m.name,
                          unitRate: m.baseRate,
                        })
                      }
                      className="cursor-pointer hover:bg-teal-50/70"
                    >
                      <td className="px-3 py-2 font-mono text-slate-600">{m.materialCode}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">{m.name}</td>
                      <td className="px-3 py-2 font-mono text-slate-700">{m.unit}</td>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-teal-800">
                        {formatCurrency(m.baseRate, settings)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {pickerTab === 'labour' && (
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="w-24 px-3 py-2">Code</th>
                    <th className="px-3 py-2">Labour Description</th>
                    <th className="w-16 px-3 py-2">Unit</th>
                    <th className="w-28 px-3 py-2 text-right">Base Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLabour.map((l) => (
                    <tr
                      key={l.id}
                      onClick={() =>
                        applyPickerSelection({
                          sourceType: 'labour',
                          sourceId: l.id,
                          sourceCode: l.labourCode,
                          sourceName: l.description,
                          unitRate: l.baseRate,
                        })
                      }
                      className="cursor-pointer hover:bg-teal-50/70"
                    >
                      <td className="px-3 py-2 font-mono text-slate-600">{l.labourCode}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">{l.description}</td>
                      <td className="px-3 py-2 font-mono text-slate-700">{l.unit}</td>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-teal-800">
                        {formatCurrency(l.baseRate, settings)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </Modal>

      {/* Add Custom Accessory Modal */}
      <Modal
        open={addAccOpen}
        onClose={() => setAddAccOpen(false)}
        title="Add Custom Accessory / Hardware"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleAddCustomAccessory} className="space-y-4">
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Accessory Name *</span>
            <input
              type="text"
              required
              autoFocus
              placeholder="e.g. Sensor LED Strip + Driver"
              value={newAccName}
              onChange={(e) => setNewAccName(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-slate-300 px-3 text-xs focus:border-teal-600 focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-3 gap-3">
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Unit</span>
              <input
                type="text"
                value={newAccUnit}
                onChange={(e) => setNewAccUnit(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-xs focus:border-teal-600 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Qty</span>
              <input
                type="number"
                min={0}
                step="any"
                value={newAccQty}
                onChange={(e) => setNewAccQty(parseFloat(e.target.value) || 0)}
                className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700">Unit Rate</span>
              <input
                type="number"
                min={0}
                step="any"
                value={newAccRate}
                onChange={(e) => setNewAccRate(parseFloat(e.target.value) || 0)}
                className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAddAccOpen(false)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              Add Accessory
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
