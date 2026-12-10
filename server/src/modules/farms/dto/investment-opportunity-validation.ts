/**
 * Money is exchanged with the API as a decimal string (never a float).
 * These patterns also cap the number of decimal places at 2.
 */

/** Greater than zero, e.g. "1", "0.01", "999.99". */
export const POSITIVE_DECIMAL_PATTERN =
  /^(?!0+(?:\.0{1,2})?$)(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;

/** Zero or greater, e.g. "0", "0.00", "12.5". */
export const NON_NEGATIVE_DECIMAL_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;

/** Greater than zero and at most 100, e.g. "20", "20.5", "100.00". */
export const PERCENTAGE_PATTERN =
  /^(?!0+(?:\.0{1,2})?$)(?:100(?:\.0{1,2})?|(?:0|[1-9]\d?)(?:\.\d{1,2})?)$/;
