export interface SheetPreset {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
}

export const SHEET_PRESETS: SheetPreset[] = [
  { id: '8x4', label: '8 × 4 ft (2440 × 1220 mm)', widthMm: 2440, heightMm: 1220 },
  { id: '7x4', label: '7 × 4 ft (2135 × 1220 mm)', widthMm: 2135, heightMm: 1220 },
  { id: '8x3', label: '8 × 3 ft (2440 × 915 mm)', widthMm: 2440, heightMm: 915 },
  { id: '6x4', label: '6 × 4 ft (1830 × 1220 mm)', widthMm: 1830, heightMm: 1220 },
  { id: '8x6', label: '8 × 6 ft (2440 × 1830 mm)', widthMm: 2440, heightMm: 1830 },
];

export interface CutPieceInput {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
  qty: number;
  allowRotate?: boolean;
}

export interface SheetConfig {
  sheetWidthMm: number;
  sheetHeightMm: number;
  kerfMm: number;
  trimMm: number;
  allowRotation: boolean;
}

export interface PlacedPiece {
  label: string;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  rotated: boolean;
  oversize: boolean;
}

export interface SheetLayout {
  sheetIndex: number;
  widthMm: number;
  heightMm: number;
  trimMm: number;
  placements: PlacedPiece[];
  usedAreaMm2: number;
  sheetAreaMm2: number;
  utilizationPct: number;
}

export interface CutListRow {
  label: string;
  widthMm: number;
  heightMm: number;
  qty: number;
  areaSft: number;
}

export interface CuttingScheduleResult {
  sheetWidthMm: number;
  sheetHeightMm: number;
  sheetAreaSft: number;
  sheetsRequired: number;
  totalPieces: number;
  oversizePieces: Array<{ label: string; widthMm: number; heightMm: number }>;
  netPieceAreaSft: number;
  totalSheetAreaSft: number;
  wasteAreaSft: number;
  autoWastagePct: number;
  utilizationPct: number;
  sheets: SheetLayout[];
  cutList: CutListRow[];
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MM2_TO_SFT = 1 / 92903.04;

function round1(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 10) / 10;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function intersects(a: Rect, b: Rect): boolean {
  return !(
    a.x + a.w <= b.x + 1e-6 ||
    b.x + b.w <= a.x + 1e-6 ||
    a.y + a.h <= b.y + 1e-6 ||
    b.y + b.h <= a.y + 1e-6
  );
}

function isContainedIn(a: Rect, b: Rect): boolean {
  return (
    a.x >= b.x - 1e-6 &&
    a.y >= b.y - 1e-6 &&
    a.x + a.w <= b.x + b.w + 1e-6 &&
    a.y + a.h <= b.y + b.h + 1e-6
  );
}

function splitFreeNode(freeNode: Rect, usedNode: Rect): Rect[] {
  if (!intersects(freeNode, usedNode)) return [freeNode];
  const out: Rect[] = [];

  if (usedNode.x < freeNode.x + freeNode.w && usedNode.x + usedNode.w > freeNode.x) {
    if (usedNode.y > freeNode.y && usedNode.y < freeNode.y + freeNode.h) {
      out.push({ x: freeNode.x, y: freeNode.y, w: freeNode.w, h: usedNode.y - freeNode.y });
    }
    if (usedNode.y + usedNode.h < freeNode.y + freeNode.h) {
      out.push({
        x: freeNode.x,
        y: usedNode.y + usedNode.h,
        w: freeNode.w,
        h: freeNode.y + freeNode.h - (usedNode.y + usedNode.h),
      });
    }
  }

  if (usedNode.y < freeNode.y + freeNode.h && usedNode.y + usedNode.h > freeNode.y) {
    if (usedNode.x > freeNode.x && usedNode.x < freeNode.x + freeNode.w) {
      out.push({ x: freeNode.x, y: freeNode.y, w: usedNode.x - freeNode.x, h: freeNode.h });
    }
    if (usedNode.x + usedNode.w < freeNode.x + freeNode.w) {
      out.push({
        x: usedNode.x + usedNode.w,
        y: freeNode.y,
        w: freeNode.x + freeNode.w - (usedNode.x + usedNode.w),
        h: freeNode.h,
      });
    }
  }

  return out.filter((r) => r.w > 0.5 && r.h > 0.5);
}

function pruneFreeRects(rects: Rect[]): Rect[] {
  const result: Rect[] = [];
  for (let i = 0; i < rects.length; i++) {
    let contained = false;
    for (let j = 0; j < rects.length; j++) {
      if (i === j) continue;
      if (isContainedIn(rects[i], rects[j])) {
        if (
          Math.abs(rects[i].x - rects[j].x) < 1e-5 &&
          Math.abs(rects[i].y - rects[j].y) < 1e-5 &&
          Math.abs(rects[i].w - rects[j].w) < 1e-5 &&
          Math.abs(rects[i].h - rects[j].h) < 1e-5 &&
          i < j
        ) {
          continue;
        }
        contained = true;
        break;
      }
    }
    if (!contained) result.push(rects[i]);
  }
  return result;
}

interface ExpandedPiece {
  label: string;
  w: number;
  h: number;
  canRotate: boolean;
}

interface OpenSheet {
  freeRects: Rect[];
  placements: PlacedPiece[];
  usedAreaMm2: number;
}

/**
 * Deterministic 2D MaxRects (Best Short Side Fit) sheet nesting engine.
 * Accounts for sheet dimensions, perimeter edge trim, saw blade kerf, and optional grain rotation.
 */
export function computeCuttingSchedule(
  rawPieces: CutPieceInput[],
  config: SheetConfig
): CuttingScheduleResult {
  const sheetW = Math.max(100, config.sheetWidthMm || 2440);
  const sheetH = Math.max(100, config.sheetHeightMm || 1220);
  const trim = Math.max(0, Math.min(config.trimMm || 0, Math.min(sheetW, sheetH) * 0.1));
  const kerf = Math.max(0, Math.min(config.kerfMm || 0, 25));

  const usableW = Math.max(1, sheetW - 2 * trim);
  const usableH = Math.max(1, sheetH - 2 * trim);
  const sheetAreaMm2 = sheetW * sheetH;
  const sheetAreaSft = sheetAreaMm2 * MM2_TO_SFT;

  // Build consolidated cut list + expanded individual pieces
  const cutList: CutListRow[] = [];
  const pieces: ExpandedPiece[] = [];
  let totalNetAreaMm2 = 0;

  for (const p of rawPieces) {
    const qty = Math.max(0, Math.floor(p.qty || 0));
    const w = Math.max(0, round1(p.widthMm));
    const h = Math.max(0, round1(p.heightMm));
    if (qty <= 0 || w <= 0 || h <= 0) continue;

    cutList.push({
      label: p.label,
      widthMm: w,
      heightMm: h,
      qty,
      areaSft: round2(w * h * qty * MM2_TO_SFT),
    });

    totalNetAreaMm2 += w * h * qty;
    for (let i = 0; i < qty; i++) {
      pieces.push({
        label: p.label,
        w,
        h,
        canRotate: config.allowRotation && p.allowRotate !== false,
      });
    }
  }

  if (pieces.length === 0) {
    return {
      sheetWidthMm: sheetW,
      sheetHeightMm: sheetH,
      sheetAreaSft: round2(sheetAreaSft),
      sheetsRequired: 0,
      totalPieces: 0,
      oversizePieces: [],
      netPieceAreaSft: 0,
      totalSheetAreaSft: 0,
      wasteAreaSft: 0,
      autoWastagePct: 0,
      utilizationPct: 0,
      sheets: [],
      cutList: [],
    };
  }

  // Sort by longest side descending, then area descending (FFD heuristic)
  pieces.sort((a, b) => {
    const maxDiff = Math.max(b.w, b.h) - Math.max(a.w, a.h);
    if (Math.abs(maxDiff) > 0.5) return maxDiff;
    return b.w * b.h - a.w * a.h;
  });

  const openSheets: OpenSheet[] = [];
  const oversizePieces: Array<{ label: string; widthMm: number; heightMm: number }> = [];

  const fitsUsable = (w: number, h: number, canRotate: boolean) =>
    (w <= usableW + 0.01 && h <= usableH + 0.01) ||
    (canRotate && h <= usableW + 0.01 && w <= usableH + 0.01);

  interface PlacementCandidate {
    x: number;
    y: number;
    w: number;
    h: number;
    rotated: boolean;
    shortSide: number;
  }

  const findBestPlacement = (
    sheet: OpenSheet,
    piece: ExpandedPiece
  ): PlacementCandidate | null => {
    let bestScoreShort = Infinity;
    let bestScoreLong = Infinity;
    let best: PlacementCandidate | null = null;

    const tryOrient = (pw: number, ph: number, rotated: boolean) => {
      for (const r of sheet.freeRects) {
        if (pw <= r.w + 0.01 && ph <= r.h + 0.01) {
          const remW = Math.max(0, r.w - pw);
          const remH = Math.max(0, r.h - ph);
          const shortSide = Math.min(remW, remH);
          const longSide = Math.max(remW, remH);
          if (
            shortSide < bestScoreShort - 1e-4 ||
            (Math.abs(shortSide - bestScoreShort) <= 1e-4 && longSide < bestScoreLong)
          ) {
            bestScoreShort = shortSide;
            bestScoreLong = longSide;
            best = { x: r.x, y: r.y, w: pw, h: ph, rotated, shortSide };
          }
        }
      }
    };

    tryOrient(piece.w, piece.h, false);
    if (piece.canRotate && Math.abs(piece.w - piece.h) > 0.5) {
      tryOrient(piece.h, piece.w, true);
    }
    return best;
  };

  const placeOnSheet = (
    sheet: OpenSheet,
    piece: ExpandedPiece,
    placement: PlacementCandidate
  ) => {
    sheet.placements.push({
      label: piece.label,
      xMm: round1(placement.x),
      yMm: round1(placement.y),
      wMm: round1(placement.w),
      hMm: round1(placement.h),
      rotated: placement.rotated,
      oversize: false,
    });
    sheet.usedAreaMm2 += piece.w * piece.h;

    const reserved: Rect = {
      x: placement.x,
      y: placement.y,
      w: placement.w + kerf,
      h: placement.h + kerf,
    };

    const nextFree: Rect[] = [];
    for (const f of sheet.freeRects) {
      nextFree.push(...splitFreeNode(f, reserved));
    }
    sheet.freeRects = pruneFreeRects(nextFree);
  };

  const createSheet = (): OpenSheet => ({
    freeRects: [{ x: trim, y: trim, w: usableW, h: usableH }],
    placements: [],
    usedAreaMm2: 0,
  });

  for (const piece of pieces) {
    if (!fitsUsable(piece.w, piece.h, piece.canRotate)) {
      oversizePieces.push({ label: piece.label, widthMm: piece.w, heightMm: piece.h });
      continue;
    }

    // Try existing open sheets first using Best Short Side Fit score
    let placed = false;
    let bestSheetIdx = -1;
    let bestPlacement: PlacementCandidate | null = null;
    let bestShort = Infinity;

    for (let sIdx = 0; sIdx < openSheets.length; sIdx++) {
      const candidate = findBestPlacement(openSheets[sIdx], piece);
      if (candidate && (bestSheetIdx === -1 || candidate.shortSide < bestShort)) {
        bestSheetIdx = sIdx;
        bestPlacement = candidate;
        bestShort = candidate.shortSide;
      }
    }

    if (bestSheetIdx >= 0 && bestPlacement) {
      placeOnSheet(openSheets[bestSheetIdx], piece, bestPlacement);
      placed = true;
    }

    if (!placed) {
      const fresh = createSheet();
      const candidate = findBestPlacement(fresh, piece);
      if (candidate) {
        placeOnSheet(fresh, piece, candidate);
        openSheets.push(fresh);
      } else {
        oversizePieces.push({ label: piece.label, widthMm: piece.w, heightMm: piece.h });
      }
    }
  }

  // If oversize pieces exist, still approximate additional sheets by area so cost isn't silently zero
  let extraOversizeSheets = 0;
  if (oversizePieces.length > 0) {
    const oversizeArea = oversizePieces.reduce((sum, p) => sum + p.widthMm * p.heightMm, 0);
    extraOversizeSheets = Math.ceil(oversizeArea / Math.max(1, usableW * usableH));
  }

  const sheetsRequired = openSheets.length + extraOversizeSheets;
  const totalSheetAreaMm2 = sheetsRequired * sheetAreaMm2;
  const wasteAreaMm2 = Math.max(0, totalSheetAreaMm2 - totalNetAreaMm2);

  const autoWastagePct =
    totalNetAreaMm2 > 0 ? round1((wasteAreaMm2 / totalNetAreaMm2) * 100) : 0;
  const utilizationPct =
    totalSheetAreaMm2 > 0 ? round1((totalNetAreaMm2 / totalSheetAreaMm2) * 100) : 0;

  const sheets: SheetLayout[] = openSheets.map((s, idx) => ({
    sheetIndex: idx + 1,
    widthMm: sheetW,
    heightMm: sheetH,
    trimMm: trim,
    placements: s.placements,
    usedAreaMm2: s.usedAreaMm2,
    sheetAreaMm2,
    utilizationPct: round1((s.usedAreaMm2 / sheetAreaMm2) * 100),
  }));

  return {
    sheetWidthMm: sheetW,
    sheetHeightMm: sheetH,
    sheetAreaSft: round2(sheetAreaSft),
    sheetsRequired,
    totalPieces: pieces.length,
    oversizePieces,
    netPieceAreaSft: round2(totalNetAreaMm2 * MM2_TO_SFT),
    totalSheetAreaSft: round2(totalSheetAreaMm2 * MM2_TO_SFT),
    wasteAreaSft: round2(wasteAreaMm2 * MM2_TO_SFT),
    autoWastagePct,
    utilizationPct,
    sheets,
    cutList,
  };
}
