import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import {
  getRecommendedDuplicateDeleteIds,
  scanCommercialDuplicates,
} from './commercialDuplicates.ts';
import {
  computeCommercialReconciliation,
  parseRemarkPaidAmount,
} from './commercialReconciliation.ts';
import {
  calculateAnalysis,
  ensureDefaultTransportMarkup,
  findStaleRows,
  getMaterialDefaultWastage,
  syncAnalysesWithLabour,
  syncAnalysesWithLibraries,
  syncAnalysesWithMaterial,
} from './calculations.ts';
import {
  haveAnalysisContentsChanged,
  mergeLabourRecord,
  mergeMaterialRecord,
  mergeQuoteRecord,
  mergeRateAnalysis,
  mergeSettings,
} from './mergeSync.ts';
import {
  calculateQuoteTotals,
  computeQuoteDashboardMetrics,
  filterQuotes,
  generateNextQuoteId,
  getLatestVersionQuotes,
  getQuoteRevisionHistory,
  parseBoqVersionNumber,
  suggestNextBoqVersion,
} from './quoteCalculations.ts';
import {
  autoDetectQuoteColumnMapping,
  buildQuoteImportPreview,
  buildQuotesCsvString,
  csvEscapeCell,
  parseSpreadsheetDate,
  resolveQuoteImportBatch,
} from '../services/quoteExportService.ts';
import { calculateCarpentryStorage } from './carpentry.ts';
import { computeCuttingSchedule } from './cuttingSchedule.ts';
import { explodeBomProject } from '../services/bomExportService.ts';
import {
  calculateNameSimilarity,
  findDuplicateAnalysisGroups,
  findDuplicateLabourGroups,
  findDuplicateMaterialGroups,
  incrementRevision,
} from './formatters.ts';
import { parseBulkAnalysesFromSpreadsheet } from '../services/excelService.ts';
import {
  buildCommercialMasterImportPlan,
  buildMasterCsvTemplateString,
  MASTER_CSV_HEADERS,
  MASTER_CSV_SAMPLE_ROWS,
  normalizeMasterRecordType,
} from '../services/commercialMasterImportService.ts';
import { validateBackupPayload } from '../db/database.ts';
import {
  buildNonPoPaymentRequestLine,
  buildPaymentRequestLineFromPo,
  buildPettyCashStatement,
  calculatePoValues,
  computeCommercialDashboard,
  computePaymentRequestTotals,
  computePettyCashBalances,
  computePoSnapshot,
  computeProjectCommercials,
  detectStalePaymentRequest,
  getOtherCostApplicableAmount,
  getPaymentAllocationSum,
  getPaymentRequestDisplayMeta,
  getPaymentUnallocated,
  getPoAllocatedPayments,
  getPoApplicableValue,
  getPoPriorPendingApprovedRequests,
  getProjectRevisedValue,
  isOtherCostIncludedInMargin,
} from './commercialCalculations.ts';
import type {
  BomProject,
  CommercialProject,
  CustomColumnDefinition,
  LabourRecord,
  MaterialRecord,
  OtherProjectCost,
  PaymentRecord,
  PaymentRequestRecord,
  PettyCashEntry,
  PurchaseOrder,
  QuoteRecord,
  RateAnalysisRecord,
} from '../types/index.ts';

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

// 11. Duplicate labour detection & smart keeper selection
const dupTestLabour: LabourRecord[] = [
  {
    id: 'l_orig',
    labourCode: 'LAB-0010',
    description: 'Gypsum Ceiling Installation',
    trade: 'Ceiling & Partition',
    rateBasis: 'Per Unit',
    unit: 'Sft',
    baseRate: 28,
    productivity: 1,
    contractor: 'Team A',
    remarks: '',
    customFields: {},
    rateHistory: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  },
  {
    id: 'l_copy',
    labourCode: 'LAB-0011',
    description: 'gypsum ceiling installation (Copy 2)',
    trade: 'Ceiling & Partition',
    rateBasis: 'Per Unit',
    unit: 'sft',
    baseRate: 30,
    productivity: 1,
    contractor: 'Team A',
    remarks: '',
    customFields: {},
    rateHistory: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z',
  },
  {
    id: 'l_code_a',
    labourCode: 'LAB-0099',
    description: 'Painter Helper',
    trade: 'Painting',
    rateBasis: 'Per Day',
    unit: 'Day',
    baseRate: 650,
    productivity: 1,
    contractor: '',
    remarks: '',
    customFields: {},
    rateHistory: [{ id: 'lrh1', date: '2026-01-05', previousRate: 600, newRate: 650, note: 'revision' }],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-05T00:00:00.000Z',
  },
  {
    id: 'l_code_b',
    labourCode: 'LAB-0099',
    description: 'Wall Painter Skilled',
    trade: 'Painting',
    rateBasis: 'Per Day',
    unit: 'Day',
    baseRate: 900,
    productivity: 1,
    contractor: '',
    remarks: '',
    customFields: {},
    rateHistory: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z',
  },
];
const dupLabAnalysis: RateAnalysisRecord = {
  ...raA,
  id: 'ra_lab_link_test',
  rows: [
    {
      id: 'rll1',
      resourceType: 'labour',
      linkedLibraryId: 'l_orig',
      linkedLibraryCode: 'LAB-0010',
      description: 'Gypsum Ceiling Installation',
      specification: '',
      unit: 'Sft',
      quantity: 1,
      rate: 28,
      customFields: {},
    },
  ],
};
const labDupGroups = findDuplicateLabourGroups(dupTestLabour, [dupLabAnalysis]);
assert.equal(labDupGroups.length, 2);
const labDescGroup = labDupGroups.find((g) => g.reason.includes('Description'));
assert.ok(labDescGroup);
assert.equal(labDescGroup.keepId, 'l_orig'); // prioritized because linked in analysis
const labCodeGroup = labDupGroups.find((g) => g.reason.includes('Code'));
assert.ok(labCodeGroup);
assert.equal(labCodeGroup.keepId, 'l_code_a'); // prioritized because of rate history

// 12. Duplicate rate analysis detection & smart keeper selection
const dupTestAnalyses: RateAnalysisRecord[] = [
  {
    ...raA,
    id: 'ra_dup_draft',
    analysisCode: 'RA-0501',
    itemDescription: 'Acoustic Partition 100mm (Copy)',
    projectName: 'HQ Tower',
    unit: 'Sft',
    status: 'Draft',
    updatedAt: '2026-02-10T00:00:00.000Z',
  },
  {
    ...raA,
    id: 'ra_dup_done',
    analysisCode: 'RA-0500',
    itemDescription: 'Acoustic Partition 100mm',
    projectName: 'hq tower',
    unit: 'sft',
    status: 'Completed',
    updatedAt: '2026-01-10T00:00:00.000Z',
  },
  {
    ...raB,
    id: 'ra_dup_code_1',
    analysisCode: 'RA-0777',
    itemDescription: 'Unique Ceiling Type 1',
    status: 'Completed',
    rows: [...raB.rows, ...raB.rows],
  },
  {
    ...raB,
    id: 'ra_dup_code_2',
    analysisCode: 'RA-0777',
    itemDescription: 'Unique Ceiling Type 2',
    status: 'Completed',
    rows: raB.rows,
  },
];
const raDupGroups = findDuplicateAnalysisGroups(dupTestAnalyses, (a) => a.rows.length * 10);
assert.equal(raDupGroups.length, 2);
const raItemGroup = raDupGroups.find((g) => g.reason.includes('Item'));
assert.ok(raItemGroup);
assert.equal(raItemGroup.keepId, 'ra_dup_done'); // Completed beats newer Draft
const raCodeGroup = raDupGroups.find((g) => g.reason.includes('Code'));
assert.ok(raCodeGroup);
assert.equal(raCodeGroup.keepId, 'ra_dup_code_1'); // more rows wins tie

// 13. Bulk rate analysis CSV grouping, auto-linking, markups, duplicates, and warnings
const bulkParsed = parseBulkAnalysesFromSpreadsheet(
  {
    headers: ['Analysis Code', 'Item Description', 'Resource Type', 'Library Code', 'Resource Description', 'Quantity', 'Rate'],
    rows: [
      {
        'Analysis Code': 'RA-0901',
        'Item Description': 'Plain Gypsum Ceiling',
        'Item Unit': 'Sft',
        'Project Name': 'HQ Tower',
        'Overhead %': 15,
        'Profit %': 5,
        'Resource Type': 'material',
        'Library Code': 'MAT-0010',
        'Resource Description': 'Commercial Plywood 12mm',
        'Resource Unit': 'Sft',
        Quantity: 2,
        Rate: 0, // should pull 72 and GST 18% from MAT-0010
      },
      {
        'Analysis Code': 'RA-0901',
        'Item Description': 'Plain Gypsum Ceiling',
        'Item Unit': 'Sft',
        'Resource Type': 'labour',
        'Library Code': 'LAB-0010',
        'Resource Description': 'Gypsum Ceiling Installation',
        'Resource Unit': 'Sft',
        Quantity: 1,
        Rate: 0, // should pull 28 from LAB-0010
      },
      {
        'Analysis Code': 'RA-0500', // duplicate of ra_dup_done
        'Item Description': 'Acoustic Partition 100mm',
        'Item Unit': 'Sft',
        'Project Name': 'HQ Tower',
        'Resource Type': 'material',
        'Resource Description': 'Rockwool 50mm',
        Quantity: 1,
        Rate: 20,
      },
      {
        'Analysis Code': 'RA-0902',
        'Item Description': 'Missing Resource Row Test',
        'Resource Type': 'material',
        'Resource Description': '', // should emit warning and skip row
        Quantity: 1,
        Rate: 10,
      },
    ],
  },
  {
    existingAnalyses: dupTestAnalyses,
    materials: dupTestMats,
    labour: dupTestLabour,
    defaultPreparedBy: 'Tester',
  }
);
assert.equal(bulkParsed.items.length, 2);
assert.equal(bulkParsed.duplicateCount, 1);
assert.equal(bulkParsed.linkedRowCount, 2);
assert.equal(bulkParsed.warnings.length, 1);

const groupedItem = bulkParsed.items.find((i) => !i.isDuplicate);
assert.ok(groupedItem);
assert.equal(groupedItem.record.analysisCode, 'RA-0901');
assert.equal(groupedItem.record.rows.length, 2);
assert.equal(groupedItem.record.rows[0].linkedLibraryId, 'm_orig');
assert.equal(groupedItem.record.rows[0].rate, 72);
assert.equal(groupedItem.record.rows[0].gstPercent, 18);
assert.equal(groupedItem.record.rows[1].linkedLibraryId, 'l_orig');
assert.equal(groupedItem.record.rows[1].rate, 28);
assert.equal(groupedItem.record.markups.length, 3);
assert.equal(groupedItem.record.markups[0].kind, 'transport');
assert.equal(groupedItem.record.markups[0].enabled, true);
assert.equal(groupedItem.record.markups[0].value, 3);
assert.equal(groupedItem.record.markups[1].value, 15);
assert.equal(groupedItem.record.markups[2].value, 5);

const dupBulkItem = bulkParsed.items.find((i) => i.isDuplicate);
assert.ok(dupBulkItem);
assert.match(dupBulkItem.duplicateReason || '', /RA-0500/);

// 14. Default Transport 3% helper and Material Library default wastage helper
const missingTr = ensureDefaultTransportMarkup([
  { id: 'mk_overhead', label: 'Overhead', kind: 'overhead', enabled: true, basis: 'pct_direct_cost', value: 15, order: 1 },
]);
assert.equal(missingTr.changed, true);
assert.equal(missingTr.markups.length, 2);
assert.equal(missingTr.markups[0].kind, 'transport');
assert.equal(missingTr.markups[0].enabled, true);
assert.equal(missingTr.markups[0].value, 3);
assert.equal(missingTr.markups[1].order, 2);

const legacyDisabledTr = ensureDefaultTransportMarkup([
  { id: 'mk_transport', label: 'Transportation & Handling', kind: 'transport', enabled: false, basis: 'pct_material', value: 2, order: 1 },
]);
assert.equal(legacyDisabledTr.changed, true);
assert.equal(legacyDisabledTr.markups[0].enabled, true);
assert.equal(legacyDisabledTr.markups[0].value, 3);

const alreadyCustomTr = ensureDefaultTransportMarkup([
  { id: 'mk_transport', label: 'Transport', kind: 'transport', enabled: true, basis: 'pct_direct_cost', value: 5, order: 1 },
]);
assert.equal(alreadyCustomTr.changed, false);
assert.equal(alreadyCustomTr.markups[0].value, 5);

assert.equal(
  getMaterialDefaultWastage({ ...dupTestMats[0], customFields: { cc_mat_wastage: 7.5 } }, []),
  7.5
);
assert.equal(
  getMaterialDefaultWastage({ ...dupTestMats[0], customFields: {} }, []),
  null
);

// 15. Immediate library-to-analysis sync (material, labour, and combined)
const syncCustomCols: CustomColumnDefinition[] = [
  {
    id: 'cc_wastage_test',
    scope: 'analysis',
    name: 'Wastage %',
    dataType: 'percentage',
    calcRule: 'multiply_qty_percent',
    defaultValue: 5,
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'cc_mat_wastage',
    scope: 'material',
    name: 'Default Wastage %',
    dataType: 'percentage',
    calcRule: 'informational',
    defaultValue: 5,
    createdAt: '',
    updatedAt: '',
  },
];

const syncBaseAnalysis: RateAnalysisRecord = {
  ...sampleRa,
  id: 'ra_sync_1',
  analysisCode: 'RA-SYNC-1',
  rows: [
    {
      id: 'sr_mat_id',
      resourceType: 'material',
      linkedLibraryId: 'mat_s1',
      linkedLibraryCode: 'MAT-S1',
      description: 'Old Board Name',
      specification: 'Old Spec',
      unit: 'Sft',
      quantity: 2,
      rate: 50,
      libraryRateAtLink: 50,
      gstPercent: 12,
      customFields: { cc_wastage_test: 5 },
    },
    {
      id: 'sr_mat_code',
      resourceType: 'material',
      linkedLibraryCode: 'MAT-S1-OLD',
      description: 'Legacy Code Row',
      specification: '',
      unit: 'Sft',
      quantity: 1,
      rate: 40,
      customFields: {},
    },
    {
      id: 'sr_lab_id',
      resourceType: 'labour',
      linkedLibraryId: 'lab_s1',
      linkedLibraryCode: 'LAB-S1',
      description: 'Old Labour Desc',
      specification: 'Carpentry (Per Unit)',
      unit: 'Sft',
      quantity: 1,
      rate: 20,
      libraryRateAtLink: 20,
      customFields: {},
    },
    {
      id: 'sr_manual',
      resourceType: 'material',
      description: 'Unlinked Custom Item',
      specification: 'Manual',
      unit: 'Nos',
      quantity: 1,
      rate: 999,
      customFields: {},
    },
  ],
};

const updatedMat: MaterialRecord = {
  id: 'mat_s1',
  materialCode: 'MAT-S1-NEW',
  name: 'Fire Rated Gypsum Board',
  specification: '15mm Pink Board',
  category: 'Gypsum',
  unit: 'Sqm',
  baseRate: 78,
  gstPercent: 18,
  supplier: 'Saint-Gobain',
  brand: 'Gyproc',
  remarks: '',
  customFields: { cc_mat_wastage: 8 },
  rateHistory: [],
  createdAt: '',
  updatedAt: '2026-12-27T12:00:00.000Z',
};

const matSyncRes = syncAnalysesWithMaterial([syncBaseAnalysis], updatedMat, syncCustomCols, {
  prevCode: 'MAT-S1-OLD',
  syncWastage: true,
  timestamp: '2026-12-27T12:05:00.000Z',
});
assert.equal(matSyncRes.changedAnalyses.length, 1);
assert.equal(matSyncRes.updatedRowCount, 2);
const syncedMatRow1 = matSyncRes.analyses[0].rows[0];
assert.equal(syncedMatRow1.linkedLibraryCode, 'MAT-S1-NEW');
assert.equal(syncedMatRow1.description, 'Fire Rated Gypsum Board');
assert.equal(syncedMatRow1.specification, '15mm Pink Board');
assert.equal(syncedMatRow1.brand, 'Gyproc');
assert.equal(syncedMatRow1.unit, 'Sqm');
assert.equal(syncedMatRow1.rate, 78);
assert.equal(syncedMatRow1.libraryRateAtLink, 78);
assert.equal(syncedMatRow1.gstPercent, 18);
assert.equal(syncedMatRow1.customFields.cc_wastage_test, 8);
// Row matched via prevCode also updated and re-linked by id
const syncedMatRow2 = matSyncRes.analyses[0].rows[1];
assert.equal(syncedMatRow2.linkedLibraryId, 'mat_s1');
assert.equal(syncedMatRow2.rate, 78);
assert.equal(syncedMatRow2.brand, 'Gyproc');
assert.equal(syncedMatRow2.customFields.cc_wastage_test, 8);
// Unlinked manual row untouched and labour row untouched
assert.equal(matSyncRes.analyses[0].rows[2].rate, 20);
assert.equal(matSyncRes.analyses[0].rows[3].rate, 999);

// When syncWastage is explicitly false, existing row wastage is preserved
const matNoWasteSync = syncAnalysesWithMaterial([syncBaseAnalysis], updatedMat, syncCustomCols, {
  syncWastage: false,
});
assert.equal(matNoWasteSync.analyses[0].rows[0].customFields.cc_wastage_test, 5);

// Default sync (omitting syncWastage) ALWAYS reflects Tile/Granite wastage, Make/Brand, price, spec, unit
const tileMakeCols: CustomColumnDefinition[] = [
  ...syncCustomCols,
  {
    id: 'cc_make_test',
    scope: 'analysis',
    name: 'Make',
    dataType: 'text',
    calcRule: 'informational',
    createdAt: '',
    updatedAt: '',
  },
];
const tileMat: MaterialRecord = {
  ...updatedMat,
  id: 'mat_tile',
  materialCode: 'MAT-TILE',
  name: 'Vitrified Tile 600x600',
  specification: 'Double Charge',
  brand: 'Kajaria',
  unit: 'Sft',
  baseRate: 65,
  customFields: { cc_mat_wastage: 10 },
};
const graniteMat: MaterialRecord = {
  ...updatedMat,
  id: 'mat_granite',
  materialCode: 'MAT-GRAN',
  name: 'Granite Slab 18mm',
  specification: 'Flamed Finish',
  brand: 'Black Galaxy',
  unit: 'Sft',
  baseRate: 185,
  customFields: { cc_mat_wastage: 15 },
};
const flooringRa: RateAnalysisRecord = {
  ...syncBaseAnalysis,
  id: 'ra_floor',
  rows: [
    {
      id: 'fr_tile',
      resourceType: 'material',
      linkedLibraryId: 'mat_tile',
      linkedLibraryCode: 'MAT-TILE',
      description: 'Old Tile',
      specification: 'Old',
      brand: 'Old Make',
      unit: 'Sft',
      quantity: 1,
      rate: 50,
      customFields: { cc_wastage_test: 5 },
    },
    {
      id: 'fr_gran',
      resourceType: 'material',
      linkedLibraryId: 'mat_granite',
      linkedLibraryCode: 'MAT-GRAN',
      description: 'Old Granite',
      specification: 'Old',
      brand: '',
      unit: 'Sft',
      quantity: 1,
      rate: 140,
      customFields: { cc_wastage_test: 5 },
    },
  ],
};
const defaultFloorSync = syncAnalysesWithLibraries([flooringRa], [tileMat, graniteMat], [], tileMakeCols);
assert.equal(defaultFloorSync.changedAnalyses.length, 1);
assert.equal(defaultFloorSync.analyses[0].rows[0].customFields.cc_wastage_test, 10);
assert.equal(defaultFloorSync.analyses[0].rows[0].brand, 'Kajaria');
assert.equal(defaultFloorSync.analyses[0].rows[0].customFields.cc_make_test, 'Kajaria');
assert.equal(defaultFloorSync.analyses[0].rows[0].rate, 65);
assert.equal(defaultFloorSync.analyses[0].rows[0].specification, 'Double Charge');
assert.equal(defaultFloorSync.analyses[0].rows[1].customFields.cc_wastage_test, 15);
assert.equal(defaultFloorSync.analyses[0].rows[1].brand, 'Black Galaxy');
assert.equal(defaultFloorSync.analyses[0].rows[1].customFields.cc_make_test, 'Black Galaxy');
assert.equal(defaultFloorSync.analyses[0].rows[1].rate, 185);

const updatedLab: LabourRecord = {
  id: 'lab_s1',
  labourCode: 'LAB-S1-NEW',
  description: 'Acoustic Partition Fixing',
  trade: 'Drywall',
  rateBasis: 'Per Day',
  unit: 'Day',
  baseRate: 35,
  productivity: 1,
  contractor: 'Team B',
  remarks: '',
  customFields: {},
  rateHistory: [],
  createdAt: '',
  updatedAt: '2026-12-27T12:10:00.000Z',
};

const labSyncRes = syncAnalysesWithLabour([syncBaseAnalysis], updatedLab, {
  prevCode: 'LAB-S1',
  prevTrade: 'Carpentry',
  prevRateBasis: 'Per Unit',
  timestamp: '2026-12-27T12:15:00.000Z',
});
assert.equal(labSyncRes.changedAnalyses.length, 1);
assert.equal(labSyncRes.updatedRowCount, 1);
const syncedLabRow = labSyncRes.analyses[0].rows[2];
assert.equal(syncedLabRow.linkedLibraryCode, 'LAB-S1-NEW');
assert.equal(syncedLabRow.description, 'Acoustic Partition Fixing');
assert.equal(syncedLabRow.specification, 'Drywall (Per Day)');
assert.equal(syncedLabRow.unit, 'Day');
assert.equal(syncedLabRow.rate, 35);
assert.equal(syncedLabRow.libraryRateAtLink, 35);

// Combined pass updates both material and labour linked rows
const bothSync = syncAnalysesWithLibraries(
  [syncBaseAnalysis],
  [updatedMat],
  [updatedLab],
  syncCustomCols,
  { syncWastage: true }
);
assert.equal(bothSync.changedAnalyses.length, 1);
assert.equal(bothSync.updatedRowCount, 2); // sr_mat_id + sr_lab_id (MAT-S1-OLD already unmapped in combined pass)
assert.equal(bothSync.analyses[0].rows[0].rate, 78);
assert.equal(bothSync.analyses[0].rows[2].rate, 35);

// 16. Real-time multi-user 3-way conflict-free merge
const mergeBase: RateAnalysisRecord = {
  ...sampleRa,
  id: 'ra_merge_1',
  projectName: 'Tower A',
  remarks: 'Initial',
  updatedAt: '2026-12-27T10:00:00.000Z',
  rows: [
    {
      id: 'mr1',
      resourceType: 'material',
      description: 'Gypsum Board',
      specification: '12.5mm',
      unit: 'Sft',
      quantity: 1,
      rate: 25,
      customFields: { cc_wastage: 5 },
    },
    {
      id: 'mr2',
      resourceType: 'labour',
      description: 'Fixing',
      specification: '',
      unit: 'Sft',
      quantity: 1,
      rate: 15,
      customFields: {},
    },
    {
      id: 'mr3',
      resourceType: 'material',
      description: 'Screw',
      specification: '',
      unit: 'Nos',
      quantity: 10,
      rate: 2,
      customFields: {},
    },
  ],
  markups: [
    { id: 'mk_tr', label: 'Transport', kind: 'transport', enabled: true, basis: 'pct_direct_cost', value: 3, order: 1 },
    { id: 'mk_oh', label: 'Overhead', kind: 'overhead', enabled: true, basis: 'pct_direct_cost', value: 15, order: 2 },
  ],
  revisions: [
    {
      id: 'rev_0',
      revisionNumber: 'R0',
      savedAt: '2026-12-27T09:00:00.000Z',
      savedBy: 'Aravinth',
      note: 'Base',
      finalUnitRate: 40,
      grandTotal: 40,
      materialSubtotal: 25,
      labourSubtotal: 15,
      equipmentSubtotal: 0,
      otherSubtotal: 0,
      directCost: 40,
      rows: [],
      markups: [],
      analysisQuantity: 1,
      specification: '',
    },
  ],
};

// User A edits projectName, mr1.quantity, deletes untouched mr3, and adds rev_a
const userADraft: RateAnalysisRecord = {
  ...mergeBase,
  projectName: 'Tower A - Phase 2',
  updatedAt: '2026-12-27T10:01:00.000Z',
  rows: [
    { ...mergeBase.rows[0], quantity: 2.5 },
    mergeBase.rows[1],
  ],
  revisions: [
    { ...mergeBase.revisions[0], id: 'rev_a', revisionNumber: 'R1', savedAt: '2026-12-27T10:01:00.000Z' },
    ...mergeBase.revisions,
  ],
};

// User B simultaneously edits remarks, mr1.customFields.cc_wastage, mr2.rate, adds mr4, disables mk_oh, and adds rev_b
const userBRemote: RateAnalysisRecord = {
  ...mergeBase,
  remarks: 'Updated by User B',
  updatedAt: '2026-12-27T10:01:05.000Z',
  rows: [
    { ...mergeBase.rows[0], customFields: { cc_wastage: 8 } },
    { ...mergeBase.rows[1], rate: 18 },
    mergeBase.rows[2],
    {
      id: 'mr4',
      resourceType: 'material',
      description: 'Jointing Compound',
      specification: '',
      unit: 'Kg',
      quantity: 0.5,
      rate: 90,
      customFields: {},
    },
  ],
  markups: [
    mergeBase.markups[0],
    { ...mergeBase.markups[1], enabled: false },
  ],
  revisions: [
    { ...mergeBase.revisions[0], id: 'rev_b', revisionNumber: 'R1', savedAt: '2026-12-27T10:01:05.000Z' },
    ...mergeBase.revisions,
  ],
};

const mergedRa = mergeRateAnalysis(mergeBase, userADraft, userBRemote);
assert.equal(mergedRa.projectName, 'Tower A - Phase 2');
assert.equal(mergedRa.remarks, 'Updated by User B');
assert.equal(mergedRa.rows.length, 3); // mr1, mr2, mr4 (mr3 stayed deleted)
const mRow1 = mergedRa.rows.find((r) => r.id === 'mr1')!;
assert.equal(mRow1.quantity, 2.5); // from User A
assert.equal(mRow1.customFields.cc_wastage, 8); // from User B on SAME row!
assert.equal(mergedRa.rows.find((r) => r.id === 'mr2')!.rate, 18); // from User B
assert.ok(mergedRa.rows.some((r) => r.id === 'mr4')); // added by User B
assert.equal(mergedRa.markups.find((m) => m.id === 'mk_oh')!.enabled, false); // from User B
assert.equal(mergedRa.revisions.length, 3); // rev_0 + rev_a + rev_b unioned

// Delete vs Edit conflict: keep teammate's edited row rather than dropping work
const userBEditedMr3: RateAnalysisRecord = {
  ...mergeBase,
  rows: [mergeBase.rows[0], mergeBase.rows[1], { ...mergeBase.rows[2], rate: 5 }],
};
const mergedDeleteVsEdit = mergeRateAnalysis(mergeBase, userADraft, userBEditedMr3);
assert.ok(mergedDeleteVsEdit.rows.some((r) => r.id === 'mr3' && r.rate === 5));

// Timestamp-only change is ignored by haveAnalysisContentsChanged
assert.equal(
  haveAnalysisContentsChanged(mergeBase, { ...mergeBase, updatedAt: '2026-12-27T15:00:00.000Z' }),
  false
);
assert.equal(
  haveAnalysisContentsChanged(mergeBase, { ...mergeBase, remarks: 'Different' }),
  true
);

// Material & Labour concurrent merges preserve both users' fields and rateHistory
const matBase = { ...updatedMat, baseRate: 70, supplier: 'Supplier A', rateHistory: [] };
const matA = {
  ...matBase,
  baseRate: 80,
  rateHistory: [{ id: 'h1', date: '2026-12-27T10:00:00.000Z', previousRate: 70, newRate: 80, note: 'A' }],
};
const matB = {
  ...matBase,
  supplier: 'Supplier B',
  rateHistory: [{ id: 'h2', date: '2026-12-27T10:00:05.000Z', previousRate: 70, newRate: 70, note: 'B' }],
};
const mergedMat = mergeMaterialRecord(matBase, matA, matB);
assert.equal(mergedMat.baseRate, 80);
assert.equal(mergedMat.supplier, 'Supplier B');
assert.equal(mergedMat.rateHistory.length, 2);

const labBase = { ...updatedLab, baseRate: 30, contractor: 'Team A' };
const labA = { ...labBase, baseRate: 40 };
const labB = { ...labBase, contractor: 'Team C' };
const mergedLab = mergeLabourRecord(labBase, labA, labB);
assert.equal(mergedLab.baseRate, 40);
assert.equal(mergedLab.contractor, 'Team C');

const setBase = {
  companyName: 'Old Co',
  companyAddress: '',
  companyLogoDataUrl: '',
  defaultPreparedBy: 'Old',
  defaultReportTitle: 'Rate Analysis',
  currencyCode: 'INR',
  currencySymbol: '₹',
  decimalPrecision: 2,
  includeSignatureBlock: true,
  signatureLabels: ['Prepared By', 'Checked By', 'Approved By'] as [string, string, string],
  defaultMarkups: [],
  hasSeededSampleData: true,
};
const mergedSet = mergeSettings(
  setBase,
  { ...setBase, companyName: 'New Co' },
  { ...setBase, defaultPreparedBy: 'Aravinth' }
);
assert.equal(mergedSet.companyName, 'New Co');
assert.equal(mergedSet.defaultPreparedBy, 'Aravinth');

// 17. Quote Tracking GST-exclusive calculations (no double GST, clamping, zero values)
const qCalc = calculateQuoteTotals({
  boqValue: 100000,
  designFee: 15000,
  pmcFee: 5000,
  gstRate: 18,
});
assert.equal(qCalc.baseQuoteValue, 120000);
assert.equal(qCalc.gstRate, 18);
assert.equal(qCalc.gstAmount, 21600);
assert.equal(qCalc.totalValue, 141600);

const qZero = calculateQuoteTotals({ boqValue: -500, designFee: 0, pmcFee: 0, gstRate: 18 });
assert.equal(qZero.baseQuoteValue, 0);
assert.equal(qZero.gstAmount, 0);
assert.equal(qZero.totalValue, 0);

const qClamp = calculateQuoteTotals({ boqValue: 1000, designFee: 0, pmcFee: 0, gstRate: 150 });
assert.equal(qClamp.gstRate, 100);
assert.equal(qClamp.gstAmount, 1000);
assert.equal(qClamp.totalValue, 2000);

// 18. Quote ID & BOQ Version generators + revision deduplication
assert.equal(generateNextQuoteId([]), 'QT-0001');
assert.equal(generateNextQuoteId(['QT-0004', 'QT-0012']), 'QT-0013');
assert.equal(parseBoqVersionNumber('V1'), 1);
assert.equal(parseBoqVersionNumber('v3'), 3);
assert.equal(parseBoqVersionNumber('Rev 2'), 2);
assert.equal(suggestNextBoqVersion(['V1']), 'V2');
assert.equal(suggestNextBoqVersion(['V1', 'V2', 'V3']), 'V4');

const baseQuote: QuoteRecord = {
  id: 'q1',
  quoteId: 'QT-0001',
  firmName: 'Acme Corp',
  projectName: 'HQ Fit-Out',
  boqVersion: 'V1',
  revisionGroupId: 'grp_acme',
  dateSubmitted: '2026-10-10',
  dateDrawingReceived: '2026-10-01',
  status: 'Under Negotiation',
  boqType: 'Pakka',
  boqValue: 100000,
  designFee: 10000,
  pmcFee: 5000,
  gstRate: 18,
  gstAmount: 20700,
  totalValue: 135700,
  remarks: 'Initial submission',
  archived: false,
  linkedAnalysisIds: ['ra_a'],
  customFields: {},
  createdAt: '2026-10-10T10:00:00.000Z',
  updatedAt: '2026-10-10T10:00:00.000Z',
};
const quoteV2: QuoteRecord = {
  ...baseQuote,
  id: 'q2',
  quoteId: 'QT-0002',
  boqVersion: 'V2',
  parentQuoteId: 'q1',
  dateSubmitted: '2026-10-20',
  status: 'Won',
  boqValue: 120000,
  gstAmount: 24300,
  totalValue: 159300,
  createdAt: '2026-10-20T10:00:00.000Z',
  updatedAt: '2026-10-21T10:00:00.000Z',
};
const quoteDropped: QuoteRecord = {
  ...baseQuote,
  id: 'q3',
  quoteId: 'QT-0003',
  firmName: 'Beta Ltd',
  projectName: 'Retail Store',
  revisionGroupId: 'grp_beta',
  dateSubmitted: '2026-11-05',
  status: 'Dropped',
  boqType: 'Google Sheet',
  boqValue: 50000,
  designFee: 0,
  pmcFee: 0,
  gstAmount: 9000,
  totalValue: 59000,
};
const quotePending: QuoteRecord = {
  ...baseQuote,
  id: 'q4',
  quoteId: 'QT-0004',
  firmName: 'Gamma Inc',
  projectName: 'Branch Office',
  revisionGroupId: 'grp_gamma',
  dateSubmitted: '2026-11-15',
  status: 'BOQ Pending',
  boqType: 'Client Provided BOQ',
  boqValue: 80000,
  designFee: 0,
  pmcFee: 0,
  gstAmount: 14400,
  totalValue: 94400,
};
const quoteArchived: QuoteRecord = {
  ...baseQuote,
  id: 'q5',
  quoteId: 'QT-0005',
  revisionGroupId: 'grp_arch',
  status: 'Won',
  archived: true,
  totalValue: 999999,
};

const sampleQuotes = [baseQuote, quoteV2, quoteDropped, quotePending, quoteArchived];
const latestActive = getLatestVersionQuotes(sampleQuotes.filter((q) => !q.archived));
assert.equal(latestActive.length, 3); // q2 replaces q1, plus q3 and q4
assert.ok(latestActive.some((q) => q.id === 'q2'));
assert.ok(!latestActive.some((q) => q.id === 'q1'));
assert.deepEqual(
  getQuoteRevisionHistory(sampleQuotes, quoteV2).map((q) => q.id),
  ['q1', 'q2']
);

// 19. Quote Dashboard KPIs (win rate excludes Pending/Negotiation, latest vs all mode, zero closed)
const dashLatest = computeQuoteDashboardMetrics(sampleQuotes, { versionMode: 'latest' });
assert.equal(dashLatest.totalQuotes, 3);
assert.equal(dashLatest.wonQuotes, 1);
assert.equal(dashLatest.droppedQuotes, 1);
assert.equal(dashLatest.boqPending, 1);
assert.equal(dashLatest.underNegotiation, 0);
assert.equal(dashLatest.totalQuotedValue, 159300 + 59000 + 94400);
assert.equal(dashLatest.totalWonValue, 159300);
assert.equal(dashLatest.winRate, 50); // 1 / (1 + 1) * 100

const dashAll = computeQuoteDashboardMetrics(sampleQuotes, { versionMode: 'all' });
assert.equal(dashAll.totalQuotes, 4); // excludes archived q5
assert.equal(dashAll.underNegotiation, 1);
assert.equal(dashAll.totalQuotedValue, 135700 + 159300 + 59000 + 94400);

const dashNoClosed = computeQuoteDashboardMetrics([quotePending], { versionMode: 'latest' });
assert.equal(dashNoClosed.winRate, null);

const filteredFirm = filterQuotes(sampleQuotes, {
  search: '',
  status: 'All',
  boqType: 'All',
  firmName: 'Acme Corp',
  dateFrom: '',
  dateTo: '',
  includeArchived: false,
});
assert.equal(filteredFirm.length, 2);

// 20. Spreadsheet date parsing, column mapping, import preview & duplicate strategies
assert.equal(parseSpreadsheetDate(46022), '2025-12-31'); // Excel serial check
assert.equal(parseSpreadsheetDate('15/10/2026'), '2026-10-15');
assert.equal(parseSpreadsheetDate('2026-10-15'), '2026-10-15');
assert.equal(parseSpreadsheetDate('not-a-date'), null);

const quoteCustomCols: CustomColumnDefinition[] = [
  {
    id: 'cc_q_tender',
    scope: 'quote',
    name: 'Site Visit Done',
    dataType: 'checkbox',
    calcRule: 'informational',
    createdAt: '',
    updatedAt: '',
  },
];
const detectedMap = autoDetectQuoteColumnMapping(
  ['Quote ID', 'Client Firm', 'Project', 'Version', 'Submission Date', 'Status', 'BOQ Type', 'BOQ Value', 'GST %', 'Site Visit Done'],
  quoteCustomCols
);
assert.equal(detectedMap.quoteId, 'Quote ID');
assert.equal(detectedMap.firmName, 'Client Firm');
assert.equal(detectedMap['custom:cc_q_tender'], 'Site Visit Done');

const previewRows = buildQuoteImportPreview(
  [
    {
      'Quote ID': 'QT-0002', // duplicate of quoteV2
      'Client Firm': 'Acme Corp',
      Project: 'HQ Fit-Out',
      Version: 'V2',
      'Submission Date': '20/10/2026',
      Status: 'Won',
      'BOQ Type': 'Pakka',
      'BOQ Value': '130000',
      'GST %': '18',
      'Site Visit Done': 'Yes',
    },
    {
      'Quote ID': 'QT-0099',
      'Client Firm': 'Delta Studios',
      Project: 'Flagship Showroom',
      Version: 'V1',
      'Submission Date': 46022,
      Status: 'Under Negotiation',
      'BOQ Type': 'Google Sheet',
      'BOQ Value': '250000',
      'GST %': '18',
      'Site Visit Done': 'No',
    },
    {
      'Quote ID': 'QT-0100',
      'Client Firm': '', // missing required firm name
      Project: 'Bad Row',
      'BOQ Value': '1000',
    },
  ],
  detectedMap,
  {
    existingQuotes: sampleQuotes,
    customColumns: quoteCustomCols,
    defaultGstRate: 18,
  }
);
assert.equal(previewRows.length, 3);
assert.equal(previewRows[0].isDuplicate, true);
assert.equal(previewRows[0].record.customFields.cc_q_tender, true);
assert.equal(previewRows[1].errors.length, 0);
assert.equal(previewRows[1].record.dateSubmitted, '2025-12-31');
assert.equal(previewRows[1].record.customFields.cc_q_tender, false);
assert.ok(previewRows[2].errors.length > 0);
// Mark row 2 as non-skipped to verify failed count vs skipped count
const previewWithFailed = previewRows.map((r, i) => (i === 2 ? { ...r, skip: false } : r));

const batchSkip = resolveQuoteImportBatch(previewWithFailed, sampleQuotes, 'skip');
assert.equal(batchSkip.summary.imported, 1);
assert.equal(batchSkip.summary.skipped, 1);
assert.equal(batchSkip.summary.failed, 1);

const batchUpdate = resolveQuoteImportBatch(previewWithFailed, sampleQuotes, 'update');
assert.equal(batchUpdate.summary.updated, 1);
assert.equal(batchUpdate.summary.imported, 1);
assert.equal(batchUpdate.recordsToSave.find((q) => q.id === 'q2')?.boqValue, 130000);

const batchNew = resolveQuoteImportBatch(previewWithFailed, sampleQuotes, 'import_new');
assert.equal(batchNew.summary.imported, 2);
assert.equal(batchNew.summary.updated, 0);

// 21. CSV escaping with commas, quotes, multiline text & custom checkbox columns
assert.equal(csvEscapeCell('A, "B"\nC'), '"A, ""B""\nC"');
const csvText = buildQuotesCsvString(
  [{ ...baseQuote, remarks: 'Line 1\n"Line 2", ok', customFields: { cc_q_tender: true } }],
  quoteCustomCols
);
assert.ok(csvText.includes('Site Visit Done'));
assert.ok(csvText.includes('"Line 1\n""Line 2"", ok"'));
assert.ok(csvText.includes(',Yes'));

// 22. Backward-compatible JSON backup validation & 3-way mergeQuoteRecord
const legacyBackup = validateBackupPayload({
  materials: [],
  labour: [],
  analyses: [],
  customColumns: [],
  settings: {},
});
assert.equal(legacyBackup.valid, true);
assert.deepEqual(legacyBackup.payload?.quotes, []);

const withQuotesBackup = validateBackupPayload({
  materials: [],
  labour: [],
  analyses: [],
  quotes: [baseQuote],
  customColumns: [],
  settings: {},
});
assert.equal(withQuotesBackup.valid, true);
assert.equal(withQuotesBackup.payload?.quotes?.length, 1);

const mergedQ = mergeQuoteRecord(
  baseQuote,
  { ...baseQuote, boqValue: 150000, customFields: { cc_q_tender: true } },
  { ...baseQuote, remarks: 'Teammate note', status: 'Won' }
);
assert.equal(mergedQ.boqValue, 150000);
assert.equal(mergedQ.remarks, 'Teammate note');
assert.equal(mergedQ.status, 'Won');
assert.equal(mergedQ.customFields.cc_q_tender, true);
// Totals recalculated strictly GST-exclusive: (150000 + 10000 + 5000) * 1.18 = 194700
assert.equal(mergedQ.gstAmount, 29700);
assert.equal(mergedQ.totalValue, 194700);

// 23. Project Commercial Tracker: revised value, PO GST, allocations, reversals & no double-counting
const commProj: CommercialProject = {
  id: 'proj_1',
  projectCode: 'PRJ-0001',
  projectName: 'Alpha Office Fit-Out',
  clientName: 'Alpha Corp',
  location: 'Bengaluru',
  projectManager: 'Aravinth',
  awardedValue: 1000000,
  approvedVariationValue: 200000,
  targetBudget: 850000,
  startDate: '2026-10-01',
  expectedCompletionDate: '2027-01-31',
  status: 'Active',
  remarks: '',
  customFields: {},
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
};
assert.equal(getProjectRevisedValue(commProj), 1200000);

const poVals = calculatePoValues({ valueBeforeGst: 100000, gstRate: 18 });
assert.equal(poVals.gstAmount, 18000);
assert.equal(poVals.totalValueInclGst, 118000);

const poA: PurchaseOrder = {
  id: 'po_a',
  poNumber: 'PO-0001',
  poDate: '2026-10-05',
  projectId: 'proj_1',
  vendorName: 'Vendor X',
  description: 'Flooring & Marble',
  valueBeforeGst: 300000,
  gstRate: 18,
  gstAmount: 54000,
  totalValueInclGst: 354000,
  adjustmentAmount: 0,
  requiredPaymentDate: '2026-10-25',
  status: 'Open',
  remarks: '',
  createdAt: '2026-10-05T00:00:00.000Z',
  updatedAt: '2026-10-05T00:00:00.000Z',
};
const poB: PurchaseOrder = {
  ...poA,
  id: 'po_b',
  poNumber: 'PO-0002',
  description: 'Partitions',
  valueBeforeGst: 200000,
  gstAmount: 36000,
  totalValueInclGst: 236000,
};
const poCancelled: PurchaseOrder = {
  ...poA,
  id: 'po_c',
  poNumber: 'PO-0003',
  status: 'Cancelled',
  valueBeforeGst: 500000,
  gstAmount: 90000,
  totalValueInclGst: 590000,
};
assert.equal(getPoApplicableValue(poCancelled, 'incl_gst'), 0);
assert.equal(getPoApplicableValue(poA, 'excl_gst'), 300000);
assert.equal(getPoApplicableValue(poA, 'incl_gst'), 354000);

// Posted multi-PO payment + partial unallocated remainder + Draft payment (must NOT reduce outstanding)
const payMulti: PaymentRecord = {
  id: 'pay_1',
  paymentRef: 'PAY-0001',
  paymentDate: '2026-10-12',
  projectId: 'proj_1',
  vendorName: 'Vendor X',
  description: 'Progress payment',
  category: 'Material',
  amount: 200000,
  method: 'NEFT',
  transactionRef: 'UTR123',
  allocations: [
    { poId: 'po_a', amount: 120000 },
    { poId: 'po_b', amount: 50000 },
  ],
  status: 'Posted',
  remarks: '',
  createdAt: '2026-10-12T00:00:00.000Z',
  updatedAt: '2026-10-12T00:00:00.000Z',
};
const payDraft: PaymentRecord = {
  ...payMulti,
  id: 'pay_draft',
  paymentRef: 'PAY-0002',
  amount: 99999,
  allocations: [{ poId: 'po_a', amount: 99999 }],
  status: 'Draft',
};
assert.equal(getPaymentAllocationSum(payMulti), 170000);
assert.equal(getPaymentUnallocated(payMulti), 30000);
assert.equal(getPoAllocatedPayments('po_a', [payMulti, payDraft]), 120000);
assert.equal(getPoAllocatedPayments('po_b', [payMulti, payDraft]), 50000);

// Over-allocation check returns negative unallocated
const payOver: PaymentRecord = {
  ...payMulti,
  id: 'pay_over',
  amount: 100000,
  allocations: [{ poId: 'po_a', amount: 125000 }],
};
assert.equal(getPaymentUnallocated(payOver), -25000);

// Explicit reversal record restores PO outstanding while keeping audit trail
const payToReverse: PaymentRecord = {
  ...payMulti,
  id: 'pay_orig',
  paymentRef: 'PAY-0003',
  amount: 40000,
  allocations: [{ poId: 'po_a', amount: 40000 }],
  status: 'Posted',
};
const payReversal: PaymentRecord = {
  ...payToReverse,
  id: 'pay_rev',
  paymentRef: 'REV-0003',
  amount: -40000,
  allocations: [{ poId: 'po_a', amount: -40000 }],
  reversesPaymentId: 'pay_orig',
  status: 'Posted',
};
assert.equal(getPoAllocatedPayments('po_a', [payMulti, payToReverse, payReversal]), 120000);

// 24. OtherProjectCost inclusion rules (no PO double-counting, exclude Payment Only & Informational)
const costIncluded: OtherProjectCost = {
  id: 'c_inc',
  costRef: 'CST-0001',
  costDate: '2026-10-15',
  projectId: 'proj_1',
  category: 'Transport',
  description: 'Site shifting',
  vendorName: 'Logistics Co',
  amountBeforeGst: 50000,
  gstAmount: 9000,
  totalAmount: 59000,
  entryType: 'Project Cost',
  includeInMargin: true,
  remarks: '',
  createdAt: '2026-10-15T00:00:00.000Z',
  updatedAt: '2026-10-15T00:00:00.000Z',
};
const costPoLinked: OtherProjectCost = {
  ...costIncluded,
  id: 'c_po',
  linkedPoId: 'po_a',
};
const costPaymentOnly: OtherProjectCost = {
  ...costIncluded,
  id: 'c_pay',
  entryType: 'Payment Only',
};
const costInfo: OtherProjectCost = {
  ...costIncluded,
  id: 'c_info',
  entryType: 'Informational',
};
assert.equal(isOtherCostIncludedInMargin(costIncluded), true);
assert.equal(isOtherCostIncludedInMargin(costPoLinked), false);
assert.equal(isOtherCostIncludedInMargin(costPaymentOnly), false);
assert.equal(isOtherCostIncludedInMargin(costInfo), false);
assert.equal(getOtherCostApplicableAmount(costIncluded, 'excl_gst'), 50000);
assert.equal(getOtherCostApplicableAmount(costIncluded, 'incl_gst'), 59000);

// 25. Project commercial summary & all 3 margin modes + zero-awarded N/A
const allCosts = [costIncluded, costPoLinked, costPaymentOnly, costInfo];
const prLine1 = buildPaymentRequestLineFromPo(poA, [payMulti], [], 'incl_gst', 100000);
const prTotalsInit = computePaymentRequestTotals([prLine1], false, 0, 'incl_gst');
const prExisting: PaymentRequestRecord = {
  id: 'pr_1',
  requestNumber: 'PRQ-0001',
  requestDate: '2026-10-20',
  projectId: 'proj_1',
  clientName: 'Alpha Corp',
  vendorName: 'Vendor X',
  vendorContact: '',
  requestedBy: 'Aravinth',
  requiredPaymentDate: '2026-10-28',
  priority: 'Normal',
  paymentMethod: 'NEFT',
  bankDetails: '',
  gstBasis: 'incl_gst',
  isAdvance: false,
  advanceAmount: 0,
  purpose: 'Progress bill 1',
  lines: [prLine1],
  totalPoValueSnapshot: prTotalsInit.totalPoValue,
  totalPreviousPaymentsSnapshot: prTotalsInit.totalPreviousPayments,
  totalOutstandingBeforeSnapshot: prTotalsInit.totalOutstandingBefore,
  totalPriorPendingSnapshot: prTotalsInit.totalPriorPending,
  totalRequestedAmount: prTotalsInit.totalRequestedAmount,
  totalProjectedAfterSnapshot: prTotalsInit.totalProjectedAfter,
  overOutstandingConfirmed: false,
  status: 'Submitted',
  preparedBy: 'Aravinth',
  checkedBy: '',
  approvedBy: '',
  remarks: '',
  history: [],
  createdAt: '2026-10-20T00:00:00.000Z',
  updatedAt: '2026-10-20T00:00:00.000Z',
};

// Payment Request NEVER reduces PO outstanding
const snapA = computePoSnapshot(poA, [payMulti, payDraft], [prExisting], 'incl_gst');
assert.equal(snapA.actualPaid, 120000);
assert.equal(snapA.outstandingAmount, 234000); // 354000 - 120000 (PR 100k NOT subtracted!)
assert.equal(snapA.priorPendingApprovedRequests, 100000);
assert.equal(getPoPriorPendingApprovedRequests('po_a', [prExisting]), 100000);

const commSummaryPoPlus = computeProjectCommercials(
  commProj,
  [poA, poB, poCancelled],
  [payMulti, payDraft],
  allCosts,
  [prExisting],
  { marginMode: 'po_plus_additional', defaultCostBasis: 'excl_gst', outstandingBasis: 'incl_gst' }
);
assert.equal(commSummaryPoPlus.revisedAwardedValue, 1200000);
assert.equal(commSummaryPoPlus.totalPoValueBeforeGst, 500000);
assert.equal(commSummaryPoPlus.totalPoValueInclGst, 590000);
assert.equal(commSummaryPoPlus.totalProjectPaymentsMade, 200000); // single posted payment counted ONCE
assert.equal(commSummaryPoPlus.totalPaymentsAgainstPos, 170000);
assert.equal(commSummaryPoPlus.totalOutstandingPoAmount, 420000); // 590000 - 170000
assert.equal(commSummaryPoPlus.additionalCostsIncluded, 50000);
assert.equal(commSummaryPoPlus.estimatedProjectCost, 550000); // 500k excl GST + 50k site shifting
assert.equal(commSummaryPoPlus.estimatedProjectProfit, 650000); // 1.2M - 550k (NEVER 1.2M - 200k cash!)
assert.equal(commSummaryPoPlus.estimatedMarginPercent, 54.17);

const commSummaryPoOnly = computeProjectCommercials(
  commProj,
  [poA, poB],
  [payMulti],
  allCosts,
  [prExisting],
  { marginMode: 'po_only', defaultCostBasis: 'excl_gst', outstandingBasis: 'incl_gst' }
);
assert.equal(commSummaryPoOnly.estimatedProjectCost, 500000);
assert.equal(commSummaryPoOnly.estimatedProjectProfit, 700000);

const commSummaryBudget = computeProjectCommercials(
  commProj,
  [poA, poB],
  [payMulti],
  allCosts,
  [prExisting],
  { marginMode: 'budget_based', defaultCostBasis: 'excl_gst', outstandingBasis: 'incl_gst' }
);
assert.equal(commSummaryBudget.estimatedProjectCost, 850000);
assert.equal(commSummaryBudget.estimatedProjectProfit, 350000);

// Zero awarded value -> margin % is null (N/A)
const zeroProj: CommercialProject = { ...commProj, id: 'proj_0', awardedValue: 0, approvedVariationValue: 0 };
const zeroSummary = computeProjectCommercials(zeroProj, [], [], [], []);
assert.equal(zeroSummary.estimatedMarginPercent, null);

// 26. Multi-PO & advance Payment Requests + stale PR detection
const lineA = buildPaymentRequestLineFromPo(poA, [payMulti], [prExisting], 'incl_gst', 150000);
const lineB = buildPaymentRequestLineFromPo(poB, [payMulti], [prExisting], 'incl_gst', 250000); // > 186k outstanding
const prTotals = computePaymentRequestTotals([lineA, lineB], false, 0, 'incl_gst');
assert.equal(prTotals.totalPoValue, 590000);
assert.equal(prTotals.totalPreviousPayments, 170000);
assert.equal(prTotals.totalOutstandingBefore, 420000);
assert.equal(prTotals.totalPriorPending, 100000);
assert.equal(prTotals.totalRequestedAmount, 400000);
assert.equal(prTotals.totalProjectedAfter, 20000);
assert.equal(prTotals.hasOverOutstandingLine, true);

const advTotals = computePaymentRequestTotals([], true, 75000, 'incl_gst');
assert.equal(advTotals.totalRequestedAmount, 75000);
assert.equal(advTotals.totalPoValue, 0);

// Stale PR detection after new posted payment
const payLater: PaymentRecord = {
  ...payMulti,
  id: 'pay_later',
  paymentRef: 'PAY-0009',
  amount: 50000,
  allocations: [{ poId: 'po_a', amount: 50000 }],
};
const staleCheck = detectStalePaymentRequest(prExisting, [poA, poB], [payMulti, payLater], [prExisting]);
assert.equal(staleCheck.isStale, true);
assert.equal(staleCheck.diffs.length, 1);
assert.equal(staleCheck.diffs[0].savedPaid, 120000);
assert.equal(staleCheck.diffs[0].livePaid, 170000);

// 27. Dashboard aggregation counts each Posted payment strictly once
const dashComm = computeCommercialDashboard(
  {
    projects: [commProj],
    purchaseOrders: [poA, poB, poCancelled],
    payments: [payMulti, payDraft],
    otherCosts: allCosts,
    paymentRequests: [prExisting],
  },
  {},
  { marginMode: 'po_plus_additional', defaultCostBasis: 'excl_gst', outstandingBasis: 'incl_gst' }
);
assert.equal(dashComm.totalPaymentsMade, 200000);
assert.equal(dashComm.totalOutstandingPoAmount, 420000);
assert.equal(dashComm.totalEstimatedProjectCost, 550000);
assert.equal(dashComm.totalEstimatedProjectProfit, 650000);
assert.equal(dashComm.totalActiveProjects, 1);
assert.equal(dashComm.paymentRequestsPending, 1);

// 28. Backward-compatible JSON backup validation includes commercial tracker arrays
const legacyNoComm = validateBackupPayload({
  materials: [],
  labour: [],
  analyses: [],
  customColumns: [],
  settings: {},
});
assert.equal(legacyNoComm.valid, true);
assert.deepEqual(legacyNoComm.payload?.commercialProjects, []);
assert.deepEqual(legacyNoComm.payload?.purchaseOrders, []);
assert.deepEqual(legacyNoComm.payload?.payments, []);
assert.deepEqual(legacyNoComm.payload?.otherCosts, []);
assert.deepEqual(legacyNoComm.payload?.paymentRequests, []);

// 29. findStaleRows detects code-linked rows (even without linkedLibraryId) and includes libraryCode
const codeLinkedRa: RateAnalysisRecord = {
  ...sampleRa,
  id: 'ra_code_stale',
  rows: [
    {
      id: 'rc_mat',
      resourceType: 'material',
      linkedLibraryCode: 'mat-0001', // lowercase code match, no linkedLibraryId
      description: 'Gypsum Board',
      specification: '',
      unit: 'Sft',
      quantity: 2,
      rate: 18,
      customFields: {},
    },
  ],
};
const codeStale = findStaleRows(codeLinkedRa, matLib, labLib);
assert.equal(codeStale.length, 1);
assert.equal(codeStale[0].libraryId, 'm1');
assert.equal(codeStale[0].libraryCode, 'MAT-0001');
assert.equal(codeStale[0].currentAppliedRate, 18);
assert.equal(codeStale[0].latestLibraryRate, 25);
assert.equal(codeStale[0].difference, 7);

// 30. syncRate: false preserves old snapshotted prices so stale-rate alerts stay active, while syncing metadata
const keepRateSync = syncAnalysesWithMaterial([syncBaseAnalysis], updatedMat, syncCustomCols, {
  syncWastage: true,
  syncRate: false,
});
assert.equal(keepRateSync.analyses[0].rows[0].rate, 50); // snapshotted rate preserved!
assert.equal(keepRateSync.analyses[0].rows[0].brand, 'Gyproc'); // make synced live
assert.equal(keepRateSync.analyses[0].rows[0].specification, '15mm Pink Board'); // spec synced live
assert.equal(keepRateSync.analyses[0].rows[0].customFields.cc_wastage_test, 8); // wastage synced live
const staleAfterKeep = findStaleRows(keepRateSync.analyses[0], [updatedMat], [updatedLab]);
assert.equal(staleAfterKeep.length, 2); // mat_s1 and lab_s1 both flagged!
// Explicit syncRate: true updates the rates and clears the stale alert
const applyRateSync = syncAnalysesWithLibraries(
  keepRateSync.analyses,
  [updatedMat],
  [updatedLab],
  syncCustomCols,
  { syncWastage: true, syncRate: true }
);
assert.equal(applyRateSync.analyses[0].rows[0].rate, 78);
assert.equal(applyRateSync.analyses[0].rows[2].rate, 35);
assert.equal(findStaleRows(applyRateSync.analyses[0], [updatedMat], [updatedLab]).length, 0);

// 31. Petty Cash Ledger balances mapped to OtherProjectCost.paidBy (case-insensitive trimmed)
const pcEntries: PettyCashEntry[] = [
  {
    id: 'pc1',
    entryRef: 'PC-0001',
    entryDate: '2026-12-01',
    holderName: 'Ramesh',
    entryType: 'Received',
    amount: 25000,
    projectId: 'proj_1',
    method: 'Cash',
    referenceRef: 'VCH-01',
    description: 'Initial site float',
    remarks: '',
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
  },
  {
    id: 'pc2',
    entryRef: 'PC-0002',
    entryDate: '2026-12-05',
    holderName: '  ramesh  ',
    entryType: 'Returned',
    amount: 3000,
    method: 'Cash',
    referenceRef: 'VCH-02',
    description: 'Returned surplus',
    remarks: '',
    createdAt: '2026-12-05T09:00:00.000Z',
    updatedAt: '2026-12-05T09:00:00.000Z',
  },
  {
    id: 'pc3',
    entryRef: 'PC-0003',
    entryDate: '2026-12-06',
    holderName: 'RAMESH',
    entryType: 'Adjustment',
    amount: -500,
    method: 'Cash',
    referenceRef: 'ADJ-01',
    description: 'Rounding shortage',
    remarks: '',
    createdAt: '2026-12-06T09:00:00.000Z',
    updatedAt: '2026-12-06T09:00:00.000Z',
  },
];
const pcOtherCosts: OtherProjectCost[] = [
  {
    id: 'oc_pc1',
    costRef: 'CST-0101',
    costDate: '2026-12-03',
    projectId: 'proj_1',
    category: 'Site Expenses',
    description: 'Hardware & fasteners',
    vendorName: 'Local Hardware',
    paidBy: 'ramesh',
    amountBeforeGst: 10000,
    gstAmount: 1800,
    totalAmount: 11800,
    includeInMargin: true,
    entryType: 'Project Cost',
    remarks: '',
    createdAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:00:00.000Z',
  },
  {
    id: 'oc_pc2',
    costRef: 'CST-0102',
    costDate: '2026-12-04',
    projectId: 'proj_1',
    category: 'Transport',
    description: 'Emergency tempo',
    vendorName: 'Tempo Wala',
    paidBy: 'Suresh', // Only in OtherProjectCost — negative reimbursement due balance!
    amountBeforeGst: 4000,
    gstAmount: 0,
    totalAmount: 4000,
    includeInMargin: true,
    entryType: 'Project Cost',
    remarks: '',
    createdAt: '2026-12-04T10:00:00.000Z',
    updatedAt: '2026-12-04T10:00:00.000Z',
  },
  {
    id: 'oc_pc3',
    costRef: 'CST-0103',
    costDate: '2026-12-04',
    projectId: 'proj_1',
    category: 'Other',
    description: 'Unassigned bank expense',
    vendorName: 'Utility Co',
    amountBeforeGst: 2000,
    gstAmount: 0,
    totalAmount: 2000,
    includeInMargin: true,
    entryType: 'Project Cost',
    remarks: '',
    createdAt: '2026-12-04T11:00:00.000Z',
    updatedAt: '2026-12-04T11:00:00.000Z',
  },
];

const pcIncl = computePettyCashBalances(pcEntries, pcOtherCosts, { costBasis: 'incl_gst' });
assert.equal(pcIncl.holders.length, 2);
const rameshBal = pcIncl.holders.find((h) => h.holderKey === 'ramesh');
const sureshBal = pcIncl.holders.find((h) => h.holderKey === 'suresh');
assert.ok(rameshBal);
assert.ok(sureshBal);
assert.equal(rameshBal.cashReceived, 25000);
assert.equal(rameshBal.cashReturned, 3000);
assert.equal(rameshBal.adjustments, -500);
assert.equal(rameshBal.spentFromOtherCosts, 11800);
assert.equal(rameshBal.balance, 9700); // 25000 - 3000 - 500 - 11800
assert.equal(rameshBal.entryCount, 3);
assert.equal(rameshBal.costCount, 1);
assert.equal(sureshBal.balance, -4000); // reimbursement due
assert.equal(pcIncl.netBalance, 5700); // 9700 - 4000
assert.equal(pcIncl.unmappedCostsCount, 1);
assert.equal(pcIncl.unmappedCostsAmount, 2000);

// Excl. GST basis toggle
const pcExcl = computePettyCashBalances(pcEntries, pcOtherCosts, { costBasis: 'excl_gst' });
assert.equal(pcExcl.holders.find((h) => h.holderKey === 'ramesh')?.balance, 11500);

// 32. Combined chronological running statement for Ramesh
const rameshStmt = buildPettyCashStatement(pcEntries, pcOtherCosts, {
  holderFilter: 'Ramesh',
  costBasis: 'incl_gst',
});
assert.equal(rameshStmt.length, 4);
assert.equal(rameshStmt[0].ref, 'PC-0001');
assert.equal(rameshStmt[0].runningBalance, 25000);
assert.equal(rameshStmt[1].ref, 'CST-0101');
assert.equal(rameshStmt[1].runningBalance, 13200);
assert.equal(rameshStmt[2].ref, 'PC-0002');
assert.equal(rameshStmt[2].runningBalance, 10200);
assert.equal(rameshStmt[3].ref, 'PC-0003');
assert.equal(rameshStmt[3].runningBalance, 9700);

// 33. Backup payload backward compatibility defaults pettyCashEntries to []
assert.deepEqual(legacyNoComm.payload?.pettyCashEntries, []);

// 34. Multi-project, multi-vendor, multi-PO + Without-PO Payment Request calculations & metadata
const mixProjA: CommercialProject = {
  id: 'mp_a',
  projectCode: 'PRJ-A',
  projectName: 'Tower Alpha',
  clientName: 'Alpha Corp',
  location: 'Mumbai',
  projectManager: 'PM1',
  awardedValue: 1000000,
  approvedVariationValue: 0,
  targetBudget: 800000,
  startDate: '2026-01-01',
  expectedCompletionDate: '2026-06-01',
  status: 'Active',
  remarks: '',
  customFields: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const mixProjB: CommercialProject = {
  ...mixProjA,
  id: 'mp_b',
  projectCode: 'PRJ-B',
  projectName: 'Villa Beta',
  clientName: 'Beta Ltd',
};
const mixPoA: PurchaseOrder = {
  id: 'mpo_1',
  poNumber: 'PO-101',
  poDate: '2026-12-01',
  projectId: 'mp_a',
  vendorName: 'Wood Craft',
  vendorContact: '',
  description: 'Plywood supply',
  valueBeforeGst: 100000,
  gstRate: 18,
  gstAmount: 18000,
  totalValueInclGst: 118000,
  adjustmentAmount: 0,
  requiredPaymentDate: '',
  status: 'Open',
  remarks: '',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const mixPoB: PurchaseOrder = {
  ...mixPoA,
  id: 'mpo_2',
  poNumber: 'PO-202',
  projectId: 'mp_b',
  vendorName: 'Glass Works',
  description: 'Toughened glass',
  valueBeforeGst: 50000,
  gstRate: 18,
  gstAmount: 9000,
  totalValueInclGst: 59000,
};
const mixPayments: PaymentRecord[] = [
  {
    id: 'mpay_1',
    paymentRef: 'PAY-101',
    paymentDate: '2026-12-02',
    projectId: 'mp_a',
    vendorName: 'Wood Craft',
    description: 'Part payment',
    category: 'Material',
    amount: 18000,
    method: 'Bank Transfer',
    transactionRef: 'UTR1',
    allocations: [{ poId: 'mpo_1', amount: 18000 }],
    status: 'Posted',
    remarks: '',
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
  },
];
const mixLineA = buildPaymentRequestLineFromPo(mixPoA, mixPayments, [], 'incl_gst', 40000, undefined, '', mixProjA.projectName);
const mixLineB = buildPaymentRequestLineFromPo(mixPoB, mixPayments, [], 'incl_gst', 59000, undefined, '', mixProjB.projectName);
const mixNonPo = buildNonPoPaymentRequestLine({
  id: 'nonpo_1',
  projectId: 'mp_b',
  projectName: mixProjB.projectName,
  vendorName: 'Site Electrician',
  referenceNo: 'BILL-77',
  date: '2026-12-10',
  description: 'Urgent cabling work',
  requestedAmount: 250000, // Large value should NOT trigger PO over-outstanding warning
  remarks: 'No PO raised',
});
const mixTotals = computePaymentRequestTotals([mixLineA, mixLineB, mixNonPo], false, 0, 'incl_gst');
assert.equal(mixTotals.poLineCount, 2);
assert.equal(mixTotals.nonPoLineCount, 1);
assert.equal(mixTotals.totalPoValue, 177000); // 118000 + 59000
assert.equal(mixTotals.totalPreviousPayments, 18000);
assert.equal(mixTotals.totalOutstandingBefore, 159000); // 100000 + 59000
assert.equal(mixTotals.totalPoRequestedAmount, 99000); // 40000 + 59000
assert.equal(mixTotals.totalNonPoAmount, 250000);
assert.equal(mixTotals.totalRequestedAmount, 349000); // 99000 + 250000
assert.equal(mixTotals.totalProjectedAfter, 60000); // 159000 - 99000 (non-PO excluded!)
assert.equal(mixTotals.hasOverOutstandingLine, false);

const mixPrRecord: PaymentRequestRecord = {
  id: 'mpr_1',
  requestNumber: 'PRQ-0099',
  requestDate: '2026-12-10',
  projectId: 'mp_a',
  clientName: '',
  vendorName: 'Multiple Vendors (3)',
  vendorContact: '',
  requestedBy: 'Tester',
  requiredPaymentDate: '',
  priority: 'Normal',
  paymentMethod: 'Bank Transfer',
  bankDetails: '',
  purpose: 'Mixed sheet',
  remarks: '',
  preparedBy: 'Tester',
  checkedBy: '',
  approvedBy: '',
  status: 'Draft',
  isAdvance: false,
  advanceAmount: 0,
  gstBasis: 'incl_gst',
  lines: [mixLineA, mixLineB, mixNonPo],
  totalPoValueSnapshot: mixTotals.totalPoValue,
  totalPreviousPaymentsSnapshot: mixTotals.totalPreviousPayments,
  totalOutstandingBeforeSnapshot: mixTotals.totalOutstandingBefore,
  totalPriorPendingSnapshot: mixTotals.totalPriorPending,
  totalRequestedAmount: mixTotals.totalRequestedAmount,
  totalProjectedAfterSnapshot: mixTotals.totalProjectedAfter,
  overOutstandingConfirmed: false,
  history: [],
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z',
};
const mixMeta = getPaymentRequestDisplayMeta(mixPrRecord, [mixProjA, mixProjB]);
assert.equal(mixMeta.projectLabel, 'Multiple Projects (2)');
assert.equal(mixMeta.vendorLabel, 'Multiple Vendors (3)');
assert.equal(mixMeta.poCount, 2);
assert.equal(mixMeta.nonPoCount, 1);
assert.equal(mixMeta.typeSummary, '2 PO · 1 Without PO');
// Stale detector skips Without-PO line cleanly
assert.equal(detectStalePaymentRequest(mixPrRecord, [mixPoA, mixPoB], mixPayments, []).isStale, false);

// 35. Unified Master Commercial CSV template parsing & cross-linking across all 5 registers (even reversed row order)
assert.equal(MASTER_CSV_HEADERS.length, 25);
assert.equal(MASTER_CSV_SAMPLE_ROWS.length, 5);
const sampleCsvText = buildMasterCsvTemplateString(true);
assert.match(sampleCsvText, /Record Type,Ref Code,Date,Project Code/);
assert.equal(normalizeMasterRecordType('OTHER_COST'), 'other_cost');
assert.equal(normalizeMasterRecordType('petty cash'), 'petty_cash');
assert.equal(normalizeMasterRecordType('Purchase Order'), 'po');

const masterRowObjects = [...MASTER_CSV_SAMPLE_ROWS]
  .reverse() // Intentionally reversed: PETTY CASH -> OTHER COST -> PAYMENT -> PO -> PROJECT
  .map((arr) => {
    const obj: Record<string, unknown> = {};
    MASTER_CSV_HEADERS.forEach((h, idx) => {
      obj[h] = arr[idx] ?? '';
    });
    return obj;
  });
masterRowObjects.push({ 'Record Type': 'INVALID_TYPE', Description: 'Should flag error' });

const masterPlan = buildCommercialMasterImportPlan(masterRowObjects, {
  projects: [],
  purchaseOrders: [],
  payments: [],
  otherCosts: [],
  pettyCashEntries: [],
});
assert.equal(masterPlan.projects.length, 1);
assert.equal(masterPlan.pos.length, 1);
assert.equal(masterPlan.payments.length, 1);
assert.equal(masterPlan.otherCosts.length, 1);
assert.equal(masterPlan.pettyCash.length, 1);
assert.equal(masterPlan.unknownRows.length, 1);
assert.equal(masterPlan.totalErrors, 1); // Only the INVALID_TYPE row

const impProj = masterPlan.projects[0].record;
const impPo = masterPlan.pos[0].record;
const impPay = masterPlan.payments[0].record;
const impCost = masterPlan.otherCosts[0].record;
const impPc = masterPlan.pettyCash[0].record;

assert.equal(impPo.projectId, impProj.id);
assert.equal(impPo.gstAmount, 72000);
assert.equal(impPo.totalValueInclGst, 472000);
assert.equal(impPay.projectId, impProj.id);
assert.equal(impPay.status, 'Posted');
assert.equal(impPay.allocations[0]?.poId, impPo.id);
assert.equal(impPay.allocations[0]?.amount, 200000);
assert.equal(impCost.projectId, impProj.id);
assert.equal(impCost.paidBy, 'Ramesh');
assert.equal(impCost.totalAmount, 14160);
assert.equal(impPc.projectId, impProj.id);
assert.equal(impPc.holderName, 'Ramesh');
assert.equal(impPc.amount, 30000);

const impDash = computeCommercialDashboard(
  {
    projects: [impProj],
    purchaseOrders: [impPo],
    payments: [impPay],
    otherCosts: [impCost],
    paymentRequests: [],
  },
  {},
  { marginMode: 'po_plus_additional', defaultCostBasis: 'excl_gst', outstandingBasis: 'incl_gst' }
);
assert.equal(impDash.totalRevisedAwardedValue, 2650000);
assert.equal(impDash.totalPoValueBeforeGst, 400000);
assert.equal(impDash.totalPoValueInclGst, 472000);
assert.equal(impDash.totalPaymentsMade, 200000);
assert.equal(impDash.totalOutstandingPoAmount, 272000);

const impPcBal = computePettyCashBalances([impPc], [impCost], { costBasis: 'incl_gst' });
assert.equal(impPcBal.holders[0]?.holderName, 'Ramesh');
assert.equal(impPcBal.holders[0]?.balance, 15840); // 30000 - 14160

// 35. Attached Master Project Data CSV full import (0 errors, cancelled POs allowed) + Duplicate Cleanup
const masterCsvBuf = fs.readFileSync('public/assets/aistudio/FitOutRate_Master_Project_Data_CSV_04838cc6.csv');
const masterWb = XLSX.read(masterCsvBuf, { type: 'buffer', raw: false });
const masterSheetRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
  masterWb.Sheets[masterWb.SheetNames[0]],
  { defval: '' }
);
const realPlan = buildCommercialMasterImportPlan(
  masterSheetRows,
  { projects: [], purchaseOrders: [], payments: [], otherCosts: [], pettyCashEntries: [] },
  'skip'
);
assert.equal(realPlan.totalRows, 1980);
assert.equal(realPlan.unknownRows.length, 0);
assert.equal(realPlan.totalErrors, 0, 'Cancelled POs with blank amounts should import without errors');
assert.equal(realPlan.projects.length, 48);
assert.equal(realPlan.pos.length, 561);
assert.equal(realPlan.payments.length, 697);
assert.equal(realPlan.otherCosts.length, 640);
assert.equal(realPlan.pettyCash.length, 34);

const realDupScan = scanCommercialDuplicates({
  projects: realPlan.projects.map((x) => x.record),
  purchaseOrders: realPlan.pos.map((x) => x.record),
  payments: realPlan.payments.map((x) => x.record),
  otherCosts: realPlan.otherCosts.map((x) => x.record),
  pettyCashEntries: realPlan.pettyCash.map((x) => x.record),
});
assert.equal(realDupScan.purchaseOrders.length, 1);
assert.equal(realDupScan.purchaseOrders[0].items[0].code, 'CREDWORKS-PO-00053'); // Open kept
assert.equal(realDupScan.purchaseOrders[0].items[1].code, 'CREDMILL-PO-00101'); // Cancelled flagged
assert.equal(realDupScan.otherCosts.length, 1);
const dupCostCodes = realDupScan.otherCosts[0].items.map((x) => x.code).sort();
assert.deepEqual(dupCostCodes, ['CST-0611', 'CST-0613']);
assert.equal(realDupScan.exactExtraCount, 2);
const autoDeleteIds = getRecommendedDuplicateDeleteIds([
  ...realDupScan.projects,
  ...realDupScan.purchaseOrders,
  ...realDupScan.payments,
  ...realDupScan.otherCosts,
  ...realDupScan.pettyCash,
]);
assert.equal(autoDeleteIds.size, 2);
assert.ok(realDupScan.nearGroupCount >= 1, 'Should surface different-date near matches for manual review');

// Verify dashboard matches cross-project PO-allocated payments (PRJ-0048 / PRJ-0020) accurately
const realDash = computeCommercialDashboard(
  {
    projects: realPlan.projects.map((x) => x.record).filter((x) => !autoDeleteIds.has(x.id)),
    purchaseOrders: realPlan.pos.map((x) => x.record).filter((x) => !autoDeleteIds.has(x.id)),
    payments: realPlan.payments.map((x) => x.record).filter((x) => !autoDeleteIds.has(x.id)),
    otherCosts: realPlan.otherCosts.map((x) => x.record).filter((x) => !autoDeleteIds.has(x.id)),
    paymentRequests: [],
  },
  {},
  { marginMode: 'po_plus_additional', defaultCostBasis: 'excl_gst', outstandingBasis: 'incl_gst' }
);
assert.equal(realDash.totalProjects, 48);
assert.equal(realDash.totalActiveProjects, 37);
assert.equal(realDash.totalAwardedValue, 159223240);
assert.equal(realDash.totalRevisedAwardedValue, 163321594);
assert.equal(realDash.totalPoValueInclGst, 121047340.7);
assert.equal(realDash.totalPaymentsMade, 45291417);
assert.equal(realDash.totalOutstandingPoAmount, 95718856.7); // 121,047,340.70 - 25,328,484 allocated PO payments
assert.equal(realDash.totalAdditionalProjectCosts, 1884608);

// Cross-link-aware keeper scoring preserves linked PO even when older
const linkedOlderPo = {
  ...impPo,
  id: 'po_linked_old',
  poNumber: 'DUP-PO-1',
  status: 'Open' as const,
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const unlinkedNewerPo = {
  ...impPo,
  id: 'po_unlinked_new',
  poNumber: 'DUP-PO-1',
  status: 'Open' as const,
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const linkedPay = {
  ...impPay,
  id: 'pay_link_1',
  allocations: [{ poId: 'po_linked_old', amount: 1000 }],
};
const linkScan = scanCommercialDuplicates({
  projects: [impProj],
  purchaseOrders: [unlinkedNewerPo, linkedOlderPo],
  payments: [linkedPay],
  otherCosts: [],
  pettyCashEntries: [],
});
assert.equal(linkScan.purchaseOrders.length, 1);
assert.equal(linkScan.purchaseOrders[0].keepId, 'po_linked_old');

// 21. Reconciliation & Audit Engine + Exclude_Closed dashboard filter
assert.equal(parseRemarkPaidAmount('Amount paid: ₹1,25,000.50 via NEFT'), 125000.5);
assert.equal(parseRemarkPaidAmount('Total paid Rs. 45000'), 45000);
assert.equal(parseRemarkPaidAmount('No payment note here'), null);

const reconProjActive = { ...impProj, id: 'rp_1', projectCode: 'PRJ-A', projectName: 'Alpha', status: 'Active' as const };
const reconProjClosed = { ...impProj, id: 'rp_2', projectCode: 'PRJ-C', projectName: 'Closed Site', status: 'Closed' as const };
const reconPo1 = {
  ...impPo,
  id: 'rpo_1',
  poNumber: 'PO-101',
  projectId: 'rp_1',
  vendorName: 'Acme Interiors',
  valueBeforeGst: 10000,
  gstRate: 18,
  gstAmount: 1800,
  totalValueInclGst: 11800,
  adjustmentAmount: 0,
  status: 'Open' as const,
  remarks: 'Amount paid: 10000',
};
const reconPo2 = {
  ...impPo,
  id: 'rpo_2',
  poNumber: 'PO-102',
  projectId: 'rp_1',
  vendorName: 'Bolt Electricals',
  valueBeforeGst: 5000,
  gstRate: 0,
  gstAmount: 0,
  totalValueInclGst: 5000,
  adjustmentAmount: 0,
  status: 'Open' as const,
  remarks: 'Fully paid by cheque',
};
const reconPayCross = {
  ...impPay,
  id: 'rpay_1',
  paymentRef: 'PAY-101',
  projectId: 'rp_2', // Mismatched! PO is in rp_1
  vendorName: 'Acme Interiors',
  amount: 15000,
  status: 'Posted' as const,
  allocations: [{ poId: 'rpo_1', amount: 15000 }], // Overpays 11800 by 3200
};
const reconPayUnalloc = {
  ...impPay,
  id: 'rpay_2',
  paymentRef: 'PAY-102',
  projectId: 'rp_1',
  vendorName: 'Bolt Electricals',
  amount: 5000,
  status: 'Posted' as const,
  allocations: [],
};
const reconReport = computeCommercialReconciliation(
  {
    projects: [reconProjActive, reconProjClosed],
    purchaseOrders: [reconPo1, reconPo2],
    payments: [reconPayCross, reconPayUnalloc],
  },
  'incl_gst'
);
assert.equal(reconReport.crossProjectMismatches.length, 1);
assert.equal(reconReport.crossProjectMismatches[0].recommendedProjectId, 'rp_1');
assert.equal(reconReport.overpaidPos.length, 1);
assert.equal(reconReport.overpaidPos[0].overpaidAmount, 3200);
assert.equal(reconReport.remarkMismatches.length, 2);
assert.equal(reconReport.remarkMismatches.find((r) => r.po.id === 'rpo_1')?.reason, 'remark_amount_diff');
assert.equal(reconReport.remarkMismatches.find((r) => r.po.id === 'rpo_2')?.reason, 'remark_paid_zero_linked');
assert.equal(reconReport.unallocatedPayments.length, 1);
assert.equal(reconReport.unallocatedPayments[0].candidatePos[0].po.id, 'rpo_2');

const exclClosedDash = computeCommercialDashboard(
  {
    projects: [reconProjActive, reconProjClosed],
    purchaseOrders: [reconPo1, reconPo2],
    payments: [reconPayCross, reconPayUnalloc],
    otherCosts: [],
    paymentRequests: [],
  },
  { status: 'Exclude_Closed' },
  { marginMode: 'po_only', defaultCostBasis: 'excl_gst', outstandingBasis: 'incl_gst' }
);
assert.equal(exclClosedDash.totalProjects, 1);
assert.equal(exclClosedDash.projectSummaries[0].project.id, 'rp_1');

console.log('All FitOutRate calculation, carpentry, BOM, stale-rate, duplicate, bulk-import, defaults, library-sync, multi-user-merge, quote-tracking, commercial-tracker, petty-cash, multi-payment-request, master-commercial-csv, commercial-duplicates, reconciliation, exclude-closed, and backup tests passed.');
