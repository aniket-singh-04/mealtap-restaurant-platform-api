// TODO: documentation.md links to Razorpay appendices for the full Route business
// type/category/subcategory enumerations. Keep the current restaurant-only scope
// until those exact lists are imported into the codebase.
export const SUPPORTED_PAYMENT_CONNECTION_BUSINESS_TYPES = [
  "proprietorship",
  "partnership",
] as const;

export type SupportedPaymentConnectionBusinessType =
  (typeof SUPPORTED_PAYMENT_CONNECTION_BUSINESS_TYPES)[number];

export const SUPPORTED_PAYMENT_CONNECTION_BUSINESS_CATEGORIES = ["food"] as const;

export type SupportedPaymentConnectionBusinessCategory =
  (typeof SUPPORTED_PAYMENT_CONNECTION_BUSINESS_CATEGORIES)[number];

export const SUPPORTED_PAYMENT_CONNECTION_BUSINESS_SUBCATEGORIES = [
  "restaurant",
] as const;

export type SupportedPaymentConnectionBusinessSubcategory =
  (typeof SUPPORTED_PAYMENT_CONNECTION_BUSINESS_SUBCATEGORIES)[number];

export const PAYMENT_CONNECTION_PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const PAYMENT_CONNECTION_BUSINESS_PAN_FOURTH_CHAR_REGEX = /^[A-Z]{3}[CHFATBJGL]/;
export const PAYMENT_CONNECTION_STAKEHOLDER_PAN_FOURTH_CHAR_REGEX = /^[A-Z]{3}P/;
export const PAYMENT_CONNECTION_GST_REGEX =
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PAYMENT_CONNECTION_IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const PAYMENT_CONNECTION_ACCOUNT_NUMBER_REGEX = /^[0-9]{5,20}$/;
export const PAYMENT_CONNECTION_POSTAL_CODE_REGEX = /^[1-9][0-9]{5}$/;
