import {
  computeCuttingSchedule,
  CutPieceInput,
  CuttingScheduleResult,
  SheetConfig,
} from './cuttingSchedule';

export type DimUnit = 'mm' | 'ft' | 'in';

export type ShutterType = 'none' | 'hinged' | 'sliding' | 'flap_up';

export type DrawerStyle = 'ply_box' | 'tandem_box';

export type DrawerPlacement = 'external' | 'internal';

export type CarpentryCategory = 'wardrobe' | 'kitchen' | 'storage';

export interface CarpentryAccessoryItem {
  id: string;
  name: string;
  unit: string;
  qty: number;
  unitRate: number;
  enabled: boolean;
  autoSource?: 'hinges' | 'channels' | 'handles' | 'rod_rft' | 'rod_brackets' | 'flap_stays';
  linkedSourceType?: 'manual' | 'material' | 'rate_analysis';
  linkedSourceId?: string;
  linkedSourceCode?: string;
}

export interface CarpentryInput {
  unitName: string;
  category: CarpentryCategory;
  dimUnit: DimUnit;
  width: number;
  height: number;
  depth: number;
  boardThicknessMm: number; // e.g., 18mm
  backThicknessMm: number; // e.g., 6mm or 9mm
  skirtingHeight: number; // same unit as dimUnit (0 if none)
  includeLoft: boolean;
  loftHeight: number; // same unit as dimUnit (top portion of total height when enabled)
  verticals: number; // internal vertical dividers (0 = 1 bay, 2 = 3 bays)
  horizontalsMode: 'per_bay' | 'total';
  horizontals: number; // shelf count per bay OR total across unit
  includeTopBottom: boolean;
  includeSides: boolean;
  includeBackPanel: boolean;
  shutterType: ShutterType;
  slidingOverlapPct: number; // e.g. 5% overlap for sliding doors
  // Drawers
  drawerCount: number;
  drawerHeight: number; // front/box height in dimUnit
  drawerDepthPct: number; // e.g. 85% of carcass depth
  drawerStyle: DrawerStyle;
  drawerPlacement: DrawerPlacement;
  // External exposure toggles
  exposeLeftSide: boolean;
  exposeRightSide: boolean;
  exposeTop: boolean;
  exposeBack: boolean;
  // Sheet size & cutting schedule parameters
  autoWastage: boolean; // When true, wastage % derives from 2D sheet cutting schedule!
  sheetWidthMm: number; // Default 2440 (8 ft)
  sheetHeightMm: number; // Default 1220 (4 ft)
  kerfMm: number; // Default 3 mm saw blade kerf
  trimMm: number; // Default 10 mm perimeter sheet trim
  allowRotation: boolean; // Allow 90° piece rotation (disable for wood-grain lock)
  // Manual fallback wastage % (used only when autoWastage is false)
  baseWastagePct: number;
  internalWastagePct: number;
  externalWastagePct: number;
  backWastagePct: number;
  shutterWastagePct: number;
  // Derived convenience (also kept in sync from sheetWidthMm × sheetHeightMm)
  sheetAreaSft: number;
  // Quantity of identical storage units
  unitCount: number;
}

export interface AreaQuantity {
  netSft: number;
  grossSft: number; // after auto or manual wastage
  grossSqm: number;
  sheets: number;
  appliedWastagePct: number;
}

export interface CarpentryBreakdownLine {
  label: string;
  formula: string;
  areaSft: number; // for single unit
}

export interface AutoAccessoryCounts {
  hinges: number;
  drawerChannels: number;
  handles: number;
  rodRft: number;
  rodBrackets: number;
  flapStays: number;
  doorLeaves: number;
  loftDoorLeaves: number;
  externalDrawerFronts: number;
}

export interface CarpentryResult {
  widthFt: number;
  heightFt: number;
  depthFt: number;
  skirtingFt: number;
  loftFt: number;
  bodyHeightFt: number;
  bays: number;
  bayWidthFt: number;
  totalShelves: number;
  frontElevationSft: number;
  frontElevationSqm: number;
  // Core material quantities (for unitCount units)
  baseCarcass: AreaQuantity;
  drawersCore: AreaQuantity; // subset tracked separately for visibility
  backPanel: AreaQuantity;
  shuttersCore: AreaQuantity;
  totalBaseMaterial: AreaQuantity; // Carcass + Drawers + Back + Shutters combined
  internalFinish: AreaQuantity;
  externalFinish: AreaQuantity;
  // Edge banding & hardware
  edgeBandingRft: number;
  edgeBandingRm: number;
  estimatedDoorCount: number;
  estimatedHinges: number;
  autoAccessories: AutoAccessoryCounts;
  // Detailed audit lines (single unit)
  baseLines: CarpentryBreakdownLine[];
  internalLines: CarpentryBreakdownLine[];
  externalLines: CarpentryBreakdownLine[];
  // Exact 2D cutting schedules per material group (for unitCount units)
  schedules: {
    baseCarcass: CuttingScheduleResult;
    backPanel: CuttingScheduleResult;
    shuttersCore: CuttingScheduleResult;
    internalFinish: CuttingScheduleResult;
    externalFinish: CuttingScheduleResult;
  };
}

const SQFT_TO_SQM = 0.09290304;
const FT_TO_M = 0.3048;
const FT_TO_MM = 304.8;
const MM2_TO_SFT = 1 / 92903.04;

export function toFeet(value: number, unit: DimUnit): number {
  const v = Number.isFinite(value) ? Math.max(0, value) : 0;
  switch (unit) {
    case 'mm':
      return v / 304.8;
    case 'in':
      return v / 12;
    case 'ft':
    default:
      return v;
  }
}

export function fromFeet(feet: number, unit: DimUnit): number {
  switch (unit) {
    case 'mm':
      return Math.round(feet * 304.8);
    case 'in':
      return Math.round(feet * 12 * 10) / 10;
    case 'ft':
    default:
      return Math.round(feet * 100) / 100;
  }
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function buildAreaQty(
  netSingleSft: number,
  manualWastagePct: number,
  schedule: CuttingScheduleResult,
  autoWastage: boolean,
  fallbackSheetAreaSft: number,
  count: number
): AreaQuantity {
  const net = Math.max(0, netSingleSft) * Math.max(1, count);
  if (net <= 0) {
    return { netSft: 0, grossSft: 0, grossSqm: 0, sheets: 0, appliedWastagePct: 0 };
  }

  if (autoWastage && schedule.sheetsRequired > 0) {
    // Use exact cutting schedule sheet requirement and waste area
    const gross = schedule.totalSheetAreaSft;
    return {
      netSft: round2(net),
      grossSft: round2(gross),
      grossSqm: round2(gross * SQFT_TO_SQM),
      sheets: schedule.sheetsRequired,
      appliedWastagePct: schedule.autoWastagePct,
    };
  }

  const safeW = Math.max(0, manualWastagePct);
  const gross = net * (1 + safeW / 100);
  const safeSheet = fallbackSheetAreaSft > 0 ? fallbackSheetAreaSft : 32;
  return {
    netSft: round2(net),
    grossSft: round2(gross),
    grossSqm: round2(gross * SQFT_TO_SQM),
    sheets: Math.ceil(gross / safeSheet),
    appliedWastagePct: round2(safeW),
  };
}

export function createDefaultAccessories(category: CarpentryCategory): CarpentryAccessoryItem[] {
  const base: CarpentryAccessoryItem[] = [
    {
      id: 'acc_hinges',
      name: 'Soft-Close Concealed Hinges',
      unit: 'Nos',
      qty: 0,
      unitRate: 145,
      enabled: true,
      autoSource: 'hinges',
    },
    {
      id: 'acc_channels',
      name: 'Drawer Channels / Telescopic Slides',
      unit: 'Pair',
      qty: 0,
      unitRate: 650,
      enabled: true,
      autoSource: 'channels',
    },
    {
      id: 'acc_handles',
      name: 'Handles / Edge Profile Pulls',
      unit: 'Nos',
      qty: 0,
      unitRate: 220,
      enabled: true,
      autoSource: 'handles',
    },
    {
      id: 'acc_flap_stays',
      name: 'Hydraulic Lift-Up Stays (Flap Doors)',
      unit: 'Pair',
      qty: 0,
      unitRate: 1850,
      enabled: false,
      autoSource: 'flap_stays',
    },
    {
      id: 'acc_rod',
      name: 'Wardrobe Hanging Rod (Oval SS)',
      unit: 'Rft',
      qty: 0,
      unitRate: 160,
      enabled: category === 'wardrobe',
      autoSource: 'rod_rft',
    },
    {
      id: 'acc_rod_br',
      name: 'Hanging Rod End Brackets',
      unit: 'Nos',
      qty: 0,
      unitRate: 85,
      enabled: category === 'wardrobe',
      autoSource: 'rod_brackets',
    },
    {
      id: 'acc_lock',
      name: 'Cabinet / Wardrobe Lock Set',
      unit: 'Set',
      qty: 1,
      unitRate: 320,
      enabled: category === 'wardrobe',
    },
    {
      id: 'acc_cutlery',
      name: 'Cutlery Organizer Tray',
      unit: 'Nos',
      qty: 1,
      unitRate: 1450,
      enabled: category === 'kitchen',
    },
    {
      id: 'acc_bpo',
      name: 'Bottle Pull-Out Basket (SS)',
      unit: 'Set',
      qty: 0,
      unitRate: 4200,
      enabled: false,
    },
    {
      id: 'acc_tandem',
      name: 'Kitchen Tandem Wire Basket',
      unit: 'Set',
      qty: 0,
      unitRate: 3800,
      enabled: false,
    },
    {
      id: 'acc_corner',
      name: 'Magic Corner / Carousel Unit',
      unit: 'Set',
      qty: 0,
      unitRate: 12500,
      enabled: false,
    },
    {
      id: 'acc_dishrack',
      name: 'Overhead Plate / Dish Rack',
      unit: 'Set',
      qty: 0,
      unitRate: 3600,
      enabled: false,
    },
  ];
  return base;
}

/**
 * Deterministic Quantity Surveying takeoff calculator for custom carpentry wardrobes & kitchen units.
 * Supports drawers, optional loft, accessories, and real 2D sheet cutting schedules for automatic wastage.
 */
export function calculateCarpentryStorage(input: CarpentryInput): CarpentryResult {
  const count = Math.max(1, Math.floor(input.unitCount || 1));
  const widthFt = toFeet(input.width, input.dimUnit);
  const heightFt = toFeet(input.height, input.dimUnit);
  const depthFt = toFeet(input.depth, input.dimUnit);
  const skirtingFt = Math.min(toFeet(input.skirtingHeight, input.dimUnit), heightFt * 0.35);
  const loftFt = input.includeLoft
    ? Math.min(toFeet(input.loftHeight, input.dimUnit), Math.max(0, heightFt - skirtingFt) * 0.45)
    : 0;
  const thkFt = Math.max(0, input.boardThicknessMm || 18) / FT_TO_MM;

  const usableCarcassHeightFt = Math.max(0, heightFt - skirtingFt);
  const bodyHeightFt = Math.max(0, usableCarcassHeightFt - loftFt);
  const verticals = Math.max(0, Math.floor(input.verticals || 0));
  const bays = verticals + 1;

  const sideCount = input.includeSides ? 2 : 0;
  const innerWidthFt = Math.max(0, widthFt - sideCount * thkFt - verticals * thkFt);
  const bayWidthFt = bays > 0 ? innerWidthFt / bays : 0;
  const tbWidthFt = Math.max(0, widthFt - sideCount * thkFt);

  const innerHeightFt = input.includeTopBottom
    ? Math.max(0, bodyHeightFt - 2 * thkFt)
    : bodyHeightFt;

  const totalShelves =
    input.horizontalsMode === 'per_bay'
      ? Math.max(0, Math.floor(input.horizontals || 0)) * bays
      : Math.max(0, Math.floor(input.horizontals || 0));

  const frontElevationSftSingle = widthFt * heightFt;

  // --- Drawer geometry ---
  const drawerCount = Math.max(0, Math.floor(input.drawerCount || 0));
  const drawerHeightFt = Math.min(
    Math.max(0.25, toFeet(input.drawerHeight || 0, input.dimUnit)),
    bodyHeightFt > 0 ? bodyHeightFt : 1
  );
  const drawerDepthFt =
    depthFt * Math.max(0.3, Math.min(1, (input.drawerDepthPct || 85) / 100));
  const drawerFrontWidthFt =
    input.drawerPlacement === 'external'
      ? Math.max(0.4, bayWidthFt + thkFt) // covers framing
      : Math.max(0.4, bayWidthFt - 0.08); // slight internal clearance
  const externalDrawersHeightFt =
    drawerCount > 0 && input.drawerPlacement === 'external'
      ? Math.min(
          bodyHeightFt,
          // Stack count across bays realistically
          Math.ceil(drawerCount / Math.max(1, bays)) * drawerHeightFt
        )
      : 0;
  const mainShutterHeightFt = Math.max(0, bodyHeightFt - externalDrawersHeightFt);

  // Sheet cutting config
  const sheetW = Math.max(300, input.sheetWidthMm || 2440);
  const sheetH = Math.max(300, input.sheetHeightMm || 1220);
  const sheetAreaSft = (sheetW * sheetH) * MM2_TO_SFT;
  const sheetCfg: SheetConfig = {
    sheetWidthMm: sheetW,
    sheetHeightMm: sheetH,
    kerfMm: Math.max(0, input.kerfMm ?? 3),
    trimMm: Math.max(0, input.trimMm ?? 10),
    allowRotation: input.allowRotation !== false,
  };

  // Cut piece collectors (single unit, multiplied by `count` when running schedules)
  const basePieces: CutPieceInput[] = [];
  const backPieces: CutPieceInput[] = [];
  const shutterPieces: CutPieceInput[] = [];
  const internalPieces: CutPieceInput[] = [];
  const externalPieces: CutPieceInput[] = [];

  // --- Base Material (Single Unit) ---
  const baseLines: CarpentryBreakdownLine[] = [];
  let carcassNetSingle = 0;
  let drawersNetSingle = 0;

  if (input.includeSides) {
    const sidesArea = 2 * usableCarcassHeightFt * depthFt;
    carcassNetSingle += sidesArea;
    baseLines.push({
      label: input.includeLoft ? 'Outer Side Panels (Full Body + Loft)' : 'Outer Side Panels (Left & Right)',
      formula: `2 × ${usableCarcassHeightFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(sidesArea),
    });
    basePieces.push({
      id: 'sides',
      label: 'Outer Side Panel',
      widthMm: usableCarcassHeightFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: 2 * count,
    });
  }

  if (input.includeTopBottom) {
    const tbPanels = input.includeLoft && loftFt > 0 ? 3 : 2; // bottom, loft divider, top
    const tbArea = tbPanels * tbWidthFt * depthFt;
    carcassNetSingle += tbArea;
    baseLines.push({
      label: tbPanels === 3 ? 'Top, Bottom & Loft Divider Panels' : 'Top & Bottom Carcass Panels',
      formula: `${tbPanels} × ${tbWidthFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(tbArea),
    });
    basePieces.push({
      id: 'tb',
      label: 'Top/Bottom/Loft Deck',
      widthMm: tbWidthFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: tbPanels * count,
    });
  }

  if (verticals > 0) {
    const vArea = verticals * innerHeightFt * depthFt;
    carcassNetSingle += vArea;
    baseLines.push({
      label: `Internal Vertical Dividers (${verticals} nos)`,
      formula: `${verticals} × ${innerHeightFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(vArea),
    });
    basePieces.push({
      id: 'verts',
      label: 'Vertical Divider',
      widthMm: innerHeightFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: verticals * count,
    });

    if (input.includeLoft && loftFt > 0) {
      const loftInnerH = Math.max(0, loftFt - thkFt);
      const lvArea = verticals * loftInnerH * depthFt;
      carcassNetSingle += lvArea;
      baseLines.push({
        label: `Loft Vertical Dividers (${verticals} nos)`,
        formula: `${verticals} × ${loftInnerH.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
        areaSft: round2(lvArea),
      });
      basePieces.push({
        id: 'loft_verts',
        label: 'Loft Divider',
        widthMm: loftInnerH * FT_TO_MM,
        heightMm: depthFt * FT_TO_MM,
        qty: verticals * count,
      });
    }
  }

  if (totalShelves > 0) {
    const hArea = totalShelves * bayWidthFt * depthFt;
    carcassNetSingle += hArea;
    baseLines.push({
      label: `Internal Horizontal Shelves (${totalShelves} nos)`,
      formula: `${totalShelves} × ${bayWidthFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(hArea),
    });
    basePieces.push({
      id: 'shelves',
      label: 'Horizontal Shelf',
      widthMm: bayWidthFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: totalShelves * count,
    });
  }

  if (skirtingFt > 0) {
    const skirtArea = widthFt * skirtingFt;
    carcassNetSingle += skirtArea;
    baseLines.push({
      label: 'Skirting / Plinth Strip (Front)',
      formula: `${widthFt.toFixed(2)}' × ${skirtingFt.toFixed(2)}'`,
      areaSft: round2(skirtArea),
    });
    basePieces.push({
      id: 'skirting',
      label: 'Skirting Strip',
      widthMm: widthFt * FT_TO_MM,
      heightMm: skirtingFt * FT_TO_MM,
      qty: 1 * count,
    });
  }

  // --- Drawer Panels ---
  let backNetSingle = input.includeBackPanel ? widthFt * usableCarcassHeightFt : 0;
  if (backNetSingle > 0) {
    baseLines.push({
      label: input.includeLoft ? 'Back Panel (Main + Loft)' : 'Back Panel',
      formula: `${widthFt.toFixed(2)}' × ${usableCarcassHeightFt.toFixed(2)}'`,
      areaSft: round2(backNetSingle),
    });
    backPieces.push({
      id: 'main_back',
      label: 'Main Back Panel',
      widthMm: widthFt * FT_TO_MM,
      heightMm: usableCarcassHeightFt * FT_TO_MM,
      qty: 1 * count,
    });
  }

  if (drawerCount > 0) {
    const boxH = Math.max(0.2, drawerHeightFt * 0.8);
    const boxW = Math.max(0.35, bayWidthFt - 0.12); // clear of telescopic slides

    // Drawer fronts / fascias
    const drFrontArea = drawerCount * drawerFrontWidthFt * drawerHeightFt;
    if (input.drawerPlacement === 'external' && input.shutterType !== 'none') {
      // External drawers become part of base carcass/shutter fascia
      drawersNetSingle += drFrontArea;
      baseLines.push({
        label: `Drawer Front Fascias (${drawerCount} nos, external)`,
        formula: `${drawerCount} × ${drawerFrontWidthFt.toFixed(2)}' × ${drawerHeightFt.toFixed(2)}'`,
        areaSft: round2(drFrontArea),
      });
      basePieces.push({
        id: 'dr_front',
        label: 'Drawer Front',
        widthMm: drawerFrontWidthFt * FT_TO_MM,
        heightMm: drawerHeightFt * FT_TO_MM,
        qty: drawerCount * count,
      });
    } else {
      // Internal drawers or drawer-only cabinet always count drawer front panel
      drawersNetSingle += drFrontArea;
      baseLines.push({
        label: `Drawer Front Panels (${drawerCount} nos, ${input.drawerPlacement})`,
        formula: `${drawerCount} × ${drawerFrontWidthFt.toFixed(2)}' × ${drawerHeightFt.toFixed(2)}'`,
        areaSft: round2(drFrontArea),
      });
      basePieces.push({
        id: 'dr_front',
        label: 'Drawer Front',
        widthMm: drawerFrontWidthFt * FT_TO_MM,
        heightMm: drawerHeightFt * FT_TO_MM,
        qty: drawerCount * count,
      });
    }

    if (input.drawerStyle === 'ply_box') {
      const drSidesArea = drawerCount * 2 * drawerDepthFt * boxH;
      const drBackArea = drawerCount * boxW * boxH;
      const drBottomArea = drawerCount * boxW * drawerDepthFt;

      drawersNetSingle += drSidesArea + drBackArea;
      backNetSingle += drBottomArea;

      baseLines.push({
        label: `Drawer Box Sides & Back (${drawerCount} ply boxes)`,
        formula: `${drawerCount} × (2×${drawerDepthFt.toFixed(2)}' + ${boxW.toFixed(2)}') × ${boxH.toFixed(2)}'`,
        areaSft: round2(drSidesArea + drBackArea),
      });
      baseLines.push({
        label: `Drawer Bottom Panels (${drawerCount} nos)`,
        formula: `${drawerCount} × ${boxW.toFixed(2)}' × ${drawerDepthFt.toFixed(2)}'`,
        areaSft: round2(drBottomArea),
      });

      basePieces.push({
        id: 'dr_side',
        label: 'Drawer Box Side',
        widthMm: drawerDepthFt * FT_TO_MM,
        heightMm: boxH * FT_TO_MM,
        qty: drawerCount * 2 * count,
      });
      basePieces.push({
        id: 'dr_back',
        label: 'Drawer Box Back',
        widthMm: boxW * FT_TO_MM,
        heightMm: boxH * FT_TO_MM,
        qty: drawerCount * count,
      });
      backPieces.push({
        id: 'dr_btm',
        label: 'Drawer Bottom',
        widthMm: boxW * FT_TO_MM,
        heightMm: drawerDepthFt * FT_TO_MM,
        qty: drawerCount * count,
      });
    } else {
      // Tandem box uses steel sides; only wooden back + bottom required
      const drBackArea = drawerCount * boxW * boxH;
      const drBottomArea = drawerCount * boxW * drawerDepthFt;
      drawersNetSingle += drBackArea + drBottomArea;
      baseLines.push({
        label: `Tandem Drawer Base & Back (${drawerCount} nos)`,
        formula: `${drawerCount} × ${boxW.toFixed(2)}' × (${drawerDepthFt.toFixed(2)}' + ${boxH.toFixed(2)}')`,
        areaSft: round2(drBackArea + drBottomArea),
      });
      basePieces.push({
        id: 'tdr_back',
        label: 'Tandem Drawer Back',
        widthMm: boxW * FT_TO_MM,
        heightMm: boxH * FT_TO_MM,
        qty: drawerCount * count,
      });
      basePieces.push({
        id: 'tdr_btm',
        label: 'Tandem Drawer Base',
        widthMm: boxW * FT_TO_MM,
        heightMm: drawerDepthFt * FT_TO_MM,
        qty: drawerCount * count,
      });
    }
  }

  // --- Shutters ---
  const estimatedMainDoors =
    input.shutterType === 'none' || mainShutterHeightFt <= 0.1
      ? 0
      : input.shutterType === 'sliding'
        ? Math.max(2, Math.ceil(widthFt / 3.5))
        : input.shutterType === 'flap_up'
          ? Math.max(1, Math.ceil(widthFt / 3.5))
          : Math.max(1, Math.ceil(widthFt / 1.75));

  const estimatedLoftDoors =
    input.includeLoft && loftFt > 0 && input.shutterType !== 'none'
      ? Math.max(1, Math.ceil(widthFt / 2.0))
      : 0;

  let shutterNetSingle = 0;
  if (input.shutterType !== 'none') {
    const overlapFactor =
      input.shutterType === 'sliding' ? 1 + Math.max(0, input.slidingOverlapPct) / 100 : 1;

    if (mainShutterHeightFt > 0.05) {
      const mainShArea = widthFt * mainShutterHeightFt * overlapFactor;
      shutterNetSingle += mainShArea;
      const leafW = (widthFt * overlapFactor) / Math.max(1, estimatedMainDoors);
      baseLines.push({
        label:
          input.shutterType === 'sliding'
            ? `Sliding Shutters (+${input.slidingOverlapPct}% overlap)`
            : input.shutterType === 'flap_up'
              ? 'Flap-Up Lift Shutters'
              : 'Hinged Shutters (Main Doors)',
        formula: `${widthFt.toFixed(2)}' × ${mainShutterHeightFt.toFixed(2)}'${
          input.shutterType === 'sliding' ? ` × ${overlapFactor.toFixed(2)}` : ''
        }`,
        areaSft: round2(mainShArea),
      });
      shutterPieces.push({
        id: 'main_shutter',
        label: 'Main Shutter Leaf',
        widthMm: leafW * FT_TO_MM,
        heightMm: mainShutterHeightFt * FT_TO_MM,
        qty: estimatedMainDoors * count,
      });
    }

    if (loftFt > 0 && input.includeLoft) {
      const loftShArea = widthFt * loftFt * overlapFactor;
      shutterNetSingle += loftShArea;
      const loftLeafW = (widthFt * overlapFactor) / Math.max(1, estimatedLoftDoors);
      baseLines.push({
        label: `Loft Shutters (${estimatedLoftDoors} doors)`,
        formula: `${widthFt.toFixed(2)}' × ${loftFt.toFixed(2)}'${
          input.shutterType === 'sliding' ? ` × ${overlapFactor.toFixed(2)}` : ''
        }`,
        areaSft: round2(loftShArea),
      });
      shutterPieces.push({
        id: 'loft_shutter',
        label: 'Loft Shutter Leaf',
        widthMm: loftLeafW * FT_TO_MM,
        heightMm: loftFt * FT_TO_MM,
        qty: estimatedLoftDoors * count,
      });
    }
  }

  // --- Internal Finish (Single Unit) ---
  const internalLines: CarpentryBreakdownLine[] = [];
  let internalNetSingle = 0;

  if (input.includeSides) {
    const a = 2 * usableCarcassHeightFt * depthFt;
    internalNetSingle += a;
    internalLines.push({
      label: 'Sides — Inner Faces (2 faces)',
      formula: `2 × ${usableCarcassHeightFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(a),
    });
    internalPieces.push({
      id: 'int_sides',
      label: 'Side Inner Face',
      widthMm: usableCarcassHeightFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: 2 * count,
    });
  }

  if (input.includeTopBottom) {
    const innerFaces = input.includeLoft && loftFt > 0 ? 4 : 2;
    const a = innerFaces * tbWidthFt * depthFt;
    internalNetSingle += a;
    internalLines.push({
      label: input.includeLoft ? 'Top, Bottom & Loft Deck Inner Faces' : 'Top & Bottom — Inner Faces (2 faces)',
      formula: `${innerFaces} × ${tbWidthFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(a),
    });
    internalPieces.push({
      id: 'int_tb',
      label: 'Deck Inner Face',
      widthMm: tbWidthFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: innerFaces * count,
    });
  }

  if (verticals > 0) {
    const a = 2 * verticals * innerHeightFt * depthFt;
    internalNetSingle += a;
    internalLines.push({
      label: `Verticals — Both Faces (${verticals * 2} faces)`,
      formula: `2 × ${verticals} × ${innerHeightFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(a),
    });
    internalPieces.push({
      id: 'int_v',
      label: 'Vertical Face',
      widthMm: innerHeightFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: 2 * verticals * count,
    });
  }

  if (totalShelves > 0) {
    const a = 2 * totalShelves * bayWidthFt * depthFt;
    internalNetSingle += a;
    internalLines.push({
      label: `Horizontals — Top & Bottom Faces (${totalShelves * 2} faces)`,
      formula: `2 × ${totalShelves} × ${bayWidthFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(a),
    });
    internalPieces.push({
      id: 'int_sh',
      label: 'Shelf Face',
      widthMm: bayWidthFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: 2 * totalShelves * count,
    });
  }

  if (input.includeBackPanel) {
    const a = widthFt * usableCarcassHeightFt;
    internalNetSingle += a;
    internalLines.push({
      label: 'Back Panel — Inner Face',
      formula: `${widthFt.toFixed(2)}' × ${usableCarcassHeightFt.toFixed(2)}'`,
      areaSft: round2(a),
    });
    internalPieces.push({
      id: 'int_back',
      label: 'Back Inner Face',
      widthMm: widthFt * FT_TO_MM,
      heightMm: usableCarcassHeightFt * FT_TO_MM,
      qty: 1 * count,
    });
  }

  if (shutterNetSingle > 0) {
    internalNetSingle += shutterNetSingle;
    internalLines.push({
      label: 'Shutters — Inner Faces (Main + Loft)',
      formula: `Matches shutter cut area`,
      areaSft: round2(shutterNetSingle),
    });
    for (const sp of shutterPieces) {
      internalPieces.push({ ...sp, id: `int_${sp.id}`, label: `${sp.label} (Inner)` });
    }
  }

  if (drawerCount > 0) {
    const boxH = Math.max(0.2, drawerHeightFt * 0.8);
    const boxW = Math.max(0.35, bayWidthFt - 0.12);
    const drIntArea =
      input.drawerStyle === 'ply_box'
        ? drawerCount * (2 * drawerDepthFt * boxH + 2 * boxW * boxH + boxW * drawerDepthFt)
        : drawerCount * (boxW * boxH + boxW * drawerDepthFt);
    internalNetSingle += drIntArea;
    internalLines.push({
      label: `Drawer Interiors (${drawerCount} ${input.drawerStyle === 'ply_box' ? 'ply boxes' : 'tandem bases'})`,
      formula: `${drawerCount} × internal surfaces`,
      areaSft: round2(drIntArea),
    });
    internalPieces.push({
      id: 'int_dr_btm',
      label: 'Drawer Inner Base',
      widthMm: boxW * FT_TO_MM,
      heightMm: drawerDepthFt * FT_TO_MM,
      qty: drawerCount * count,
    });
  }

  // --- External Finish (Single Unit) ---
  const externalLines: CarpentryBreakdownLine[] = [];
  let externalNetSingle = 0;

  if (input.exposeLeftSide && input.includeSides) {
    const a = usableCarcassHeightFt * depthFt;
    externalNetSingle += a;
    externalLines.push({
      label: 'Left Outer Side (Exposed)',
      formula: `${usableCarcassHeightFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(a),
    });
    externalPieces.push({
      id: 'ext_left',
      label: 'Exposed Left Side',
      widthMm: usableCarcassHeightFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: 1 * count,
    });
  }

  if (input.exposeRightSide && input.includeSides) {
    const a = usableCarcassHeightFt * depthFt;
    externalNetSingle += a;
    externalLines.push({
      label: 'Right Outer Side (Exposed)',
      formula: `${usableCarcassHeightFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(a),
    });
    externalPieces.push({
      id: 'ext_right',
      label: 'Exposed Right Side',
      widthMm: usableCarcassHeightFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: 1 * count,
    });
  }

  if (input.exposeTop && input.includeTopBottom) {
    const a = widthFt * depthFt;
    externalNetSingle += a;
    externalLines.push({
      label: 'Top External Surface (Exposed)',
      formula: `${widthFt.toFixed(2)}' × ${depthFt.toFixed(2)}'`,
      areaSft: round2(a),
    });
    externalPieces.push({
      id: 'ext_top',
      label: 'Exposed Top Panel',
      widthMm: widthFt * FT_TO_MM,
      heightMm: depthFt * FT_TO_MM,
      qty: 1 * count,
    });
  }

  if (shutterNetSingle > 0) {
    externalNetSingle += shutterNetSingle;
    externalLines.push({
      label: 'Shutters — External Face (Main + Loft)',
      formula: `Matches shutter cut area`,
      areaSft: round2(shutterNetSingle),
    });
    for (const sp of shutterPieces) {
      externalPieces.push({ ...sp, id: `ext_${sp.id}`, label: `${sp.label} (Ext.)` });
    }
  }

  if (drawerCount > 0 && input.drawerPlacement === 'external') {
    const extDrArea = drawerCount * drawerFrontWidthFt * drawerHeightFt;
    externalNetSingle += extDrArea;
    externalLines.push({
      label: `Drawer Front Fascias (${drawerCount} nos, external)`,
      formula: `${drawerCount} × ${drawerFrontWidthFt.toFixed(2)}' × ${drawerHeightFt.toFixed(2)}'`,
      areaSft: round2(extDrArea),
    });
    externalPieces.push({
      id: 'ext_dr_front',
      label: 'Drawer Front (Ext.)',
      widthMm: drawerFrontWidthFt * FT_TO_MM,
      heightMm: drawerHeightFt * FT_TO_MM,
      qty: drawerCount * count,
    });
  }

  if (skirtingFt > 0) {
    const a = widthFt * skirtingFt;
    externalNetSingle += a;
    externalLines.push({
      label: 'Skirting / Plinth Front Face',
      formula: `${widthFt.toFixed(2)}' × ${skirtingFt.toFixed(2)}'`,
      areaSft: round2(a),
    });
    externalPieces.push({
      id: 'ext_skirt',
      label: 'Skirting Fascia',
      widthMm: widthFt * FT_TO_MM,
      heightMm: skirtingFt * FT_TO_MM,
      qty: 1 * count,
    });
  }

  if (input.exposeBack && input.includeBackPanel) {
    const a = widthFt * usableCarcassHeightFt;
    externalNetSingle += a;
    externalLines.push({
      label: 'Back Panel External Face (Exposed)',
      formula: `${widthFt.toFixed(2)}' × ${usableCarcassHeightFt.toFixed(2)}'`,
      areaSft: round2(a),
    });
    externalPieces.push({
      id: 'ext_back',
      label: 'Exposed Back Panel',
      widthMm: widthFt * FT_TO_MM,
      heightMm: usableCarcassHeightFt * FT_TO_MM,
      qty: 1 * count,
    });
  }

  // --- Edge Banding (Rft) ---
  let edgeRftSingle = 0;
  if (input.includeSides) edgeRftSingle += 2 * usableCarcassHeightFt;
  if (input.includeTopBottom) edgeRftSingle += (input.includeLoft && loftFt > 0 ? 3 : 2) * widthFt;
  edgeRftSingle += verticals * innerHeightFt;
  edgeRftSingle += totalShelves * bayWidthFt;

  if (estimatedMainDoors > 0) {
    const leafW = widthFt / estimatedMainDoors;
    edgeRftSingle += estimatedMainDoors * 2 * (leafW + mainShutterHeightFt);
  }
  if (estimatedLoftDoors > 0 && loftFt > 0) {
    const loftLeafW = widthFt / estimatedLoftDoors;
    edgeRftSingle += estimatedLoftDoors * 2 * (loftLeafW + loftFt);
  }
  if (drawerCount > 0) {
    edgeRftSingle += drawerCount * 2 * (drawerFrontWidthFt + drawerHeightFt);
    if (input.drawerStyle === 'ply_box') {
      edgeRftSingle += drawerCount * (2 * drawerDepthFt + bayWidthFt);
    }
  }

  // --- Hardware / Accessories Auto Estimates ---
  const hingesPerMainDoor =
    mainShutterHeightFt <= 3.5 ? 2 : mainShutterHeightFt <= 6 ? 3 : mainShutterHeightFt <= 7.5 ? 4 : 5;
  const estimatedHinges =
    input.shutterType === 'hinged'
      ? (estimatedMainDoors * hingesPerMainDoor + estimatedLoftDoors * 2) * count
      : 0;
  const externalDrawerFronts = input.drawerPlacement === 'external' ? drawerCount * count : 0;
  const totalHandles =
    (estimatedMainDoors + estimatedLoftDoors) * count + externalDrawerFronts;
  const rodBays = input.category === 'wardrobe' ? Math.max(1, Math.min(bays, 2)) : 0;
  const rodRft = round2(rodBays * bayWidthFt * count);
  const rodBrackets = rodBays * 2 * count;
  const flapStays = input.shutterType === 'flap_up' ? estimatedMainDoors * count : 0;

  // --- Run Real 2D MaxRects Sheet Nesting Schedules ---
  const schedules = {
    baseCarcass: computeCuttingSchedule(basePieces, sheetCfg),
    backPanel: computeCuttingSchedule(backPieces, sheetCfg),
    shuttersCore: computeCuttingSchedule(shutterPieces, sheetCfg),
    internalFinish: computeCuttingSchedule(internalPieces, sheetCfg),
    externalFinish: computeCuttingSchedule(externalPieces, sheetCfg),
  };

  const baseCarcass = buildAreaQty(
    carcassNetSingle + drawersNetSingle,
    input.baseWastagePct,
    schedules.baseCarcass,
    input.autoWastage,
    sheetAreaSft,
    count
  );
  const drawersCore = buildAreaQty(
    drawersNetSingle,
    input.autoWastage ? schedules.baseCarcass.autoWastagePct : input.baseWastagePct,
    schedules.baseCarcass,
    false,
    sheetAreaSft,
    count
  );
  const backPanel = buildAreaQty(
    backNetSingle,
    input.backWastagePct,
    schedules.backPanel,
    input.autoWastage,
    sheetAreaSft,
    count
  );
  const shuttersCore = buildAreaQty(
    shutterNetSingle,
    input.shutterWastagePct,
    schedules.shuttersCore,
    input.autoWastage,
    sheetAreaSft,
    count
  );

  const combinedBaseNet = (carcassNetSingle + drawersNetSingle + backNetSingle + shutterNetSingle) * count;
  const combinedBaseGross = baseCarcass.grossSft + backPanel.grossSft + shuttersCore.grossSft;
  const combinedBaseSheets = baseCarcass.sheets + backPanel.sheets + shuttersCore.sheets;

  const totalBaseMaterial: AreaQuantity = {
    netSft: round2(combinedBaseNet),
    grossSft: round2(combinedBaseGross),
    grossSqm: round2(combinedBaseGross * SQFT_TO_SQM),
    sheets: combinedBaseSheets,
    appliedWastagePct:
      combinedBaseNet > 0
        ? round2(((combinedBaseGross - combinedBaseNet) / combinedBaseNet) * 100)
        : 0,
  };

  const internalFinish = buildAreaQty(
    internalNetSingle,
    input.internalWastagePct,
    schedules.internalFinish,
    input.autoWastage,
    sheetAreaSft,
    count
  );
  const externalFinish = buildAreaQty(
    externalNetSingle,
    input.externalWastagePct,
    schedules.externalFinish,
    input.autoWastage,
    sheetAreaSft,
    count
  );

  return {
    widthFt: round2(widthFt),
    heightFt: round2(heightFt),
    depthFt: round2(depthFt),
    skirtingFt: round2(skirtingFt),
    loftFt: round2(loftFt),
    bodyHeightFt: round2(bodyHeightFt),
    bays,
    bayWidthFt: round2(bayWidthFt),
    totalShelves,
    frontElevationSft: round2(frontElevationSftSingle * count),
    frontElevationSqm: round2(frontElevationSftSingle * count * SQFT_TO_SQM),
    baseCarcass,
    drawersCore,
    backPanel,
    shuttersCore,
    totalBaseMaterial,
    internalFinish,
    externalFinish,
    edgeBandingRft: round2(edgeRftSingle * count * 1.05),
    edgeBandingRm: round2(edgeRftSingle * count * 1.05 * FT_TO_M),
    estimatedDoorCount: (estimatedMainDoors + estimatedLoftDoors) * count,
    estimatedHinges,
    autoAccessories: {
      hinges: estimatedHinges,
      drawerChannels: drawerCount * count,
      handles: totalHandles,
      rodRft,
      rodBrackets,
      flapStays,
      doorLeaves: estimatedMainDoors * count,
      loftDoorLeaves: estimatedLoftDoors * count,
      externalDrawerFronts,
    },
    baseLines,
    internalLines,
    externalLines,
    schedules,
  };
}
