import { z } from "zod";
import {
  PAYMENT_CONNECTION_ACCOUNT_NUMBER_REGEX,
  PAYMENT_CONNECTION_BUSINESS_PAN_FOURTH_CHAR_REGEX,
  PAYMENT_CONNECTION_GST_REGEX,
  PAYMENT_CONNECTION_IFSC_REGEX,
  PAYMENT_CONNECTION_PAN_REGEX,
  PAYMENT_CONNECTION_POSTAL_CODE_REGEX,
  PAYMENT_CONNECTION_STAKEHOLDER_PAN_FOURTH_CHAR_REGEX,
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

const LINKED_ACCOUNT_NAME_MAX_LENGTH = 200;
const CUSTOMER_FACING_BUSINESS_NAME_MAX_LENGTH = 255;
const LINKED_ACCOUNT_ADDRESS_MAX_LENGTH = 100;
const LINKED_ACCOUNT_CITY_MAX_LENGTH = 100;
const LINKED_ACCOUNT_STATE_MAX_LENGTH = 32;
const STAKEHOLDER_NAME_MAX_LENGTH = 255;
const STAKEHOLDER_EMAIL_MAX_LENGTH = 132;
const STAKEHOLDER_ADDRESS_MAX_LENGTH = 255;
const STAKEHOLDER_CITY_MAX_LENGTH = 32;
const STAKEHOLDER_STATE_MAX_LENGTH = 32;
const STAKEHOLDER_POSTAL_CODE_MAX_LENGTH = 10;

const normalizeRouteCountry = (value?: string | null) => {
  const normalized = normalizeOptionalText(value);
  if (!normalized) {
    return undefined;
  }

  const lowerCaseValue = normalized.toLowerCase();
  if (normalized.toUpperCase() === "IN" || lowerCaseValue === "india") {
    return "IN";
  }

  return normalized;
};

const requiredTextField = (label: string, options?: { minLength?: number; maxLength?: number }) => {
  const minLength = options?.minLength ?? 1;

  let schema = z
    .string()
    .transform(normalizeWhitespace)
    .refine((value) => value.length >= minLength, `${label} is required`);

  if (typeof options?.maxLength === "number") {
    schema = schema.refine(
      (value) => value.length <= options.maxLength!,
      `${label} must be ${options.maxLength} characters or fewer`,
    );
  }

  return schema;
};

const optionalTextField = (options?: { minLength?: number; maxLength?: number }) => {
  let schema = z
    .string()
    .optional()
    .transform((value) => normalizeOptionalText(value));

  if (typeof options?.minLength === "number") {
    schema = schema.refine(
      (value) => value === undefined || value.length >= options.minLength!,
      `Value must be at least ${options.minLength} characters.`,
    );
  }

  if (typeof options?.maxLength === "number") {
    schema = schema.refine(
      (value) => value === undefined || value.length <= options.maxLength!,
      `Value must be ${options.maxLength} characters or fewer.`,
    );
  }

  return schema;
};

const routeCountryField = z
  .string()
  .transform((value) => normalizeRouteCountry(value))
  .refine((value) => value === "IN", "Country must be IN or india.");

const optionalRouteCountryField = z
  .string()
  .optional()
  .transform((value) => normalizeRouteCountry(value))
  .refine((value) => value === undefined || value === "IN", "Country must be IN or india.");

const linkedAccountPostalCodeField = z
  .string()
  .transform((value) => normalizeDigits(value))
  .refine(
    (value) => PAYMENT_CONNECTION_POSTAL_CODE_REGEX.test(value),
    "Postal code must be a valid 6-digit PIN code.",
  );

const stakeholderPostalCodeField = optionalTextField({
  minLength: 2,
  maxLength: STAKEHOLDER_POSTAL_CODE_MAX_LENGTH,
});

const stakeholderPanField = z
  .string()
  .transform((value) => normalizeAlphaNumericCode(value))
  .refine((value) => PAYMENT_CONNECTION_PAN_REGEX.test(value), "Enter a valid stakeholder PAN.")
  .refine(
    (value) => PAYMENT_CONNECTION_STAKEHOLDER_PAN_FOURTH_CHAR_REGEX.test(value),
    "Stakeholder PAN must have P as the fourth character.",
  );

const optionalBusinessPanField = z
  .string()
  .optional()
  .transform((value) => {
    const normalized = normalizeOptionalText(value);
    return normalized ? normalizeAlphaNumericCode(normalized) : undefined;
  })
  .refine(
    (value) => value === undefined || PAYMENT_CONNECTION_PAN_REGEX.test(value),
    "Enter a valid business PAN.",
  )
  .refine(
    (value) =>
      value === undefined || PAYMENT_CONNECTION_BUSINESS_PAN_FOURTH_CHAR_REGEX.test(value),
    "Business PAN must use a supported fourth character.",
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
  .refine((value) => PAYMENT_CONNECTION_IFSC_REGEX.test(value), "Enter a valid IFSC code.");

const accountNumberField = z
  .string()
  .transform((value) => normalizeDigits(value))
  .refine(
    (value) => PAYMENT_CONNECTION_ACCOUNT_NUMBER_REGEX.test(value),
    "Account number must be between 5 and 20 digits.",
  );

const optionalStakeholderPhoneField = z
  .string()
  .optional()
  .transform((value) => {
    const normalized = normalizeOptionalText(value);
    return normalized ? normalizeDigits(normalized) : undefined;
  })
  .refine(
    (value) => value === undefined || /^[0-9]{8,11}$/.test(value),
    "Stakeholder phone must be 8 to 11 digits.",
  );

const optionalPercentageOwnershipField = z.preprocess((value) => {
  if (value === undefined || value === null || value === "" || value === 0 || value === "0") {
    return undefined;
  }

  if (typeof value === "string") {
    const normalized = normalizeWhitespace(value);
    if (!normalized) {
      return undefined;
    }

    const parsedNumber = Number(normalized);
    return Number.isFinite(parsedNumber) ? parsedNumber : value;
  }

  return value;
}, z
  .number()
  .positive("Ownership percentage must be greater than 0.")
  .max(100, "Ownership percentage must be 100 or less.")
  .refine(
    (value) => Math.round(value * 100) === value * 100,
    "Ownership percentage can have at most 2 decimal places.",
  )
  .optional());

const paymentAddressSchema = z
  .object({
    street1: requiredTextField("Street address", { maxLength: LINKED_ACCOUNT_ADDRESS_MAX_LENGTH }),
    street2: optionalTextField({ maxLength: LINKED_ACCOUNT_ADDRESS_MAX_LENGTH }),
    city: requiredTextField("City", { maxLength: LINKED_ACCOUNT_CITY_MAX_LENGTH }),
    state: requiredTextField("State", {
      minLength: 2,
      maxLength: LINKED_ACCOUNT_STATE_MAX_LENGTH,
    }),
    postalCode: linkedAccountPostalCodeField,
    country: routeCountryField.default("IN"),
  })
  .strict();

const stakeholderAddressSchema = z
  .object({
    street: optionalTextField({
      minLength: 10,
      maxLength: STAKEHOLDER_ADDRESS_MAX_LENGTH,
    }),
    city: optionalTextField({ minLength: 2, maxLength: STAKEHOLDER_CITY_MAX_LENGTH }),
    state: optionalTextField({ minLength: 2, maxLength: STAKEHOLDER_STATE_MAX_LENGTH }),
    postalCode: stakeholderPostalCodeField,
    country: optionalRouteCountryField,
  })
  .strict();

const paymentStakeholderSchema = z
  .object({
    name: optionalTextField({ maxLength: STAKEHOLDER_NAME_MAX_LENGTH }),
    email: z
      .string()
      .trim()
      .email("Invalid stakeholder email")
      .max(
        STAKEHOLDER_EMAIL_MAX_LENGTH,
        `Stakeholder email must be ${STAKEHOLDER_EMAIL_MAX_LENGTH} characters or fewer.`,
      )
      .transform((value) => normalizeEmail(value)),
    phone: optionalStakeholderPhoneField,
    pan: stakeholderPanField,
    percentageOwnership: optionalPercentageOwnershipField,
    address: stakeholderAddressSchema,
  })
  .strict();

const paymentLegalInfoSchema = z
  .object({
    pan: optionalBusinessPanField,
    gst: optionalGstField,
  })
  .strict();

const buildSingleStakeholderStreet = (...values: Array<unknown>) => {
  const normalizedValues = values
    .flatMap((value) =>
      typeof value === "string"
        ? [normalizeOptionalText(value)]
        : [],
    )
    .filter((value): value is string => Boolean(value));

  return normalizedValues.length > 0 ? normalizedValues.join(", ") : undefined;
};

const normalizeLegacyStakeholderAddressInput = (input: unknown) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return input;
  }

  const {
    street1,
    street2,
    ...rest
  } = input as Record<string, unknown>;

  const street =
    typeof rest.street === "string" ? normalizeOptionalText(rest.street) : undefined;
  const normalizedStreet = street ?? buildSingleStakeholderStreet(street1, street2);

  return {
    ...rest,
    ...(normalizedStreet ? { street: normalizedStreet } : {}),
  };
};

const normalizeRestaurantPaymentConnectionBodyInput = (input: unknown) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return input;
  }

  const record = input as Record<string, unknown>;
  const nestedBusinessInfo = record.businessInfo;
  const normalizedRecord: Record<string, unknown> =
    nestedBusinessInfo && typeof nestedBusinessInfo === "object" && !Array.isArray(nestedBusinessInfo)
      ? (() => {
          const { businessInfo: _businessInfo, ...rest } = record;
          const businessInfo = nestedBusinessInfo as Record<string, unknown>;

          return {
            ...rest,
            businessType: rest.businessType ?? businessInfo.businessType,
            businessCategory: rest.businessCategory ?? businessInfo.businessCategory,
            businessSubcategory: rest.businessSubcategory ?? businessInfo.businessSubcategory,
            customerFacingBusinessName:
              rest.customerFacingBusinessName ?? businessInfo.customerFacingBusinessName,
          };
        })()
      : { ...record };

  const stakeholder = normalizedRecord.stakeholder;
  if (!stakeholder || typeof stakeholder !== "object" || Array.isArray(stakeholder)) {
    return normalizedRecord;
  }

  const stakeholderRecord = stakeholder as Record<string, unknown>;
  return {
    ...normalizedRecord,
    stakeholder: {
      ...stakeholderRecord,
      address: normalizeLegacyStakeholderAddressInput(stakeholderRecord.address),
    },
  };
};

const withRestaurantPaymentConnectionBodyCompatibility = <TSchema extends z.ZodTypeAny>(
  schema: TSchema,
) => z.preprocess(normalizeRestaurantPaymentConnectionBodyInput, schema);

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
    customerFacingBusinessName: optionalTextField({
      maxLength: CUSTOMER_FACING_BUSINESS_NAME_MAX_LENGTH,
    }),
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

const addRestaurantPaymentConnectionOnboardingRules = <TShape extends z.ZodRawShape>(
  schema: z.ZodObject<TShape>,
) =>
  schema.superRefine((data, ctx) => {
    const normalizedData =
      data as z.infer<typeof restaurantPaymentConnectionOnboardingBodyBaseSchema>;

    if (normalizedData.businessType === "partnership" && !normalizedData.legalInfo.pan) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["legalInfo", "pan"],
        message: "Business PAN is required for partnership onboarding.",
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
    gstNumber: z
      .string()
      .trim()
      .regex(
        /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
        "Enter a valid 15-character GST number",
      )
      .optional()
      .or(z.literal("")),
    supportEmail: z.string().trim().email("Invalid support email"),
    supportPhone: z
      .string()
      .trim()
      .regex(/^[0-9]{10}$/, "Support phone must be exactly 10 digits"),
    isActive: z.boolean().optional(),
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
      gstNumber: z
        .string()
        .trim()
        .regex(
          /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
          "Enter a valid 15-character GST number",
        )
        .optional()
        .or(z.literal("")),
      supportEmail: z.string().trim().email("Invalid support email").optional(),
      supportPhone: z
        .string()
        .trim()
        .regex(/^[0-9]{10}$/, "Support phone must be exactly 10 digits")
        .optional(),
      isActive: z.boolean().optional(),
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
