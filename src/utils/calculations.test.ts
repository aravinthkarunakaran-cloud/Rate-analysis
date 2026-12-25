import assert from 'node:assert/strict';
import { calculateAnalysis, findStaleRows } from './calculations.ts';
import { calculateCarpentryStorage } from './carpentry.ts';
import { computeCuttingSchedule } from './cuttingSchedule.ts';
import { explodeBomProject } from '../services/bomExportService.ts';
import {
  calculateNameSimilarity,
  findDuplicateMaterialGroups,
  incrementRevision,
} from './formatters.ts';
import { validateBackupPayload } from '../db/database.ts';
import type { BomProject, CustomColumnDefinition, LabourRecord, MaterialRecord, RateAnalysisRecord } from '../types/index.ts';

// 1. Standard Rockwool rate analysis matches working sheet math (18.38 + 3.00 = 21.38 + 15% OH = 24.587)
const rockwool = calculateAnalysis({
  analysisQuantity: 1,
  rows: [
    {
      id: 'r1',
      resourceType: 'material',
      description: 'Rockwool 50mm',
      specification: '',
      unit: 'Sft',
      quantity: 1,
      rate: 18.38,
      customFields: {},
    },
    {
      id: 'r2',
      resourceType: 'labour',
      description: 'Fixing',
      specification: '',
      unit: 'Sft',
      quantity: 1,
      rate: 3.0,
      customFields: {},
    },
  ],
  markups: [
    { id: 'oh', label: 'Overhead', kind: 'overhead', enabled: true, basis: 'pct_direct_cost', value: 15, order: 1 },
  ],
});

assert.equal(rockwool.materialSubtotal, 18.38);
assert.equal(rockwool.labourSubtotal, 3.0);
assert.equal(rockwool.directCost, 21.38);
assert.equal(rockwool.overheadTotal, 3.207);
assert.equal(rockwool.finalUnitRate, 24.587);

// 2. Analysis Quantity divisor works properly (e.g., analyzing for 100 Sft)
const batch = calculateAnalysis({
  analysisQuantity: 100,
  rows: [
    {
      id: 'b1',
      resourceType: 'material',
      description: 'Paint',
      specification: '',
      unit: 'Litre',
      quantity: 10,
      rate: 250,
      customFields: {},
    },
  ],
  markups: [],
});
assert.equal(batch.grandTotal, 2500);
assert.equal(batch.finalUnitRate, 25);

// 3. Explicit Custom Column calculation rules
const customCols: CustomColumnDefinition[] = [
  {
    id: 'cc_waste',
    scope: 'analysis',
    name: 'Wastage %',
    dataType: 'percentage',
    calcRule: 'multiply_qty_percent',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'cc_freight',
    scope: 'analysis',
    name: 'Freight',
    dataType: 'currency',
    calcRule: 'add_fixed_to_row',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'cc_note',
    scope: 'analysis',
    name: 'Brand Note',
    dataType: 'text',
    calcRule: 'informational',
    createdAt: '',
    updatedAt: '',
  },
];

const withCustom = calculateAnalysis(
  {
    analysisQuantity: 1,
    rows: [
      {
        id: 'c1',
        resourceType: 'material',
        description: 'Board',
        specification: '',
        unit: 'Sft',
        quantity: 2,
        rate: 100,
        customFields: { cc_waste: 10, cc_freight: 15, cc_note: 'Gyproc' },
      },
    ],
    markups: [],
  },
  customCols
);
// Qty 2 + 10% wastage = 2.2 * 100 = 220 + 15 freight = 235
assert.equal(withCustom.calculatedRows[0].effectiveQuantity, 2.2);
assert.equal(withCustom.calculatedRows[0].baseAmount, 220);
assert.equal(withCustom.calculatedRows[0].customAdjustment, 15);
assert.equal(withCustom.finalUnitRate, 235);

// 4. Stale rate detection does NOT mutate original analysis
const matLib: MaterialRecord[] = [
  {
    id: 'm1',
    materialCode: 'MAT-0001',
    name: 'Gypsum Board',
    specification: '',
    category: 'Gypsum',
    unit: 'Sft',
    baseRate: 25,
    gstPercent: 18,
    supplier: '',
    brand: '',
    remarks: '',
    customFields: {},
    rateHistory: [],
    createdAt: '',
    updatedAt: '',
  },
];
const labLib: LabourRecord[] = [];
const sampleRa: RateAnalysisRecord = {
  id: 'ra1',
  analysisCode: 'RA-0001',
  itemDescription: 'Test',
  specification: '',
  projectName: '',
  projectLocation: '',
  unit: 'Sft',
  analysisQuantity: 1,
  analysisDate: '2026-12-01',
  revisionNumber: 'R0',
  preparedBy: 'QS',
  status: 'Completed',
  remarks: '',
  rows: [
    {
      id: 'rr1',
      resourceType: 'material',
      linkedLibraryId: 'm1',
      description: 'Gypsum Board',
      specification: '',
      unit: 'Sft',
      quantity: 2,
      rate: 20, // older locked rate
      customFields: {},
    },
  ],
  markups: [],
  revisions: [],
  createdAt: '',
  updatedAt: '',
};
const stale = findStaleRows(sampleRa, matLib, labLib);
assert.equal(stale.length, 1);
assert.equal(stale[0].currentAppliedRate, 20);
assert.equal(stale[0].latestLibraryRate, 25);
assert.equal(sampleRa.rows[0].rate, 20); // Snapshot preserved!

// 5. Duplicate similarity & revision increment
assert.ok(calculateNameSimilarity('Gypsum Board 12.5mm', 'Gypsum Board - 12.5mm') >= 0.72);
assert.equal(incrementRevision('R0'), 'R1');
assert.equal(incrementRevision('R12'), 'R13');

// 6. Backup validation
assert.equal(validateBackupPayload(null).valid, false);
assert.equal(validateBackupPayload({ materials: [] }).valid, false);
assert.equal(
  validateBackupPayload({
    materials: [],
    labour: [],
    analyses: [],
    customColumns: [],
    settings: {},
  }).valid,
  true
);

// 7. Carpentry storage takeoff engine (drawers, loft, auto cutting schedule & accessories)
const carp = calculateCarpentryStorage({
  unitName: 'Test Wardrobe + Loft',
  category: 'wardrobe',
  dimUnit: 'ft',
  width: 6,
  height: 9,
  depth: 2,
  boardThicknessMm: 18,
  backThicknessMm: 6,
  skirtingHeight: 0,
  includeLoft: true,
  loftHeight: 2,
  verticals: 2,
  horizontalsMode: 'per_bay',
  horizontals: 3,
  includeTopBottom: true,
  includeSides: true,
  includeBackPanel: true,
  shutterType: 'hinged',
  slidingOverlapPct: 0,
  drawerCount: 2,
  drawerHeight: 0.65,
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
  backWastagePct: 0,
  shutterWastagePct: 0,
  internalWastagePct: 10,
  externalWastagePct: 10,
  sheetAreaSft: 32.03,
  unitCount: 1,
});
assert.equal(carp.bays, 3);
assert.equal(carp.totalShelves, 9);
assert.equal(carp.frontElevationSft, 54);
assert.equal(carp.loftFt, 2);
assert.equal(carp.bodyHeightFt, 7);
assert.ok(carp.drawersCore.netSft > 0);
assert.ok(carp.baseCarcass.sheets > 0);
assert.equal(carp.baseCarcass.sheets, carp.schedules.baseCarcass.sheetsRequired);
assert.equal(carp.baseCarcass.appliedWastagePct, carp.schedules.baseCarcass.autoWastagePct);
assert.ok(carp.internalFinish.netSft > carp.baseCarcass.netSft);
assert.ok(carp.externalFinish.netSft > 54); // shutters + left exposed side
assert.ok(carp.edgeBandingRft > 0);
assert.ok(carp.estimatedHinges > 0);
assert.equal(carp.autoAccessories.drawerChannels, 2);
assert.ok(carp.autoAccessories.rodRft > 0);
assert.equal(carp.autoAccessories.rodBrackets, 4);

// Sliding overlap, tandem box, flap/none check & unitCount multiplier
const carpSliding2 = calculateCarpentryStorage({
  unitName: 'Sliding Pair',
  category: 'kitchen',
  dimUnit: 'mm',
  width: 3048, // 10 ft exact
  height: 2133.6, // 7 ft exact
  depth: 609.6, // 2 ft exact
  boardThicknessMm: 18,
  backThicknessMm: 6,
  skirtingHeight: 0,
  includeLoft: false,
  loftHeight: 0,
  verticals: 1,
  horizontalsMode: 'total',
  horizontals: 4,
  includeTopBottom: true,
  includeSides: true,
  includeBackPanel: false,
  shutterType: 'sliding',
  slidingOverlapPct: 10,
  drawerCount: 3,
  drawerHeight: 200,
  drawerDepthPct: 85,
  drawerStyle: 'tandem_box',
  drawerPlacement: 'external',
  exposeLeftSide: false,
  exposeRightSide: false,
  exposeTop: false,
  exposeBack: false,
  autoWastage: false,
  sheetWidthMm: 2440,
  sheetHeightMm: 1220,
  kerfMm: 3,
  trimMm: 10,
  allowRotation: true,
  baseWastagePct: 0,
  backWastagePct: 0,
  shutterWastagePct: 0,
  internalWastagePct: 0,
  externalWastagePct: 0,
  sheetAreaSft: 32,
  unitCount: 2,
});
assert.equal(carpSliding2.bays, 2);
assert.equal(carpSliding2.totalShelves, 4);
assert.equal(carpSliding2.frontElevationSft, 140);
assert.equal(carpSliding2.estimatedHinges, 0);
assert.equal(carpSliding2.autoAccessories.drawerChannels, 6); // 3 * 2 units
assert.equal(carpSliding2.autoAccessories.externalDrawerFronts, 6);

// 7b. Cutting schedule engine: no overlap, trim respected, oversize flagged
const sch = computeCuttingSchedule(
  [
    { id: 'p1', label: 'Side', widthMm: 2100, heightMm: 600, qty: 2 },
    { id: 'p2', label: 'Shelf', widthMm: 560, heightMm: 580, qty: 6 },
    { id: 'p3', label: 'Giant', widthMm: 3000, heightMm: 600, qty: 1 },
  ],
  { sheetWidthMm: 2440, sheetHeightMm: 1220, kerfMm: 3, trimMm: 10, allowRotation: true }
);
assert.equal(sch.oversizePieces.length, 1);
assert.ok(sch.sheets.length >= 1);
for (const s of sch.sheets) {
  for (let i = 0; i < s.placements.length; i++) {
    const a = s.placements[i];
    assert.ok(a.xMm >= s.trimMm - 0.5 && a.yMm >= s.trimMm - 0.5);
    assert.ok(a.xMm + a.wMm <= s.widthMm - s.trimMm + 0.5);
    assert.ok(a.yMm + a.hMm <= s.heightMm - s.trimMm + 0.5);
    for (let j = i + 1; j < s.placements.length; j++) {
      const b = s.placements[j];
      const separated =
        a.xMm + a.wMm <= b.xMm + 0.5 ||
        b.xMm + b.wMm <= a.xMm + 0.5 ||
        a.yMm + a.hMm <= b.yMm + 0.5 ||
        b.yMm + b.hMm <= a.yMm + 0.5;
      assert.ok(separated, `Pieces ${a.label} and ${b.label} overlapped on sheet ${s.sheetIndex}`);
    }
  }
}
assert.ok(sch.utilizationPct > 0 && sch.utilizationPct <= 100);
assert.ok(sch.autoWastagePct >= 0);

// 8. BOM explosion merges shared materials across multiple rate analyses with wastage
const raA: RateAnalysisRecord = {
  ...sampleRa,
  id: 'ra_a',
  analysisCode: 'RA-0001',
  itemDescription: 'Partition A',
  rows: [
    {
      id: 'ra_a_m',
      resourceType: 'material',
      linkedLibraryId: 'mat3',
      linkedLibraryCode: 'MAT-0003',
      description: 'Gypsum Board 12.5mm',
      specification: '',
      unit: 'Sft',
      quantity: 2,
      rate: 20,
      customFields: {},
    },
    {
      id: 'ra_a_l',
      resourceType: 'labour',
      linkedLibraryCode: 'LAB-0003',
      description: 'Gypsum Labour',
      specification: '',
      unit: 'Sft',
      quantity: 1,
      rate: 15,
      customFields: {},
    },
  ],
};
const raB: RateAnalysisRecord = {
  ...sampleRa,
  id: 'ra_b',
  analysisCode: 'RA-0002',
  itemDescription: 'Partition B',
  rows: [
    {
      id: 'ra_b_m',
      resourceType: 'material',
      linkedLibraryId: 'mat3',
      linkedLibraryCode: 'MAT-0003',
      description: 'Gypsum Board 12.5mm',
      specification: '',
      unit: 'Sft',
      quantity: 1,
      rate: 20,
      customFields: {},
    },
  ],
};
const bomProj: BomProject = {
  id: 'bom_1',
  name: 'Test BOM',
  clientName: '',
  projectLocation: '',
  preparedBy: 'QS',
  date: '2026-12-25',
  updatedAt: '',
  items: [
    {
      id: 'bi1',
      sourceType: 'rate_analysis',
      analysisId: 'ra_a',
      analysisCode: 'RA-0001',
      description: 'Partition A',
      specification: '',
      unit: 'Sft',
      boqQuantity: 10,
      wastagePercent: 10, // eff = 11 -> MAT-0003 qty = 22
    },
    {
      id: 'bi2',
      sourceType: 'rate_analysis',
      analysisId: 'ra_b',
      analysisCode: 'RA-0002',
      description: 'Partition B',
      specification: '',
      unit: 'Sft',
      boqQuantity: 5,
      wastagePercent: 0, // eff = 5 -> MAT-0003 qty = 5
    },
  ],
};
const exploded = explodeBomProject(bomProj, [raA, raB], []);
assert.equal(exploded.materials.length, 1);
assert.equal(exploded.materials[0].code, 'MAT-0003');
assert.equal(exploded.materials[0].totalQty, 27); // 22 + 5
assert.equal(exploded.materials[0].totalAmount, 540);
assert.equal(exploded.totalLabourCost, 165); // 11 * 15
assert.equal(exploded.grandTotal, 705);

// 10. Duplicate material detection & smart keeper selection
const dupTestMats: MaterialRecord[] = [
  {
    id: 'm_orig',
    materialCode: 'MAT-0010',
    name: 'Commercial Plywood 12mm',
    specification: '',
    category: 'Timber & Plywood',
    unit: 'Sft',
    baseRate: 72,
    gstPercent: 18,
    supplier: 'Vendor A',
    brand: 'Greenply',
    remarks: '',
    customFields: {},
    rateHistory: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  },
  {
    id: 'm_copy',
    materialCode: 'MAT-0011',
    name: 'commercial plywood 12mm (Copy)',
    specification: '',
    category: 'Timber & Plywood',
    unit: 'sft',
    baseRate: 72,
    gstPercent: 18,
    supplier: 'Vendor A',
    brand: 'greenply',
    remarks: '',
    customFields: {},
    rateHistory: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z',
  },
  {
    id: 'm_diff_unit',
    materialCode: 'MAT-0012',
    name: 'Commercial Plywood 12mm',
    specification: '',
    category: 'Timber & Plywood',
    unit: 'Sheet',
    baseRate: 2300,
    gstPercent: 18,
    supplier: 'Vendor A',
    brand: 'Greenply',
    remarks: '',
    customFields: {},
    rateHistory: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  },
  {
    id: 'm_code_a',
    materialCode: 'MAT-0099',
    name: 'Adhesive Fevicol SH',
    specification: '',
    category: 'Adhesives & Sealants',
    unit: 'Kg',
    baseRate: 280,
    gstPercent: 18,
    supplier: '',
    brand: '',
    remarks: '',
    customFields: {},
    rateHistory: [{ id: 'rh1', date: '2026-01-05', previousRate: 260, newRate: 280, note: 'up' }],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-05T00:00:00.000Z',
  },
  {
    id: 'm_code_b',
    materialCode: 'MAT-0099',
    name: 'Fevicol Marine',
    specification: '',
    category: 'Adhesives & Sealants',
    unit: 'Kg',
    baseRate: 340,
    gstPercent: 18,
    supplier: '',
    brand: '',
    remarks: '',
    customFields: {},
    rateHistory: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-06T00:00:00.000Z',
  },
];
const dupTestAnalysis: RateAnalysisRecord = {
  ...raA,
  id: 'ra_link_test',
  rows: [
    {
      id: 'rl1',
      resourceType: 'material',
      linkedLibraryId: 'm_orig',
      linkedLibraryCode: 'MAT-0010',
      description: 'Commercial Plywood 12mm',
      specification: '',
      unit: 'Sft',
      quantity: 1,
      rate: 72,
      customFields: {},
    },
  ],
};
const dupGroups = findDuplicateMaterialGroups(dupTestMats, [dupTestAnalysis]);
assert.equal(dupGroups.length, 2);
const nameGroup = dupGroups.find((g) => g.reason === 'exact_name_unit');
assert.ok(nameGroup);
assert.equal(nameGroup.records.length, 2);
assert.equal(nameGroup.keepId, 'm_orig'); // prioritized over newer m_copy because linked in analysis
const codeGroup = dupGroups.find((g) => g.reason === 'same_code');
assert.ok(codeGroup);
assert.equal(codeGroup.keepId, 'm_code_a'); // prioritized because of rate history

console.log('All FitOutRate calculation, carpentry, BOM, stale-rate, duplicate, and backup tests passed.');
