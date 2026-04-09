import { z } from "zod";
import {
  PAYMENT_CONNECTION_ACCOUNT_NUMBER_REGEX,
  PAYMENT_CONNECTION_GST_REGEX,
  PAYMENT_CONNECTION_IFSC_REGEX,
  PAYMENT_CONNECTION_PAN_REGEX,
  PAYMENT_CONNECTION_POSTAL_CODE_REGEX,
  SUPPORTED_PAYMENT_CONNECTION_BUSINESS_CATEGORIES,
  SUPPORTED_PAYMENT_CONNECTION_BUSINESS_SUBCATEGORIES,
  SUPPORTED_PAYMENT_CONNECTION_BUSINESS_TYPES,
} from "../constants/payment-connection";
import {
  normalizeAlphaNumericCode,
  normalizeDigits,
  normalizeEmail,
  normalizeOptionalText,
  normalizeWhitespace,
} from "../utils/security";

const MAX_ADDRESS_LENGTH = 160;
const MAX_CITY_LENGTH = 80;
const MAX_STATE_LENGTH = 80;
const MAX_NAME_LENGTH = 120;
const MAX_BUSINESS_NAME_LENGTH = 255;

const requiredTextField = (label: string, minLength = 2, maxLength = MAX_NAME_LENGTH) =>
  z
    .string()
    .transform(normalizeWhitespace)
    .refine((value) => value.length >= minLength, `${label} is required`)
    .refine(
      (value) => value.length <= maxLength,
      `${label} must be ${maxLength} characters or fewer`,
    );

const optionalTextField = (maxLength = MAX_BUSINESS_NAME_LENGTH) =>
  z
    .string()
    .optional()
    .transform((value) => normalizeOptionalText(value))
    .refine(
      (value) => value === undefined || value.length <= maxLength,
      `Value must be ${maxLength} characters or fewer`,
    );

const countryField = z
  .string()
  .transform((value) => normalizeAlphaNumericCode(value))
  .refine((value) => value === "IN", "Only India (IN) is supported.");

const postalCodeField = z
  .string()
  .transform((value) => normalizeDigits(value))
  .refine(
    (value) => PAYMENT_CONNECTION_POSTAL_CODE_REGEX.test(value),
    "Postal code must be a valid 6-digit PIN code",
  );

const panField = z
  .string()
  .transform((value) => normalizeAlphaNumericCode(value))
  .refine((value) => PAYMENT_CONNECTION_PAN_REGEX.test(value), "Enter a valid PAN.");

const optionalPanField = z
  .string()
  .optional()
  .transform((value) => {
    const normalized = normalizeOptionalText(value);
    return normalized ? normalizeAlphaNumericCode(normalized) : undefined;
  })
  .refine(
    (value) => value === undefined || PAYMENT_CONNECTION_PAN_REGEX.test(value),
    "Enter a valid PAN.",
  );

const optionalGstField = z
  .string()
  .optional()
  .transform((value) => {
    const normalized = normalizeOptionalText(value);
    return normalized ? normalizeAlphaNumericCode(normalized) : undefined;
  })
  .refine(
    (value) => value === undefined || PAYMENT_CONNECTION_GST_REGEX.test(value),
    "Enter a valid GST number.",
  );

const ifscField = z
  .string()
  .transform((value) => normalizeAlphaNumericCode(value))
  .refine(
    (value) => PAYMENT_CONNECTION_IFSC_REGEX.test(value),
    "Enter a valid IFSC code.",
  );

const accountNumberField = z
  .string()
  .transform((value) => normalizeDigits(value))
  .refine(
    (value) => PAYMENT_CONNECTION_ACCOUNT_NUMBER_REGEX.test(value),
    "Account number must be 6-18 digits.",
  );

const phoneField = z
  .string()
  .transform((value) => normalizeDigits(value))
  .refine((value) => /^[0-9]{10}$/.test(value), "Phone number must be exactly 10 digits.");

const paymentAddressSchema = z
  .object({
    street1: requiredTextField("Street address", 3, MAX_ADDRESS_LENGTH),
    street2: optionalTextField(MAX_ADDRESS_LENGTH),
    city: requiredTextField("City", 2, MAX_CITY_LENGTH),
    state: requiredTextField("State", 2, MAX_STATE_LENGTH),
    postalCode: postalCodeField,
    country: countryField.default("IN"),
  })
  .strict();

const paymentStakeholderSchema = z
  .object({
    name: requiredTextField("Stakeholder name"),
    email: z.string().email("Invalid stakeholder email").transform((value) => normalizeEmail(value)),
    phone: phoneField,
    pan: panField,
    percentageOwnership: z.coerce.number().int().min(1).max(100).default(100),
    address: paymentAddressSchema,
  })
  .strict();

const paymentLegalInfoSchema = z
  .object({
    pan: optionalPanField,
    gst: optionalGstField,
  })
  .strict();

const normalizeRestaurantPaymentConnectionBodyInput = (input: unknown) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return input;
  }

  const record = input as Record<string, unknown>;
  const nestedBusinessInfo = record.businessInfo;

  if (!nestedBusinessInfo || typeof nestedBusinessInfo !== "object" || Array.isArray(nestedBusinessInfo)) {
    return input;
  }

  const {
    businessInfo: _businessInfo,
    ...rest
  } = record;
  const businessInfo = nestedBusinessInfo as Record<string, unknown>;

  return {
    ...rest,
    businessType: rest.businessType ?? businessInfo.businessType,
    businessCategory: rest.businessCategory ?? businessInfo.businessCategory,
    businessSubcategory: rest.businessSubcategory ?? businessInfo.businessSubcategory,
    customerFacingBusinessName:
      rest.customerFacingBusinessName ?? businessInfo.customerFacingBusinessName,
  };
};

const withRestaurantPaymentConnectionBodyCompatibility = <TSchema extends z.ZodTypeAny>(
  schema: TSchema,
) =>
  z.preprocess(
    normalizeRestaurantPaymentConnectionBodyInput,
    schema,
  );

const restaurantPaymentConnectionOnboardingBodyBaseSchema = z
  .object({
    businessType: z
      .string()
      .transform((value) => normalizeWhitespace(value).toLowerCase())
      .refine(
        (value): value is (typeof SUPPORTED_PAYMENT_CONNECTION_BUSINESS_TYPES)[number] =>
          SUPPORTED_PAYMENT_CONNECTION_BUSINESS_TYPES.includes(
            value as (typeof SUPPORTED_PAYMENT_CONNECTION_BUSINESS_TYPES)[number],
          ),
        "Business type must be either proprietorship or partnership.",
      ),
    businessCategory: z
      .string()
      .transform((value) => normalizeWhitespace(value).toLowerCase())
      .refine(
        (value): value is (typeof SUPPORTED_PAYMENT_CONNECTION_BUSINESS_CATEGORIES)[number] =>
          SUPPORTED_PAYMENT_CONNECTION_BUSINESS_CATEGORIES.includes(
            value as (typeof SUPPORTED_PAYMENT_CONNECTION_BUSINESS_CATEGORIES)[number],
          ),
        "Business category must be food.",
      ),
    businessSubcategory: z
      .string()
      .transform((value) => normalizeWhitespace(value).toLowerCase())
      .refine(
        (value): value is (typeof SUPPORTED_PAYMENT_CONNECTION_BUSINESS_SUBCATEGORIES)[number] =>
          SUPPORTED_PAYMENT_CONNECTION_BUSINESS_SUBCATEGORIES.includes(
            value as (typeof SUPPORTED_PAYMENT_CONNECTION_BUSINESS_SUBCATEGORIES)[number],
          ),
        "Business subcategory must be restaurant.",
      ),
    customerFacingBusinessName: optionalTextField()
      .refine(
        (value) => value === undefined || value.length >= 2,
        "Customer-facing business name must be at least 2 characters.",
      )
      .refine(
        (value) =>
          value === undefined || !/(https?:\/\/|www\.|<|>|mailto:)/i.test(value),
        "Customer-facing business name cannot include links or markup.",
      ),
    businessAddress: paymentAddressSchema,
    legalInfo: paymentLegalInfoSchema,
    bankAccount: z
      .object({
        accountNumber: accountNumberField,
        ifscCode: ifscField,
        beneficiaryName: requiredTextField("Beneficiary name"),
      })
      .strict(),
    stakeholder: paymentStakeholderSchema,
    acceptTerms: z.boolean().refine((value) => value === true, {
      message: "Terms acceptance is required",
    }),
  })
  .strict();

const addRestaurantPaymentConnectionOnboardingRules = <
  TShape extends z.ZodRawShape,
>(
  schema: z.ZodObject<TShape>,
) =>
  schema.superRefine((data, ctx) => {
    const normalizedData =
      data as z.infer<typeof restaurantPaymentConnectionOnboardingBodyBaseSchema>;
    const effectiveBusinessPan =
      normalizedData.legalInfo.pan ?? normalizedData.stakeholder.pan;

    if (normalizedData.businessType === "partnership" && !normalizedData.legalInfo.pan) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["legalInfo", "pan"],
        message: "Business PAN is required for partnership onboarding.",
      });
    }

    if (
      normalizedData.businessType === "proprietorship" &&
      normalizedData.legalInfo.pan &&
      normalizedData.legalInfo.pan !== normalizedData.stakeholder.pan
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["legalInfo", "pan"],
        message: "For proprietorship, the proprietor PAN must match the stakeholder PAN.",
      });
    }

    if (
      normalizedData.businessType === "proprietorship" &&
      normalizedData.stakeholder.percentageOwnership !== 100
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["stakeholder", "percentageOwnership"],
        message: "Ownership must be 100% for proprietorship onboarding.",
      });
    }

    if (
      normalizedData.legalInfo.gst &&
      effectiveBusinessPan &&
      normalizedData.legalInfo.gst.slice(2, 12) !== effectiveBusinessPan
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["legalInfo", "gst"],
        message: "GST number must belong to the same PAN used for the business.",
      });
    }
  });

const restaurantPaymentConnectionOnboardingBodySchema =
  addRestaurantPaymentConnectionOnboardingRules(
    restaurantPaymentConnectionOnboardingBodyBaseSchema,
  );

// =========================
// Create Restaurant Schema
// =========================
export const createRestaurantSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, "Restaurant name must be at least 2 characters"),
    legalName: z.string().trim().optional(),
    gstNumber: z.string().trim().optional(),
    supportEmail: z.string().trim().email("Invalid support email"),
    supportPhone: z
      .string()
      .trim()
      .regex(/^[0-9]{10}$/, "Support phone must be exactly 10 digits"),
    isActive: z.boolean().optional(),
    isVerified: z.boolean().optional(),
  }),
});

export const restaurantIdParamSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
});

export const restaurantPaymentConnectionOnboardSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
  body: withRestaurantPaymentConnectionBodyCompatibility(
    addRestaurantPaymentConnectionOnboardingRules(
      restaurantPaymentConnectionOnboardingBodyBaseSchema.extend({
        confirmationToken: z.string().trim().min(1).optional(),
        forceReinitiate: z.boolean().optional(),
        reinitiateReason: z.string().trim().min(3).max(300).optional(),
      }),
    ),
  ),
});

export const restaurantPaymentConnectionPreviewSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
  body: withRestaurantPaymentConnectionBodyCompatibility(
    restaurantPaymentConnectionOnboardingBodySchema,
  ),
});

export const restaurantPaymentConnectionLifecycleSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
  body: z.object({
    action: z.enum(["INACTIVATE", "REACTIVATE", "DELETE"]),
    reason: z.string().trim().min(3).max(300).optional(),
  }),
});

// =========================
// Update Restaurant Schema
// =========================
export const updateRestaurantSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
  body: z
    .object({
      name: z.string().trim().min(2, "Restaurant name must be at least 2 characters").optional(),
      legalName: z.string().trim().optional(),
      gstNumber: z.string().trim().optional(),
      supportEmail: z.string().trim().email("Invalid support email").optional(),
      supportPhone: z
        .string()
        .trim()
        .regex(/^[0-9]{10}$/, "Support phone must be exactly 10 digits")
        .optional(),
      isActive: z.boolean().optional(),
      isVerified: z.boolean().optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: "At least one field must be provided",
    }),
});

// =========================
// Toggle Restaurant Status Schema
// =========================
export const toggleRestaurantStatusSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
  body: z.object({
    isActive: z.boolean(),
  }),
});
