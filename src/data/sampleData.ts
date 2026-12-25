import {
  ATTACHED_ANALYSES,
  ATTACHED_CUSTOM_COLUMNS,
  ATTACHED_LABOUR,
  ATTACHED_MATERIALS,
} from './attachedSheetData';

// Re-export exact attached working sheet records as the default initial dataset
export const SAMPLE_CUSTOM_COLUMNS = ATTACHED_CUSTOM_COLUMNS;
export const SAMPLE_MATERIALS = ATTACHED_MATERIALS;
export const SAMPLE_LABOUR = ATTACHED_LABOUR;
export const SAMPLE_ANALYSES = ATTACHED_ANALYSES;
