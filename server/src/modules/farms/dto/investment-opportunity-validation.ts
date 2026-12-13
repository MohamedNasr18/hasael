
export const POSITIVE_DECIMAL_PATTERN =
  /^(?!0+(?:\.0{1,2})?$)(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;

export const NON_NEGATIVE_DECIMAL_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;

export const PERCENTAGE_PATTERN =
  /^(?!0+(?:\.0{1,2})?$)(?:100(?:\.0{1,2})?|(?:0|[1-9]\d?)(?:\.\d{1,2})?)$/;
