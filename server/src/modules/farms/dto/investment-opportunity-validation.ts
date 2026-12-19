export {
  NON_NEGATIVE_DECIMAL_PATTERN,
  PERCENTAGE_PATTERN,
  POSITIVE_DECIMAL_PATTERN,
} from '../../../common/validation/decimal.js';

/** Fits a DECIMAL(15, 2) column: at most 13 whole digits. */
export const DECIMAL_15_2_PATTERN = /^\d{1,13}(?:\.\d{1,2})?$/;

/** Fits a DECIMAL(12, 2) column: at most 10 whole digits. */
export const DECIMAL_12_2_PATTERN = /^\d{1,10}(?:\.\d{1,2})?$/;
