import crypto from "crypto";
import type { Request } from "express";
import { Types } from "mongoose";
import { ENV } from "../config/env";
import type {
  SupportedPaymentConnectionBusinessCategory,
  SupportedPaymentConnectionBusinessSubcategory,
  SupportedPaymentConnectionBusinessType,
} from "../constants/payment-connection";
import { RestaurantModel } from "../model/restaurant.model";
import {
  acquirePaymentConnectionLock,
  releasePaymentConnectionLock,
  sanitizeStoredPaymentConnectionLock,
} from "../repositories/payment-connection.repository";
import { UserModel } from "../model/user.model";
import { OnboardingUpdateMode } from "../types/platformTypes";
import type {
  IRestaurant,
  IRestaurantPaymentConnectionRequirement,
} from "../types/restaurantTypes";
import { UserRole } from "../types/userType";
import { AppError } from "../utils/AppError";
import { normalizeDigits, normalizeEmail, normalizeWhitespace } from "../utils/security";

const getPlatformReviewStatus = (restaurant: Partial<IRestaurant> | null | undefined) =>
  restaurant?.platformReview?.status ?? "APPROVED";

const getPlatformSuspensionStatus = (restaurant: Partial<IRestaurant> | null | undefined) =>
  restaurant?.platformSuspension?.status ?? "ACTIVE";

type RestaurantPaymentConnectionOnboardingPayload = {
  businessType: SupportedPaymentConnectionBusinessType;
  businessCategory: SupportedPaymentConnectionBusinessCategory;
  businessSubcategory: SupportedPaymentConnectionBusinessSubcategory;
  customerFacingBusinessName?: string;
  businessAddress: {
    street1: string;
    street2?: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  legalInfo: {
    pan?: string;
    gst?: string;
  };
  bankAccount: {
    accountNumber: string;
    ifscCode: string;
    beneficiaryName: string;
  };
  stakeholder: {
    name?: string;
    email: string;
    phone?: string | number;
    pan: string;
    percentageOwnership?: number;
    address: {
      street: string;
      city?: string;
      state?: string;
      postalCode?: string;
      country?: string;
    };
  };
  acceptTerms: boolean;
};

type StartRestaurantPaymentConnectionPayload =
  RestaurantPaymentConnectionOnboardingPayload & {
    confirmationToken?: string;
    forceReinitiate?: boolean;
    reinitiateReason?: string;
  };

type ManageRestaurantPaymentConnectionLifecyclePayload = {
  action: "INACTIVATE" | "REACTIVATE" | "DELETE";
  reason?: string;
};

type RazorpayRouteProductConfig = {
  id?: string;
  product_name?: string;
  activation_status?: string;
  active_configuration?: Record<string, unknown>;
  requested_configuration?: Record<string, unknown>;
  requirements?: unknown;
};

type RazorpayRouteRequirement = IRestaurantPaymentConnectionRequirement;

type RazorpayRouteLinkedAccount = {
  id?: string;
  email?: string;
  phone?: string;
  legal_business_name?: string;
};

type PaymentConnectionLinkedAccountProfileSnapshot = {
  supportEmail?: string;
  supportPhone?: string;
  legalBusinessName?: string;
};

type PaymentConnectionLifecycleStatus = "ENABLED" | "INACTIVE";

type ApiFieldError = {
  field: string;
  message: string;
};

type ApiValidationDetails = {
  formErrors: string[];
  fieldErrors: ApiFieldError[];
  provider?: "RAZORPAY_ROUTE";
  code?: string;
  providerStatus?: number;
  providerRequestId?: string;
  providerError?: {
    code?: string;
    description?: string;
    source?: string;
    step?: string;
    reason?: string;
    field?: string;
    metadata?: Record<string, unknown>;
  };
};

type RazorpayRouteRequestContext = {
  requestId?: string;
  restaurantId?: string;
  operation?: string;
  routeAccountId?: string;
  stakeholderId?: string;
  productConfigId?: string;
};

type RazorpayRouteErrorContext = RazorpayRouteRequestContext & {
  method?: "GET" | "POST" | "PATCH";
  path?: string;
  durationMs?: number;
  requestBodySummary?: Record<string, unknown>;
};

const createValidationDetails = (
  fieldErrors: ApiFieldError[] = [],
  formErrors: string[] = [],
  extras?: Partial<Omit<ApiValidationDetails, "formErrors" | "fieldErrors">>,
): ApiValidationDetails => ({
  formErrors,
  fieldErrors,
  ...extras,
});

const routeErrorFieldMap: Record<string, string> = {
  phone: "restaurant.supportPhone",
  legal_business_name: "restaurant.legalName",
  customer_facing_business_name: "customerFacingBusinessName",
  business_type: "businessType",
  contact_name: "stakeholder.name",
  "profile.category": "businessCategory",
  "profile.subcategory": "businessSubcategory",
  "profile.addresses.registered.street": "businessAddress.street1",
  "profile.addresses.registered.street1": "businessAddress.street1",
  "profile.addresses.registered.street2": "businessAddress.street2",
  "profile.addresses.registered.city": "businessAddress.city",
  "profile.addresses.registered.state": "businessAddress.state",
  "profile.addresses.registered.postal_code": "businessAddress.postalCode",
  "profile.addresses.registered.country": "businessAddress.country",
  "legal_info.pan": "legalInfo.pan",
  "legal_info.gst": "legalInfo.gst",
  name: "stakeholder.name",
  "phone.primary": "stakeholder.phone",
  "kyc.pan": "stakeholder.pan",
  percentage_ownership: "stakeholder.percentageOwnership",
  "addresses.residential.street": "stakeholder.address.street",
  "addresses.residential.city": "stakeholder.address.city",
  "addresses.residential.state": "stakeholder.address.state",
  "addresses.residential.postal_code": "stakeholder.address.postalCode",
  "addresses.residential.country": "stakeholder.address.country",
  "settlements.account_number": "bankAccount.accountNumber",
  "settlements.ifsc": "bankAccount.ifscCode",
  "settlements.ifsc_code": "bankAccount.ifscCode",
  "settlements.beneficiary_name": "bankAccount.beneficiaryName",
  tnc_accepted: "acceptTerms",
};

const mapRouteErrorField = (field?: string, context?: { path?: string }) => {
  if (!field) {
    return undefined;
  }

  if (field === "email") {
    return context?.path?.includes("/stakeholders")
      ? "stakeholder.email"
      : "restaurant.supportEmail";
  }

  return routeErrorFieldMap[field] ?? field;
};

const getEffectiveBusinessPan = (
  payload: RestaurantPaymentConnectionOnboardingPayload,
) =>
  payload.businessType === "proprietorship"
    ? payload.stakeholder.pan
    : payload.legalInfo.pan ?? payload.stakeholder.pan;

const buildLinkedAccountLegalInfo = (
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => {
  const legalInfo: Record<string, string> = {};

  const effectivePan = getEffectiveBusinessPan(payload);
  if (effectivePan) {
    legalInfo.pan = effectivePan;
  }

  if (payload.legalInfo.gst) {
    legalInfo.gst = payload.legalInfo.gst;
  }

  return Object.keys(legalInfo).length > 0 ? legalInfo : undefined;
};

const getResolvedRestaurantLegalBusinessName = (restaurant: any) =>
  normalizeWhitespace(restaurant.legalName ?? "") ||
  normalizeWhitespace(restaurant.name ?? "") ||
  "Restaurant";

const normalizeLinkedAccountProfileSnapshot = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const supportEmail =
    typeof record.supportEmail === "string" && record.supportEmail.trim()
      ? normalizeEmail(record.supportEmail)
      : undefined;
  const supportPhone =
    typeof record.supportPhone === "string"
      ? normalizeDigits(record.supportPhone).slice(0, 10) || undefined
      : undefined;
  const legalBusinessName =
    typeof record.legalBusinessName === "string"
      ? normalizeWhitespace(record.legalBusinessName) || undefined
      : undefined;

  if (!supportEmail && !supportPhone && !legalBusinessName) {
    return undefined;
  }

  return {
    ...(supportEmail ? { supportEmail } : {}),
    ...(supportPhone ? { supportPhone } : {}),
    ...(legalBusinessName ? { legalBusinessName } : {}),
  } as PaymentConnectionLinkedAccountProfileSnapshot;
};

const buildRestaurantLinkedAccountProfileSnapshot = (restaurant: any) =>
  normalizeLinkedAccountProfileSnapshot({
    supportEmail: restaurant.supportEmail,
    supportPhone: restaurant.supportPhone,
    legalBusinessName: getResolvedRestaurantLegalBusinessName(restaurant),
  });

const getCurrentPaymentConnectionMetadata = (restaurant: any) => {
  const metadata = restaurant.paymentConnection?.metadata;
  return metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)
    : {};
};

const getCurrentPaymentConnectionLifecycleStatus = (
  restaurant: any,
): PaymentConnectionLifecycleStatus =>
  restaurant.paymentConnection?.lifecycleStatus === "INACTIVE"
    ? "INACTIVE"
    : "ENABLED";

const setRestaurantPaymentConnectionFields = (
  restaurant: any,
  patch: Record<string, unknown>,
) => {
  if (
    !restaurant.paymentConnection ||
    typeof restaurant.paymentConnection !== "object" ||
    Array.isArray(restaurant.paymentConnection)
  ) {
    restaurant.set("paymentConnection", {});
  }

  for (const [field, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }

    restaurant.set(`paymentConnection.${field}`, value);
  }
};

const unsetRestaurantPaymentConnectionFields = (
  restaurant: any,
  fields: string[],
) => {
  for (const field of fields) {
    restaurant.set(`paymentConnection.${field}`, undefined);
  }
};

const getPaymentConnectionPreviousConnections = (restaurant: any) =>
  Array.isArray(restaurant.paymentConnection?.metadata?.previousConnections)
    ? [...(restaurant.paymentConnection.metadata.previousConnections as unknown[])]
    : [];

const setRestaurantPaymentConnectionMetadata = (
  restaurant: any,
  patch: Record<string, unknown>,
) => {
  restaurant.set("paymentConnection.metadata", {
    ...getCurrentPaymentConnectionMetadata(restaurant),
    ...patch,
  });
};

const buildLinkedAccountProfileSnapshotFromAccount = (
  account: RazorpayRouteLinkedAccount,
) =>
  normalizeLinkedAccountProfileSnapshot({
    supportEmail: account.email,
    supportPhone: account.phone,
    legalBusinessName: account.legal_business_name,
  });

const toRestaurantObjectId = (restaurantId: string) => {
  if (!Types.ObjectId.isValid(restaurantId)) {
    throw new AppError("Invalid restaurant ID.", 400);
  }

  return new Types.ObjectId(restaurantId);
};

const normalizeSupportPhone = (value: string) => {
  const phone = value.trim();
  if (!/^[0-9]{10}$/.test(phone)) {
    throw new AppError("Support phone must be exactly 10 digits.", 400);
  }

  return phone;
};

const normalizeRestaurantPayload = (payload: Partial<IRestaurant>) => {
  const updateData: Partial<IRestaurant> = {};

  if (payload.name !== undefined && payload.name !== null) {
    const name = String(payload.name).trim();
    if (name.length < 2) {
      throw new AppError("Restaurant name must be at least 2 characters.", 400);
    }
    updateData.name = name;
  }

  if (payload.legalName !== undefined) {
    updateData.legalName = payload.legalName ? String(payload.legalName).trim() || undefined : undefined;
  }

  if (payload.gstNumber !== undefined) {
    updateData.gstNumber = payload.gstNumber ? String(payload.gstNumber).trim().toUpperCase() || undefined : undefined;
  }

  if (payload.supportEmail !== undefined && payload.supportEmail !== null) {
    updateData.supportEmail = normalizeEmail(String(payload.supportEmail));
  }

  if (payload.supportPhone !== undefined && payload.supportPhone !== null) {
    updateData.supportPhone = normalizeSupportPhone(String(payload.supportPhone));
  }

  if (payload.isActive !== undefined) {
    updateData.isActive = payload.isActive;
  }

  if (payload.isVerified !== undefined) {
    updateData.isVerified = payload.isVerified;
  }

  return updateData;
};

const compactDebugObject = (value: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(value).filter(([, entryValue]) => entryValue !== undefined),
  );

const maskDebugIdentifier = (value?: string | null, prefixLength = 8, suffixLength = 4) => {
  if (!value) {
    return undefined;
  }

  if (value.length <= prefixLength + suffixLength) {
    return `${value.slice(0, Math.min(4, value.length))}...`;
  }

  return `${value.slice(0, prefixLength)}...${value.slice(-suffixLength)}`;
};

const getRazorpayKeyMode = () => {
  if (ENV.RAZORPAY_KEY_ID.startsWith("rzp_live_")) {
    return "live";
  }

  if (ENV.RAZORPAY_KEY_ID.startsWith("rzp_test_")) {
    return "test";
  }

  return ENV.RAZORPAY_KEY_ID ? "unknown" : "missing";
};

const getCredentialFingerprint = () => {
  if (!ENV.RAZORPAY_KEY_ID || !ENV.RAZORPAY_SECRET) {
    return undefined;
  }

  return crypto
    .createHash("sha256")
    .update(`${ENV.RAZORPAY_KEY_ID}:${ENV.RAZORPAY_SECRET}`)
    .digest("hex")
    .slice(0, 12);
};

const getRazorpayRouteCredentialDebugInfo = () =>
  compactDebugObject({
    keyIdConfigured: Boolean(ENV.RAZORPAY_KEY_ID),
    keyIdMode: getRazorpayKeyMode(),
    keyIdPreview: maskDebugIdentifier(ENV.RAZORPAY_KEY_ID),
    keyIdLength: ENV.RAZORPAY_KEY_ID.length,
    secretConfigured: Boolean(ENV.RAZORPAY_SECRET),
    secretLength: ENV.RAZORPAY_SECRET.length,
    credentialFingerprint: getCredentialFingerprint(),
  });

const isRazorpayRouteDebugEnabled = () =>
  ENV.RAZORPAY_ROUTE_DEBUG || ENV.NODE_ENV !== "production";

const normalizeRouteLogContext = (context?: RazorpayRouteRequestContext) =>
  compactDebugObject({
    requestId: context?.requestId,
    restaurantId: context?.restaurantId,
    operation: context?.operation,
    routeAccountId: maskDebugIdentifier(context?.routeAccountId),
    stakeholderId: maskDebugIdentifier(context?.stakeholderId),
    productConfigId: maskDebugIdentifier(context?.productConfigId),
  });

const logRazorpayRouteDebug = (
  message: string,
  metadata?: Record<string, unknown>,
) => {
  if (!isRazorpayRouteDebugEnabled()) {
    return;
  }

  if (metadata) {
    console.info(`[RazorpayRoute] ${message}`, metadata);
    return;
  }

  console.info(`[RazorpayRoute] ${message}`);
};

const logRazorpayRouteError = (
  message: string,
  metadata?: Record<string, unknown>,
) => {
  if (metadata) {
    console.error(`[RazorpayRoute] ${message}`, metadata);
    return;
  }

  console.error(`[RazorpayRoute] ${message}`);
};

const asDebugRecord = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const summarizeRouteRequestBody = (body?: Record<string, unknown>) => {
  if (!body) {
    return undefined;
  }

  const profile = asDebugRecord(body.profile);
  const addresses = asDebugRecord(profile?.addresses);
  const kyc = asDebugRecord(body.kyc);

  return compactDebugObject({
    keys: Object.keys(body),
    hasEmail: body.email !== undefined,
    hasPhone: body.phone !== undefined,
    hasLegalBusinessName: body.legal_business_name !== undefined,
    hasProfile: Boolean(profile),
    profileCategory:
      typeof profile?.category === "string" ? profile.category : undefined,
    profileSubcategory:
      typeof profile?.subcategory === "string" ? profile.subcategory : undefined,
    profileAddressTypes: addresses ? Object.keys(addresses) : undefined,
    hasLegalInfo: body.legal_info !== undefined,
    hasSettlements: body.settlements !== undefined,
    hasKycPan: kyc?.pan !== undefined,
    tncAccepted:
      typeof body.tnc_accepted === "boolean" ? body.tnc_accepted : undefined,
    productName: typeof body.product_name === "string" ? body.product_name : undefined,
  });
};

const getRouteProviderRequestId = (response: Response) =>
  response.headers.get("x-razorpay-request-id") ??
  response.headers.get("x-request-id") ??
  response.headers.get("request-id") ??
  undefined;

const isRouteProviderAuthFailure = (response: Response, message: string) =>
  response.status === 401 ||
  response.status === 403 ||
  message.toLowerCase().includes("authentication failed");

const assertRouteKeysConfigured = () => {
  if (!ENV.RAZORPAY_KEY_ID || !ENV.RAZORPAY_SECRET) {
    logRazorpayRouteError("credentials missing", {
      credentials: getRazorpayRouteCredentialDebugInfo(),
    });

    throw new AppError(
      "Platform Razorpay credentials are missing. Add the platform Route-enabled keys to the environment first.",
      500,
    );
  }
};

const buildRazorpayAuthHeader = () =>
  `Basic ${Buffer.from(`${ENV.RAZORPAY_KEY_ID}:${ENV.RAZORPAY_SECRET}`).toString("base64")}`;

const sanitizeRouteProviderError = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const metadata =
    record.metadata && typeof record.metadata === "object" && !Array.isArray(record.metadata)
      ? (record.metadata as Record<string, unknown>)
      : undefined;

  return {
    ...(typeof record.code === "string" ? { code: record.code } : {}),
    ...(typeof record.description === "string" ? { description: record.description } : {}),
    ...(typeof record.source === "string" ? { source: record.source } : {}),
    ...(typeof record.step === "string" ? { step: record.step } : {}),
    ...(typeof record.reason === "string" ? { reason: record.reason } : {}),
    ...(typeof record.field === "string" ? { field: record.field } : {}),
    ...(metadata ? { metadata } : {}),
  };
};

const mapRouteApiError = async (
  response: Response,
  context?: RazorpayRouteErrorContext,
) => {
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  const providerError =
    payload?.error && typeof payload.error === "object" ? payload.error : undefined;
  const message =
    providerError?.description ??
    payload?.description ??
    payload?.message ??
    "Razorpay Route request failed.";
  const providerRequestId = getRouteProviderRequestId(response);
  const providerAuthFailure = isRouteProviderAuthFailure(response, message);
  const clientMessage = providerAuthFailure
    ? "Razorpay Route authentication failed. Verify the production Razorpay key id, key secret, and Route access."
    : message;
  const providerErrorDetails = sanitizeRouteProviderError(providerError);

  const mappedField = mapRouteErrorField(
    typeof providerError?.field === "string" ? providerError.field : undefined,
    context,
  );
  const details = createValidationDetails(
    mappedField ? [{ field: mappedField, message }] : [],
    mappedField ? [] : [clientMessage],
    {
      provider: "RAZORPAY_ROUTE",
      code: typeof providerError?.code === "string" ? providerError.code : undefined,
      providerStatus: response.status,
      providerRequestId,
      providerError: providerErrorDetails,
    },
  );

  logRazorpayRouteError("request failed", {
    ...normalizeRouteLogContext(context),
    method: context?.method,
    path: context?.path,
    durationMs: context?.durationMs,
    providerStatus: response.status,
    providerStatusText: response.statusText,
    providerRequestId,
    providerAuthFailure,
    providerError: providerErrorDetails,
    requestBodySummary: context?.requestBodySummary,
    credentials: getRazorpayRouteCredentialDebugInfo(),
  });

  return new AppError(
    clientMessage,
    providerAuthFailure
      ? 502
      : response.status >= 400 && response.status < 500
        ? response.status
        : 502,
    details,
  );
};

const razorpayRouteRequest = async <T,>(
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: Record<string, unknown>,
  context?: RazorpayRouteRequestContext,
) => {
  assertRouteKeysConfigured();
  const startedAt = Date.now();
  const requestBodySummary = summarizeRouteRequestBody(body);
  const routeContext = normalizeRouteLogContext(context);

  logRazorpayRouteDebug("request started", {
    ...routeContext,
    method,
    path,
    requestBodySummary,
    credentials: getRazorpayRouteCredentialDebugInfo(),
  });

  let response: Response;
  try {
    response = await fetch(`https://api.razorpay.com${path}`, {
      method,
      headers: {
        Authorization: buildRazorpayAuthHeader(),
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    const routeError = error as Error;
    logRazorpayRouteError("network error", {
      ...routeContext,
      method,
      path,
      durationMs: Date.now() - startedAt,
      errorName: routeError.name,
      errorMessage: routeError.message,
      credentials: getRazorpayRouteCredentialDebugInfo(),
    });
    throw error;
  }

  const durationMs = Date.now() - startedAt;

  logRazorpayRouteDebug("response received", {
    ...routeContext,
    method,
    path,
    durationMs,
    providerStatus: response.status,
    providerStatusText: response.statusText,
    providerRequestId: getRouteProviderRequestId(response),
  });

  if (!response.ok) {
    throw await mapRouteApiError(response, {
      ...context,
      method,
      path,
      durationMs,
      requestBodySummary,
    });
  }

  return (await response.json()) as T;
};

const fetchRouteLinkedAccount = async (
  accountId: string,
  context?: RazorpayRouteRequestContext,
) =>
  razorpayRouteRequest<RazorpayRouteLinkedAccount>(
    "GET",
    `/v2/accounts/${accountId}`,
    undefined,
    {
      ...context,
      operation: context?.operation ?? "fetch_linked_account",
      routeAccountId: accountId,
    },
  );

const normalizeCountry = (value?: string) => (value?.trim().toUpperCase() || "IN");

const normalizeRouteRequirement = (value: unknown): RazorpayRouteRequirement | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const normalizedEntries = Object.entries(record)
    .map(([key, entryValue]) => [
      key,
      typeof entryValue === "string" ? normalizeWhitespace(entryValue) : entryValue,
    ] as const)
    .filter(([, entryValue]) => entryValue !== undefined && entryValue !== "");

  if (normalizedEntries.length === 0) {
    return null;
  }

  return Object.fromEntries(normalizedEntries) as RazorpayRouteRequirement;
};

const normalizeRouteRequirements = (value: unknown): RazorpayRouteRequirement[] => {
  if (Array.isArray(value)) {
    return value
      .map((entry) => normalizeRouteRequirement(entry))
      .filter((entry): entry is RazorpayRouteRequirement => entry !== null);
  }

  const requirement = normalizeRouteRequirement(value);
  return requirement ? [requirement] : [];
};

const PAYMENT_CONNECTION_CONFIRMATION_TTL_MS = 10 * 60 * 1000;

const buildSingleStakeholderStreet = (...values: Array<unknown>) => {
  const normalizedValues = values
    .flatMap((value) =>
      typeof value === "string" ? [normalizeWhitespace(value) || undefined] : [],
    )
    .filter((value): value is string => Boolean(value));

  return normalizedValues.length > 0 ? normalizedValues.join(", ") : undefined;
};

const normalizeLegacyStoredStakeholderAddress = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }

  const {
    street1,
    street2,
    ...rest
  } = value as Record<string, unknown>;

  const street =
    typeof rest.street === "string" ? normalizeWhitespace(rest.street) || undefined : undefined;
  const normalizedStreet = street ?? buildSingleStakeholderStreet(street1, street2);

  return {
    ...rest,
    ...(normalizedStreet ? { street: normalizedStreet } : {}),
  };
};

const normalizeStoredOnboardingPayloadShape = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }

  const record = value as Record<string, unknown>;
  const stakeholder = record.stakeholder;

  if (!stakeholder || typeof stakeholder !== "object" || Array.isArray(stakeholder)) {
    return record;
  }

  const stakeholderRecord = stakeholder as Record<string, unknown>;
  return {
    ...record,
    stakeholder: {
      ...stakeholderRecord,
      address: normalizeLegacyStoredStakeholderAddress(stakeholderRecord.address),
    },
  };
};

const buildOptionalStakeholderAddress = (
  address: RestaurantPaymentConnectionOnboardingPayload["stakeholder"]["address"],
) => {
  const normalizedAddress = {
    ...(address.street ? { street: address.street } : {}),
    ...(address.city ? { city: address.city } : {}),
    ...(address.state ? { state: address.state } : {}),
    ...(address.postalCode ? { postalCode: address.postalCode } : {}),
    ...(address.country ? { country: normalizeCountry(address.country) } : {}),
  };

  return Object.keys(normalizedAddress).length > 0 ? normalizedAddress : undefined;
};

const normalizeOnboardingPayloadForStorage = (
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => ({
  businessType: payload.businessType,
  businessCategory: payload.businessCategory,
  businessSubcategory: payload.businessSubcategory,
  customerFacingBusinessName: payload.customerFacingBusinessName ?? undefined,
  businessAddress: {
    street1: payload.businessAddress.street1,
    street2: payload.businessAddress.street2 ?? undefined,
    city: payload.businessAddress.city,
    state: payload.businessAddress.state,
    postalCode: payload.businessAddress.postalCode,
    country: normalizeCountry(payload.businessAddress.country),
  },
  legalInfo: {
    pan: payload.legalInfo.pan ?? undefined,
    gst: payload.legalInfo.gst ?? undefined,
  },
  bankAccount: {
    accountNumber: payload.bankAccount.accountNumber,
    ifscCode: payload.bankAccount.ifscCode,
    beneficiaryName: payload.bankAccount.beneficiaryName,
  },
  stakeholder: {
    name: payload.stakeholder.name ?? undefined,
    email: payload.stakeholder.email,
    phone: payload.stakeholder.phone ?? undefined,
    pan: payload.stakeholder.pan,
    percentageOwnership: payload.stakeholder.percentageOwnership ?? undefined,
    address: buildOptionalStakeholderAddress(payload.stakeholder.address),
  },
  acceptTerms: payload.acceptTerms,
});

const sortJsonValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }

  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort((left, right) => left.localeCompare(right))
      .reduce<Record<string, unknown>>((accumulator, key) => {
        const nextValue = sortJsonValue((value as Record<string, unknown>)[key]);
        if (nextValue !== undefined) {
          accumulator[key] = nextValue;
        }
        return accumulator;
      }, {});
  }

  return value;
};

const buildPaymentConnectionConfirmationHash = (input: {
  payload: RestaurantPaymentConnectionOnboardingPayload;
  linkedAccountProfileSnapshot?: PaymentConnectionLinkedAccountProfileSnapshot;
}) =>
  crypto
    .createHash("sha256")
    .update(
      JSON.stringify(
        sortJsonValue({
          payload: normalizeOnboardingPayloadForStorage(input.payload),
          linkedAccountProfileSnapshot: input.linkedAccountProfileSnapshot ?? null,
        }),
      ),
    )
    .digest("hex");

const getStoredOnboardingPayload = (restaurant: any) => {
  const payload = restaurant.paymentConnection?.metadata?.lastSubmittedPayload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return undefined;
  }

  return sortJsonValue(
    normalizeStoredOnboardingPayloadShape(payload),
  ) as Record<string, unknown>;
};

const getPaymentConnectionSavedOnboardingPayload = (restaurant: any) => {
  const payload = getStoredOnboardingPayload(restaurant);
  return payload ?? null;
};

const listLeafPaths = (value: unknown, prefix = ""): string[] => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return prefix ? [prefix] : [];
  }

  return Object.keys(value as Record<string, unknown>)
    .sort((left, right) => left.localeCompare(right))
    .flatMap((key) =>
      listLeafPaths(
        (value as Record<string, unknown>)[key],
        prefix ? `${prefix}.${key}` : key,
      ),
    );
};

const collectChangedPaths = (currentValue: unknown, nextValue: unknown, prefix = ""): string[] => {
  const currentIsObject =
    !!currentValue &&
    typeof currentValue === "object" &&
    !Array.isArray(currentValue);
  const nextIsObject =
    !!nextValue &&
    typeof nextValue === "object" &&
    !Array.isArray(nextValue);

  if (!currentIsObject || !nextIsObject) {
    return JSON.stringify(currentValue ?? null) === JSON.stringify(nextValue ?? null)
      ? []
      : prefix
        ? [prefix]
        : [];
  }

  const keys = Array.from(
    new Set([
      ...Object.keys(currentValue as Record<string, unknown>),
      ...Object.keys(nextValue as Record<string, unknown>),
    ]),
  ).sort((left, right) => left.localeCompare(right));

  return keys.flatMap((key) =>
    collectChangedPaths(
      (currentValue as Record<string, unknown>)[key],
      (nextValue as Record<string, unknown>)[key],
      prefix ? `${prefix}.${key}` : key,
    ),
  );
};

const pushUniqueField = (fields: string[], field: string) => {
  if (!fields.includes(field)) {
    fields.push(field);
  }
};

const getStoredLinkedAccountProfileSnapshot = (restaurant: any) =>
  normalizeLinkedAccountProfileSnapshot(
    restaurant.paymentConnection?.metadata?.linkedAccountProfileSnapshot,
  );

const resolvePlanningLinkedAccountProfileSnapshot = async (restaurant: any) => {
  const storedSnapshot = getStoredLinkedAccountProfileSnapshot(restaurant);
  if (storedSnapshot) {
    return {
      snapshot: storedSnapshot,
      source: "stored" as const,
    };
  }

  const routeAccountId = restaurant.paymentConnection?.routeAccountId;
  if (!routeAccountId || !ENV.RAZORPAY_KEY_ID || !ENV.RAZORPAY_SECRET) {
    return {
      snapshot: undefined,
      source: "missing" as const,
    };
  }

  try {
    const account = await fetchRouteLinkedAccount(routeAccountId, {
      restaurantId: restaurant._id?.toString(),
      operation: "fetch_linked_account_for_preview",
    });
    return {
      snapshot: buildLinkedAccountProfileSnapshotFromAccount(account),
      source: "fetched" as const,
    };
  } catch {
    return {
      snapshot: undefined,
      source: "unavailable" as const,
    };
  }
};

const extractLinkedAccountIdFromDuplicateEmailMessage = (message: string) => {
  const match = message.match(/\b(acc_[A-Za-z0-9]{14}|[A-Za-z0-9]{14})\b/);
  if (!match?.[1]) {
    return undefined;
  }

  return match[1].startsWith("acc_") ? match[1] : `acc_${match[1]}`;
};

const isRouteDuplicateEmailError = (error: unknown): error is AppError =>
  error instanceof AppError &&
  error.statusCode >= 400 &&
  error.statusCode < 500 &&
  error.message.toLowerCase().includes("email already exists");

const tryRecoverExistingLinkedAccountFromDuplicateEmail = async (input: {
  restaurant: any;
  error: AppError;
  context?: RazorpayRouteRequestContext;
}) => {
  const recoveredAccountId = extractLinkedAccountIdFromDuplicateEmailMessage(
    input.error.message,
  );

  if (!recoveredAccountId) {
    return undefined;
  }

  try {
    const existingAccount = await fetchRouteLinkedAccount(recoveredAccountId, {
      ...input.context,
      operation: "recover_duplicate_linked_account",
    });
    const normalizedRestaurantEmail = normalizeEmail(input.restaurant.supportEmail ?? "");
    const normalizedAccountEmail = existingAccount.email
      ? normalizeEmail(existingAccount.email)
      : "";

    if (!normalizedRestaurantEmail || normalizedRestaurantEmail !== normalizedAccountEmail) {
      return undefined;
    }

    return existingAccount.id ?? recoveredAccountId;
  } catch {
    return undefined;
  }
};

const buildPaymentConnectionConfirmationToken = (input: {
  restaurantId: string;
  payload: RestaurantPaymentConnectionOnboardingPayload;
  mode: OnboardingUpdateMode;
  currentRouteAccountId?: string;
  linkedAccountProfileSnapshot?: PaymentConnectionLinkedAccountProfileSnapshot;
}) => {
  const expiresAt = Date.now() + PAYMENT_CONNECTION_CONFIRMATION_TTL_MS;
  const confirmationHash = buildPaymentConnectionConfirmationHash({
    payload: input.payload,
    linkedAccountProfileSnapshot: input.linkedAccountProfileSnapshot,
  });
  const encodedPayload = Buffer.from(
    JSON.stringify({
      restaurantId: input.restaurantId,
      confirmationHash,
      mode: input.mode,
      currentRouteAccountId: input.currentRouteAccountId ?? null,
      expiresAt,
    }),
    "utf8",
  ).toString("base64url");

  const signature = crypto
    .createHmac("sha256", ENV.JWT_SECRET)
    .update(encodedPayload)
    .digest("hex");

  return {
    confirmationToken: `${encodedPayload}.${signature}`,
    confirmationHash,
    confirmationExpiresAt: new Date(expiresAt),
  };
};

const verifyPaymentConnectionConfirmationToken = (input: {
  restaurantId: string;
  payload: RestaurantPaymentConnectionOnboardingPayload;
  mode: OnboardingUpdateMode;
  currentRouteAccountId?: string;
  linkedAccountProfileSnapshot?: PaymentConnectionLinkedAccountProfileSnapshot;
  confirmationToken?: string;
}) => {
  if (!input.confirmationToken) {
    return false;
  }

  const [encodedPayload, providedSignature] = input.confirmationToken.split(".");
  if (!encodedPayload || !providedSignature) {
    throw new AppError("Invalid payment connection confirmation token.", 400);
  }

  const expectedSignature = crypto
    .createHmac("sha256", ENV.JWT_SECRET)
    .update(encodedPayload)
    .digest("hex");

  const isValidSignature =
    providedSignature.length === expectedSignature.length &&
    crypto.timingSafeEqual(
      Buffer.from(providedSignature, "utf8"),
      Buffer.from(expectedSignature, "utf8"),
    );

  if (!isValidSignature) {
    throw new AppError("Invalid payment connection confirmation token.", 400);
  }

  let decodedPayload: {
    restaurantId: string;
    confirmationHash: string;
    mode: OnboardingUpdateMode;
    currentRouteAccountId?: string | null;
    expiresAt: number;
  };

  try {
    decodedPayload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as typeof decodedPayload;
  } catch {
    throw new AppError("Invalid payment connection confirmation token.", 400);
  }

  if (decodedPayload.expiresAt <= Date.now()) {
    throw new AppError("Payment connection confirmation token has expired.", 400);
  }

  if (decodedPayload.restaurantId !== input.restaurantId) {
    throw new AppError("Payment connection confirmation token does not match this restaurant.", 400);
  }

  if (decodedPayload.mode !== input.mode) {
    throw new AppError("Payment connection confirmation token does not match the requested update mode.", 400);
  }

  if (
    (decodedPayload.currentRouteAccountId ?? null) !==
    (input.currentRouteAccountId ?? null)
  ) {
    throw new AppError("Payment connection confirmation token is stale.", 400);
  }

  if (
    decodedPayload.confirmationHash !==
    buildPaymentConnectionConfirmationHash({
      payload: input.payload,
      linkedAccountProfileSnapshot: input.linkedAccountProfileSnapshot,
    })
  ) {
    throw new AppError("Payment connection confirmation token does not match the submitted details.", 400);
  }

  return true;
};

const isPotentialProviderEditLockError = (error: unknown) => {
  if (!(error instanceof AppError)) {
    return false;
  }

  if (error.statusCode < 400 || error.statusCode >= 500) {
    return false;
  }

  const message = error.message.toLowerCase();
  return (
    message.includes("lock") ||
    message.includes("not allowed") ||
    message.includes("cannot") ||
    message.includes("unsupported") ||
    message.includes("activation")
  );
};

const planPaymentConnectionUpdate = async (
  restaurant: any,
  payload: RestaurantPaymentConnectionOnboardingPayload,
  forceReinitiate = false,
) => {
  const normalizedPayload = sortJsonValue(
    normalizeOnboardingPayloadForStorage(payload),
  ) as Record<string, unknown>;
  const storedPayload = getStoredOnboardingPayload(restaurant);
  const changedFields = storedPayload
    ? collectChangedPaths(storedPayload, normalizedPayload)
    : listLeafPaths(normalizedPayload);
  const immutableFields: string[] = [];
  const warnings: string[] = [];
  const providerLockWarnings: string[] = [];
  const currentLinkedAccountProfileSnapshot = buildRestaurantLinkedAccountProfileSnapshot(
    restaurant,
  );
  const planningProfileSnapshot = restaurant.paymentConnection?.routeAccountId
    ? await resolvePlanningLinkedAccountProfileSnapshot(restaurant)
    : {
        snapshot: undefined,
        source: "missing" as const,
      };
  const currentBusinessType =
    (restaurant.paymentConnection?.metadata?.businessType as string | undefined) ??
    (storedPayload?.businessType as string | undefined);

  if (
    restaurant.paymentConnection?.routeAccountId &&
    currentBusinessType &&
    currentBusinessType !== payload.businessType
  ) {
    immutableFields.push("businessType");
  }

  if (restaurant.paymentConnection?.routeAccountId) {
    const baselineSnapshot = planningProfileSnapshot.snapshot;

    if (!baselineSnapshot) {
      warnings.push(
        "Existing linked-account profile details could not be compared, so support-contact changes may need a manual re-check.",
      );
    } else {
      if (
        baselineSnapshot.supportEmail &&
        currentLinkedAccountProfileSnapshot?.supportEmail &&
        baselineSnapshot.supportEmail !== currentLinkedAccountProfileSnapshot.supportEmail
      ) {
        pushUniqueField(changedFields, "restaurant.supportEmail");
        pushUniqueField(immutableFields, "restaurant.supportEmail");
      }

      if (
        baselineSnapshot.supportPhone &&
        currentLinkedAccountProfileSnapshot?.supportPhone &&
        baselineSnapshot.supportPhone !== currentLinkedAccountProfileSnapshot.supportPhone
      ) {
        pushUniqueField(changedFields, "restaurant.supportPhone");
      }

      if (
        baselineSnapshot.legalBusinessName &&
        currentLinkedAccountProfileSnapshot?.legalBusinessName &&
        baselineSnapshot.legalBusinessName !== currentLinkedAccountProfileSnapshot.legalBusinessName
      ) {
        pushUniqueField(changedFields, "restaurant.legalName");
      }
    }
  }

  if (restaurant.paymentConnection?.routeAccountId && !storedPayload) {
    warnings.push(
      "Existing onboarding details were not fully stored locally, so this preview is based on the tracked payment connection metadata.",
    );
  }

  if (
    restaurant.paymentConnection?.routeAccountId &&
    restaurant.paymentConnection?.status === "ACTIVE" &&
    changedFields.length > 0
  ) {
    providerLockWarnings.push(
      "Razorpay may reject some in-place edits after activation. If that happens, re-initiation will be required.",
    );
  }

  if (immutableFields.length > 0) {
    warnings.push(
      "Some requested changes require re-initiating onboarding with a new linked-account draft.",
    );
  }

  return {
    mode:
      forceReinitiate || immutableFields.length > 0
        ? OnboardingUpdateMode.REINITIATE
        : OnboardingUpdateMode.PATCH,
    changedFields,
    immutableFields,
    warnings,
    providerLockWarnings,
    confirmation: buildPaymentConnectionConfirmationToken({
      restaurantId: restaurant._id.toString(),
      payload,
      mode:
        forceReinitiate || immutableFields.length > 0
          ? OnboardingUpdateMode.REINITIATE
          : OnboardingUpdateMode.PATCH,
      currentRouteAccountId: restaurant.paymentConnection?.routeAccountId,
      linkedAccountProfileSnapshot: currentLinkedAccountProfileSnapshot,
    }),
    normalizedPayload,
  };
};

const getPaymentConnectionConfirmationDetails = (plan: Awaited<ReturnType<typeof planPaymentConnectionUpdate>>) => ({
  mode: plan.mode,
  changedFields: plan.changedFields,
  immutableFields: plan.immutableFields,
  warnings: plan.warnings,
  providerLockWarnings: plan.providerLockWarnings,
  requiresConfirmation: true,
  confirmationToken: plan.confirmation.confirmationToken,
  confirmationHash: plan.confirmation.confirmationHash,
  confirmationExpiresAt: plan.confirmation.confirmationExpiresAt,
});

const syncRestaurantPaymentConnectionState = (
  restaurant: any,
  productConfig?: RazorpayRouteProductConfig | null,
) => {
  const activationStatus = productConfig?.activation_status ?? "requested";
  const requirements = normalizeRouteRequirements(productConfig?.requirements);
  const isActive = activationStatus.toLowerCase() === "activated";

  setRestaurantPaymentConnectionFields(restaurant, {
    provider: "RAZORPAY_ROUTE",
    lifecycleStatus: getCurrentPaymentConnectionLifecycleStatus(restaurant),
    activationStatus,
    status: isActive ? "ACTIVE" : "PENDING",
    chargesEnabled: isActive,
    payoutsEnabled: isActive,
    requirements,
    lastSyncedAt: new Date(),
  });
};

const assertRestaurantAccess = (req: Request, restaurantId: string) => {
  if (!req.user?._id) {
    throw new AppError("Unauthorized", 401);
  }

  if (req.user.role === UserRole.ADMIN) {
    return;
  }

  const currentRestaurantId = req.user.restroId?.toString();
  if (!currentRestaurantId || currentRestaurantId !== restaurantId) {
    throw new AppError("Forbidden", 403);
  }
};

export const assertRestaurantPlatformOperationalService = async (
  restaurantId: string | Types.ObjectId,
) => {
  const restaurant = await RestaurantModel.findById(restaurantId).lean();
  if (!restaurant) {
    throw new AppError("Restaurant not found.", 404);
  }

  if (getPlatformReviewStatus(restaurant) === "REJECTED") {
    throw new AppError(
      "This restaurant has been rejected by the platform and cannot perform operational changes.",
      403,
    );
  }

  if (getPlatformSuspensionStatus(restaurant) === "SUSPENDED") {
    throw new AppError(
      "This restaurant has been suspended by the platform and cannot perform operational changes.",
      403,
    );
  }

  if (restaurant.isActive === false) {
    throw new AppError("This restaurant is inactive.", 403);
  }

  return restaurant;
};

const assertRestaurantUniqueness = async (
  payload: Partial<IRestaurant>,
  excludeRestaurantId?: string,
) => {
  if (payload.supportEmail) {
    const existingRestaurant = await RestaurantModel.findOne({
      supportEmail: payload.supportEmail,
      ...(excludeRestaurantId ? { _id: { $ne: new Types.ObjectId(excludeRestaurantId) } } : {}),
    }).lean();

    if (existingRestaurant) {
      throw new AppError("Support email already exists.", 400);
    }
  }

  if (payload.supportPhone) {
    const existingRestaurant = await RestaurantModel.findOne({
      supportPhone: payload.supportPhone,
      ...(excludeRestaurantId ? { _id: { $ne: new Types.ObjectId(excludeRestaurantId) } } : {}),
    }).lean();

    if (existingRestaurant) {
      throw new AppError("Support phone number already exists.", 400);
    }
  }

  if (payload.gstNumber) {
    const existingRestaurant = await RestaurantModel.findOne({
      gstNumber: payload.gstNumber,
      ...(excludeRestaurantId ? { _id: { $ne: new Types.ObjectId(excludeRestaurantId) } } : {}),
    }).lean();

    if (existingRestaurant) {
      throw new AppError("GST number already exists.", 400);
    }
  }
};

/* =====================
   CREATE RESTAURANT
===================== */
export const createRestaurantService = async (req: Request, payload: IRestaurant) => {
  if (!req.user?._id) {
    throw new AppError("Unauthorized", 401);
  }
  if (req.user.restroId) {
    throw new AppError("You have already created a restaurant.", 403);
  }

  const restaurantPayload = normalizeRestaurantPayload(payload);
  if (!restaurantPayload.name || !restaurantPayload.supportEmail || !restaurantPayload.supportPhone) {
    throw new AppError("Restaurant name, support email, and support phone are required.", 400);
  }

  await assertRestaurantUniqueness(restaurantPayload);

  const restaurant = await RestaurantModel.create({
    ...restaurantPayload,
    isActive: restaurantPayload.isActive ?? true,
    isVerified: restaurantPayload.isVerified ?? false,
    ownerUserIds: [req.user._id],
    platformReview: {
      status: "PENDING",
      reason: "",
      reviewedByAdminId: null,
      reviewedAt: null,
    },
    platformSuspension: {
      status: "ACTIVE",
      reason: "",
      updatedByAdminId: null,
      updatedAt: null,
    },
  });

  await UserModel.findByIdAndUpdate(
    req.user._id,
    { restroId: restaurant._id },
    {
      new: true,
      runValidators: true,
    },
  );

  return restaurant;
};

/* =====================
   GET RESTAURANT BY ID
===================== */
export const getRestaurantByIdService = async (req: Request, restaurantId: string) => {
  const restaurantObjectId = toRestaurantObjectId(restaurantId);
  assertRestaurantAccess(req, restaurantId);

  const restaurant = await RestaurantModel.findById(restaurantObjectId).lean();
  if (!restaurant) {
    throw new AppError("Restaurant not found.", 404);
  }

  return restaurant;
};

/* =====================
   GET ALL RESTAURANTS
===================== */
export const getAllRestaurantsService = async () => {
  return RestaurantModel.find().sort({ createdAt: -1 }).lean();
};

/* =====================
   UPDATE RESTAURANT
===================== */
export const updateRestaurantService = async (
  req: Request,
  restaurantId: string,
  payload: Partial<IRestaurant>,
) => {
  const restaurantObjectId = toRestaurantObjectId(restaurantId);
  assertRestaurantAccess(req, restaurantId);
  if (req.user?.role !== UserRole.ADMIN) {
    await assertRestaurantPlatformOperationalService(restaurantObjectId);
  }

  const updateData = normalizeRestaurantPayload(payload);
  const unsetData: Record<string, 1> = {};

  if (payload.legalName !== undefined && updateData.legalName === undefined) {
    delete updateData.legalName;
    unsetData.legalName = 1;
  }

  if (payload.gstNumber !== undefined && updateData.gstNumber === undefined) {
    delete updateData.gstNumber;
    unsetData.gstNumber = 1;
  }

  const definedUpdateData = Object.fromEntries(
    Object.entries(updateData).filter(([, value]) => value !== undefined),
  ) as Partial<IRestaurant>;

  if (!Object.keys(definedUpdateData).length && !Object.keys(unsetData).length) {
    throw new AppError("No restaurant changes were provided.", 400);
  }

  await assertRestaurantUniqueness(definedUpdateData, restaurantId);

  const mongoUpdate: Record<string, unknown> = {};
  if (Object.keys(definedUpdateData).length) {
    mongoUpdate.$set = definedUpdateData;
  }
  if (Object.keys(unsetData).length) {
    mongoUpdate.$unset = unsetData;
  }

  const restaurant = await RestaurantModel.findByIdAndUpdate(
    restaurantObjectId,
    mongoUpdate,
    { new: true, runValidators: true },
  );

  if (!restaurant) {
    throw new AppError("Restaurant not found.", 404);
  }

  return restaurant;
};

/* =====================
   TOGGLE RESTAURANT STATUS
===================== */
export const toggleRestaurantStatusService = async (
  req: Request,
  restaurantId: string,
  isActive: boolean,
) => {
  const restaurantObjectId = toRestaurantObjectId(restaurantId);
  assertRestaurantAccess(req, restaurantId);

  const restaurant = await RestaurantModel.findByIdAndUpdate(
    restaurantObjectId,
    { isActive },
    { new: true, runValidators: true },
  );

  if (!restaurant) {
    throw new AppError("Restaurant not found.", 404);
  }

  return restaurant;
};

const mapPaymentConnection = (restaurant: any) => ({
  provider: restaurant.paymentConnection?.provider ?? "RAZORPAY_ROUTE",
  status: restaurant.paymentConnection?.status ?? "NOT_CONNECTED",
  lifecycleStatus: getCurrentPaymentConnectionLifecycleStatus(restaurant),
  routeAccountId: restaurant.paymentConnection?.routeAccountId ?? null,
  stakeholderId: restaurant.paymentConnection?.stakeholderId ?? null,
  productConfigId: restaurant.paymentConnection?.productConfigId ?? null,
  activationStatus: restaurant.paymentConnection?.activationStatus ?? null,
  onboardingLink: restaurant.paymentConnection?.onboardingLink ?? "",
  chargesEnabled: restaurant.paymentConnection?.chargesEnabled ?? false,
  payoutsEnabled: restaurant.paymentConnection?.payoutsEnabled ?? false,
  requirements: restaurant.paymentConnection?.requirements ?? [],
  lastSubmittedAt: restaurant.paymentConnection?.lastSubmittedAt ?? null,
  lastSyncedAt: restaurant.paymentConnection?.lastSyncedAt ?? null,
  savedOnboardingPayload: getPaymentConnectionSavedOnboardingPayload(restaurant),
  lockedFields: restaurant.paymentConnection?.routeAccountId ? ["businessType"] : [],
});

const buildPaymentConnectionOnboardingLink = () =>
  `${ENV.APP_BASE_URL.replace(/\/+$/, "")}/admin/subscriptions`;

const assertRestaurantPaymentConnectionPrerequisites = (restaurant: any) => {
  const fieldErrors: ApiFieldError[] = [];

  if (!normalizeWhitespace(restaurant.name ?? "")) {
    fieldErrors.push({
      field: "restaurant.name",
      message: "Restaurant name is required before starting payment onboarding.",
    });
  }

  if (!restaurant.supportEmail?.trim()) {
    fieldErrors.push({
      field: "restaurant.supportEmail",
      message: "Add the restaurant support email before starting payment onboarding.",
    });
  }

  if (!/^[0-9]{10}$/.test(normalizeDigits(restaurant.supportPhone ?? ""))) {
    fieldErrors.push({
      field: "restaurant.supportPhone",
      message: "Add a valid 10-digit restaurant support phone before starting payment onboarding.",
    });
  }

  if (fieldErrors.length > 0) {
    throw new AppError(
      fieldErrors[0]?.message ?? "Restaurant details are incomplete.",
      400,
      createValidationDetails(fieldErrors),
    );
  }
};

const persistPaymentConnectionDraft = async (
  restaurant: any,
  patch: Record<string, unknown>,
) => {
  const nextStatus =
    typeof patch.status === "string"
      ? patch.status
      : restaurant.paymentConnection?.status === "ACTIVE"
        ? "ACTIVE"
        : "PENDING";

  setRestaurantPaymentConnectionFields(restaurant, {
    provider: "RAZORPAY_ROUTE",
    lifecycleStatus: getCurrentPaymentConnectionLifecycleStatus(restaurant),
    onboardingLink: buildPaymentConnectionOnboardingLink(),
    status: nextStatus,
    ...patch,
  });

  await restaurant.save();
};

const buildLinkedAccountProfilePayload = (
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => ({
  category: payload.businessCategory,
  subcategory: payload.businessSubcategory,
  addresses: {
    registered: {
      street1: payload.businessAddress.street1,
      ...(payload.businessAddress.street2
        ? { street2: payload.businessAddress.street2 }
        : {}),
      city: payload.businessAddress.city,
      state: payload.businessAddress.state,
      postal_code: payload.businessAddress.postalCode,
      country: normalizeCountry(payload.businessAddress.country),
    },
  },
});
const buildUpdateLinkedAccountProfilePayload = (
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => {
  const requestPayload = {
    category: payload.businessCategory,
    subcategory: payload.businessSubcategory,
    addresses: {
      operation: {
        street1: payload.businessAddress.street1,
        ...(payload.businessAddress.street2
          ? { street2: payload.businessAddress.street2 }
          : {}),
        city: payload.businessAddress.city,
        state: payload.businessAddress.state,
        postal_code: payload.businessAddress.postalCode,
        country: normalizeCountry(payload.businessAddress.country),
      },
    },
  };

  logRazorpayRouteDebug("update linked account profile payload built", {
    requestBodySummary: summarizeRouteRequestBody({ profile: requestPayload }),
  });

  return requestPayload;
};

const buildStakeholderResidentialAddressPayload = (
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => {

  const residential = {
    ...(payload.stakeholder.address.street ? { street: payload.stakeholder.address.street } : {}),
    ...(payload.stakeholder.address.city ? { city: payload.stakeholder.address.city } : {}),
    ...(payload.stakeholder.address.state ? { state: payload.stakeholder.address.state } : {}),
    ...(payload.stakeholder.address.postalCode
      ? { postal_code: payload.stakeholder.address.postalCode }
      : {}),
    ...(payload.stakeholder.address.country
      ? { country: normalizeCountry(payload.stakeholder.address.country) }
      : {}),
  };

  return Object.keys(residential).length > 0 ? { residential } : undefined;
};

const buildStakeholderPayload = (
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => {
  const addresses = buildStakeholderResidentialAddressPayload(payload);

  return {
    ...(payload.stakeholder.name ? { name: payload.stakeholder.name } : {}),
    email: payload.stakeholder.email,
    ...(payload.stakeholder.pan
      ? {
          kyc: {
            pan: payload.stakeholder.pan,
          },
        }
      : {}),
    ...(payload.stakeholder.phone
      ? {
          phone: {
            primary: Number(payload.stakeholder.phone),
          },
        }
      : {}),
    ...(typeof payload.stakeholder.percentageOwnership === "number"
      ? { percentage_ownership: payload.stakeholder.percentageOwnership }
      : {}),
    ...(addresses ? { addresses } : {}),
  };
};

const createLinkedAccountForRestaurant = async (
  restaurant: any,
  payload: RestaurantPaymentConnectionOnboardingPayload,
  context?: RazorpayRouteRequestContext,
) => {
  const legalInfo = buildLinkedAccountLegalInfo(payload);
  const requestContext = {
    ...context,
    restaurantId: context?.restaurantId ?? restaurant._id?.toString(),
    operation: "create_linked_account",
  };

  try {
    const account = await razorpayRouteRequest<{ id: string }>("POST", "/v2/accounts", {
      type: "route",
      email: restaurant.supportEmail,
      phone: restaurant.supportPhone,
      legal_business_name: restaurant.legalName || restaurant.name,
      ...(payload.customerFacingBusinessName
        ? { customer_facing_business_name: payload.customerFacingBusinessName }
        : {}),
      business_type: payload.businessType,
      ...(payload.stakeholder.name ? { contact_name: payload.stakeholder.name } : {}),
      profile: buildLinkedAccountProfilePayload(payload),
      ...(legalInfo ? { legal_info: legalInfo } : {}),
    }, requestContext);

    return account.id;
  } catch (error) {
    if (isRouteDuplicateEmailError(error)) {
      const recoveredAccountId = await tryRecoverExistingLinkedAccountFromDuplicateEmail({
        restaurant,
        error,
        context: requestContext,
      });

      if (recoveredAccountId) {
        return recoveredAccountId;
      }
    }

    throw error;
  }
};

const updateLinkedAccountForRestaurant = async (
  accountId: string,
  restaurant: any,
  payload: RestaurantPaymentConnectionOnboardingPayload,
  context?: RazorpayRouteRequestContext,
) => {
  const legalInfo = buildLinkedAccountLegalInfo(payload);

  return razorpayRouteRequest("PATCH", `/v2/accounts/${accountId}`, {
    phone: restaurant.supportPhone,
    legal_business_name: restaurant.legalName || restaurant.name,
    ...(payload.customerFacingBusinessName
      ? { customer_facing_business_name: payload.customerFacingBusinessName }
      : {}),
    ...(payload.stakeholder.name ? { contact_name: payload.stakeholder.name } : {}),
    profile: buildUpdateLinkedAccountProfilePayload(payload),
    ...(legalInfo ? { legal_info: legalInfo } : {}),
  }, {
    ...context,
    restaurantId: context?.restaurantId ?? restaurant._id?.toString(),
    operation: "update_linked_account",
    routeAccountId: accountId,
  });
};

const createStakeholderForRestaurant = async (
  accountId: string,
  payload: RestaurantPaymentConnectionOnboardingPayload,
  context?: RazorpayRouteRequestContext,
) => {
  const stakeholder = await razorpayRouteRequest<{ id: string }>(
    "POST",
    `/v2/accounts/${accountId}/stakeholders`,
    buildStakeholderPayload(payload),
    {
      ...context,
      operation: "create_stakeholder",
      routeAccountId: accountId,
    },
  );

  return stakeholder.id;
};

const updateStakeholderForRestaurant = async (
  accountId: string,
  stakeholderId: string,
  payload: RestaurantPaymentConnectionOnboardingPayload,
  context?: RazorpayRouteRequestContext,
) =>
  razorpayRouteRequest(
    "PATCH",
    `/v2/accounts/${accountId}/stakeholders/${stakeholderId}`,
    buildStakeholderPayload(payload),
    {
      ...context,
      operation: "update_stakeholder",
      routeAccountId: accountId,
      stakeholderId,
    },
  );

const requestRouteProductConfig = async (
  accountId: string,
  context?: RazorpayRouteRequestContext,
) =>
  razorpayRouteRequest<RazorpayRouteProductConfig>(
    "POST",
    `/v2/accounts/${accountId}/products`,
    {
      product_name: "route",
      tnc_accepted: true,
    },
    {
      ...context,
      operation: "request_product_config",
      routeAccountId: accountId,
    },
  );

const updateRouteProductConfig = async (
  accountId: string,
  productConfigId: string,
  payload: RestaurantPaymentConnectionOnboardingPayload,
  context?: RazorpayRouteRequestContext,
) =>
  razorpayRouteRequest<RazorpayRouteProductConfig>(
    "PATCH",
    `/v2/accounts/${accountId}/products/${productConfigId}`,
    {
      settlements: {
        account_number: payload.bankAccount.accountNumber,
        ifsc_code: payload.bankAccount.ifscCode,
        beneficiary_name: payload.bankAccount.beneficiaryName,
      },
      tnc_accepted: payload.acceptTerms,
    },
    {
      ...context,
      operation: "update_product_config",
      routeAccountId: accountId,
      productConfigId,
    },
  );

const fetchRouteProductConfig = async (
  accountId: string,
  productConfigId: string,
  context?: RazorpayRouteRequestContext,
) =>
  razorpayRouteRequest<RazorpayRouteProductConfig>(
    "GET",
    `/v2/accounts/${accountId}/products/${productConfigId}`,
    undefined,
    {
      ...context,
      operation: context?.operation ?? "fetch_product_config",
      routeAccountId: accountId,
      productConfigId,
    },
  );

const extractOnboardingPayload = (
  payload: RestaurantPaymentConnectionOnboardingPayload | StartRestaurantPaymentConnectionPayload,
): RestaurantPaymentConnectionOnboardingPayload => ({
  businessType: payload.businessType,
  businessCategory: payload.businessCategory,
  businessSubcategory: payload.businessSubcategory,
  customerFacingBusinessName: payload.customerFacingBusinessName,
  businessAddress: payload.businessAddress,
  legalInfo: payload.legalInfo,
  bankAccount: payload.bankAccount,
  stakeholder: payload.stakeholder,
  acceptTerms: payload.acceptTerms,
});

const persistResolvedPaymentConnectionState = async (input: {
  restaurant: any;
  routeAccountId: string;
  stakeholderId: string;
  productConfigId: string;
  productConfig: RazorpayRouteProductConfig;
  payload: RestaurantPaymentConnectionOnboardingPayload;
  mode: OnboardingUpdateMode;
  metadataPatch?: Record<string, unknown>;
}) => {
  setRestaurantPaymentConnectionFields(input.restaurant, {
    provider: "RAZORPAY_ROUTE",
    lifecycleStatus: getCurrentPaymentConnectionLifecycleStatus(input.restaurant),
    routeAccountId: input.routeAccountId,
    stakeholderId: input.stakeholderId,
    productConfigId: input.productConfigId,
    onboardingLink: buildPaymentConnectionOnboardingLink(),
    lastSubmittedAt: new Date(),
  });
  setRestaurantPaymentConnectionMetadata(input.restaurant, {
    businessType: input.payload.businessType,
    businessCategory: input.payload.businessCategory,
    businessSubcategory: input.payload.businessSubcategory,
    stakeholderEmail: input.payload.stakeholder.email,
    linkedAccountMode: "route",
    linkedAccountProfileSnapshot:
      buildRestaurantLinkedAccountProfileSnapshot(input.restaurant),
    lastSubmittedPayload: normalizeOnboardingPayloadForStorage(input.payload),
    lastUpdateMode: input.mode,
    ...(input.metadataPatch ?? {}),
  });

  syncRestaurantPaymentConnectionState(input.restaurant, input.productConfig);
  await input.restaurant.save();

  return mapPaymentConnection(input.restaurant.toObject ? input.restaurant.toObject() : input.restaurant);
};

const upsertRestaurantPaymentConnectionDraft = async (input: {
  restaurant: any;
  payload: RestaurantPaymentConnectionOnboardingPayload;
  context?: RazorpayRouteRequestContext;
}) => {
  const routeContext = {
    ...input.context,
    restaurantId: input.context?.restaurantId ?? input.restaurant._id?.toString(),
  };
  let routeAccountId = input.restaurant.paymentConnection?.routeAccountId;
  if (!routeAccountId) {
    routeAccountId = await createLinkedAccountForRestaurant(
      input.restaurant,
      input.payload,
      routeContext,
    );
    await persistPaymentConnectionDraft(input.restaurant, {
      routeAccountId,
    });
  } else {
    await updateLinkedAccountForRestaurant(
      routeAccountId,
      input.restaurant,
      input.payload,
      routeContext,
    );
  }

  let stakeholderId = input.restaurant.paymentConnection?.stakeholderId;
  if (!stakeholderId) {
    stakeholderId = await createStakeholderForRestaurant(
      routeAccountId,
      input.payload,
      routeContext,
    );
    await persistPaymentConnectionDraft(input.restaurant, {
      routeAccountId,
      stakeholderId,
    });
  } else {
    await updateStakeholderForRestaurant(
      routeAccountId,
      stakeholderId,
      input.payload,
      routeContext,
    );
  }

  let productConfigId = input.restaurant.paymentConnection?.productConfigId;
  const requestedProductConfig = productConfigId
    ? await fetchRouteProductConfig(routeAccountId, productConfigId, routeContext)
    : await requestRouteProductConfig(routeAccountId, routeContext);

  productConfigId = requestedProductConfig.id ?? productConfigId;

  if (!productConfigId) {
    throw new AppError("Razorpay did not return a Route product configuration id.", 502);
  }

  await persistPaymentConnectionDraft(input.restaurant, {
    routeAccountId,
    stakeholderId,
    productConfigId,
  });

  const updatedProductConfig = await updateRouteProductConfig(
    routeAccountId,
    productConfigId,
    input.payload,
    routeContext,
  );

  return persistResolvedPaymentConnectionState({
    restaurant: input.restaurant,
    routeAccountId,
    stakeholderId,
    productConfigId,
    productConfig: updatedProductConfig,
    payload: input.payload,
    mode: OnboardingUpdateMode.PATCH,
  });
};

const reinitiateRestaurantPaymentConnectionDraft = async (input: {
  restaurant: any;
  payload: RestaurantPaymentConnectionOnboardingPayload;
  reinitiateReason?: string;
  context?: RazorpayRouteRequestContext;
}) => {
  const routeContext = {
    ...input.context,
    restaurantId: input.context?.restaurantId ?? input.restaurant._id?.toString(),
  };
  const previousConnection =
    input.restaurant.paymentConnection?.routeAccountId ||
    input.restaurant.paymentConnection?.stakeholderId ||
    input.restaurant.paymentConnection?.productConfigId
      ? {
          routeAccountId: input.restaurant.paymentConnection?.routeAccountId ?? null,
          stakeholderId: input.restaurant.paymentConnection?.stakeholderId ?? null,
          productConfigId: input.restaurant.paymentConnection?.productConfigId ?? null,
          activationStatus: input.restaurant.paymentConnection?.activationStatus ?? null,
          replacedAt: new Date(),
          reason: input.reinitiateReason ?? "reinitiate",
        }
      : null;

  const routeAccountId = await createLinkedAccountForRestaurant(
    input.restaurant,
    input.payload,
    routeContext,
  );
  await persistPaymentConnectionDraft(input.restaurant, {
    routeAccountId,
  });
  const stakeholderId = await createStakeholderForRestaurant(
    routeAccountId,
    input.payload,
    routeContext,
  );
  await persistPaymentConnectionDraft(input.restaurant, {
    routeAccountId,
    stakeholderId,
  });
  const requestedProductConfig = await requestRouteProductConfig(routeAccountId, routeContext);
  const productConfigId = requestedProductConfig.id;

  if (!productConfigId) {
    throw new AppError("Razorpay did not return a Route product configuration id.", 502);
  }

  await persistPaymentConnectionDraft(input.restaurant, {
    routeAccountId,
    stakeholderId,
    productConfigId,
  });

  const updatedProductConfig = await updateRouteProductConfig(
    routeAccountId,
    productConfigId,
    input.payload,
    routeContext,
  );
  const previousConnections = getPaymentConnectionPreviousConnections(input.restaurant);

  if (previousConnection) {
    previousConnections.unshift(previousConnection);
  }

  return persistResolvedPaymentConnectionState({
    restaurant: input.restaurant,
    routeAccountId,
    stakeholderId,
    productConfigId,
    productConfig: updatedProductConfig,
    payload: input.payload,
    mode: OnboardingUpdateMode.REINITIATE,
    metadataPatch: {
      previousConnections,
      reinitiatedFrom: previousConnection,
    },
  });
};

const buildArchivedPaymentConnectionSnapshot = (input: {
  restaurant: any;
  action: ManageRestaurantPaymentConnectionLifecyclePayload["action"];
  reason?: string;
}) => ({
  routeAccountId: input.restaurant.paymentConnection?.routeAccountId ?? null,
  stakeholderId: input.restaurant.paymentConnection?.stakeholderId ?? null,
  productConfigId: input.restaurant.paymentConnection?.productConfigId ?? null,
  status: input.restaurant.paymentConnection?.status ?? "NOT_CONNECTED",
  activationStatus: input.restaurant.paymentConnection?.activationStatus ?? null,
  lifecycleStatus: getCurrentPaymentConnectionLifecycleStatus(input.restaurant),
  chargesEnabled: input.restaurant.paymentConnection?.chargesEnabled ?? false,
  payoutsEnabled: input.restaurant.paymentConnection?.payoutsEnabled ?? false,
  requirements: (input.restaurant.paymentConnection?.requirements ?? []).map((requirement: any) =>
    requirement && typeof requirement === "object" ? { ...requirement } : requirement,
  ),
  action: input.action,
  reason: input.reason ?? null,
  archivedAt: new Date(),
});

const deleteRestaurantPaymentConnectionState = async (input: {
  restaurant: any;
  reason?: string;
}) => {
  const previousConnections = getPaymentConnectionPreviousConnections(input.restaurant);
  previousConnections.unshift(
    buildArchivedPaymentConnectionSnapshot({
      restaurant: input.restaurant,
      action: "DELETE",
      reason: input.reason,
    }),
  );

  unsetRestaurantPaymentConnectionFields(input.restaurant, [
    "routeAccountId",
    "stakeholderId",
    "productConfigId",
    "activationStatus",
    "lastSubmittedAt",
    "lastSyncedAt",
    "lifecycleChangedAt",
  ]);

  setRestaurantPaymentConnectionFields(input.restaurant, {
    provider: "RAZORPAY_ROUTE",
    status: "NOT_CONNECTED",
    lifecycleStatus: "ENABLED",
    onboardingLink: buildPaymentConnectionOnboardingLink(),
    chargesEnabled: false,
    payoutsEnabled: false,
    requirements: [],
  });

  setRestaurantPaymentConnectionMetadata(input.restaurant, {
    previousConnections,
    lastLifecycleAction: "DELETE",
    lastLifecycleReason: input.reason ?? null,
    lastLifecycleChangedAt: new Date(),
    lastDeletedAt: new Date(),
  });

  await input.restaurant.save();

  return mapPaymentConnection(input.restaurant.toObject ? input.restaurant.toObject() : input.restaurant);
};

const setRestaurantPaymentConnectionLifecycleState = async (input: {
  restaurant: any;
  lifecycleStatus: PaymentConnectionLifecycleStatus;
  reason?: string;
}) => {
  setRestaurantPaymentConnectionFields(input.restaurant, {
    provider: "RAZORPAY_ROUTE",
    lifecycleStatus: input.lifecycleStatus,
    lifecycleChangedAt: new Date(),
  });
  setRestaurantPaymentConnectionMetadata(input.restaurant, {
    lastLifecycleAction:
      input.lifecycleStatus === "INACTIVE" ? "INACTIVATE" : "REACTIVATE",
    lastLifecycleReason: input.reason ?? null,
    lastLifecycleChangedAt: new Date(),
  });

  await input.restaurant.save();

  return mapPaymentConnection(input.restaurant.toObject ? input.restaurant.toObject() : input.restaurant);
};

export const getRestaurantPaymentConnectionService = async (
  req: Request,
  restaurantId: string,
) => {
  const restaurantObjectId = toRestaurantObjectId(restaurantId);
  assertRestaurantAccess(req, restaurantId);
  await sanitizeStoredPaymentConnectionLock(restaurantObjectId.toString());

  const restaurant = await RestaurantModel.findById(restaurantObjectId).lean();
  if (!restaurant) {
    throw new AppError("Restaurant not found.", 404);
  }

  if (
    restaurant.paymentConnection?.routeAccountId &&
    restaurant.paymentConnection?.productConfigId &&
    ENV.RAZORPAY_KEY_ID &&
    ENV.RAZORPAY_SECRET
  ) {
    try {
      const productConfig = await fetchRouteProductConfig(
        restaurant.paymentConnection.routeAccountId,
        restaurant.paymentConnection.productConfigId,
        {
          requestId: req.requestId,
          restaurantId,
          operation: "sync_payment_connection_on_get",
        },
      );

      const restaurantDoc = await RestaurantModel.findById(restaurantObjectId);
      if (restaurantDoc) {
        syncRestaurantPaymentConnectionState(restaurantDoc, productConfig);
        await restaurantDoc.save();
        return mapPaymentConnection(restaurantDoc.toObject());
      }
    } catch {
      return mapPaymentConnection(restaurant);
    }
  }

  return mapPaymentConnection(restaurant);
};

export const previewRestaurantPaymentConnectionService = async (
  req: Request,
  restaurantId: string,
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => {
  const restaurantObjectId = toRestaurantObjectId(restaurantId);
  assertRestaurantAccess(req, restaurantId);
  await sanitizeStoredPaymentConnectionLock(restaurantObjectId.toString());

  const restaurant = await RestaurantModel.findById(restaurantObjectId);
  if (!restaurant) {
    throw new AppError("Restaurant not found.", 404);
  }

  assertRestaurantPaymentConnectionPrerequisites(restaurant);

  const plan = await planPaymentConnectionUpdate(restaurant, payload);

  return getPaymentConnectionConfirmationDetails(plan);
};

export const startRestaurantPaymentConnectionService = async (
  req: Request,
  restaurantId: string,
  payload: StartRestaurantPaymentConnectionPayload,
) => {
  const restaurantObjectId = toRestaurantObjectId(restaurantId);
  assertRestaurantAccess(req, restaurantId);
  if (req.user?.role !== UserRole.ADMIN) {
    await assertRestaurantPlatformOperationalService(restaurantObjectId);
  }

  const lock = await acquirePaymentConnectionLock(restaurantObjectId.toString(), "ONBOARD");
  if (!lock.restaurant) {
    throw new AppError("A payment onboarding update is already in progress.", 409);
  }

  try {
    const restaurant = lock.restaurant;
    const routeContext: RazorpayRouteRequestContext = {
      requestId: req.requestId,
      restaurantId,
    };
    const onboardingPayload = extractOnboardingPayload(payload);
    assertRestaurantPaymentConnectionPrerequisites(restaurant);

    const plan = await planPaymentConnectionUpdate(
      restaurant,
      onboardingPayload,
      payload.forceReinitiate === true,
    );
    const currentLinkedAccountProfileSnapshot =
      buildRestaurantLinkedAccountProfileSnapshot(restaurant);

    logRazorpayRouteDebug("onboard plan resolved", {
      ...normalizeRouteLogContext({
        ...routeContext,
        routeAccountId: restaurant.paymentConnection?.routeAccountId,
      }),
      mode: plan.mode,
      forceReinitiate: payload.forceReinitiate === true,
      hasConfirmationToken: Boolean(payload.confirmationToken),
      credentials: getRazorpayRouteCredentialDebugInfo(),
    });

    if (payload.confirmationToken) {
      verifyPaymentConnectionConfirmationToken({
        restaurantId,
        payload: onboardingPayload,
        mode: plan.mode,
        currentRouteAccountId: restaurant.paymentConnection?.routeAccountId,
        linkedAccountProfileSnapshot: currentLinkedAccountProfileSnapshot,
        confirmationToken: payload.confirmationToken,
      });
    } else if (restaurant.paymentConnection?.routeAccountId) {
      throw new AppError(
        "Review the detected onboarding changes and confirm before submitting this Route update.",
        409,
        getPaymentConnectionConfirmationDetails(plan),
      );
    }

    try {
      if (
        restaurant.paymentConnection?.routeAccountId &&
        plan.mode === OnboardingUpdateMode.REINITIATE
      ) {
        return await reinitiateRestaurantPaymentConnectionDraft({
          restaurant,
          payload: onboardingPayload,
          reinitiateReason: payload.reinitiateReason,
          context: routeContext,
        });
      }

      return await upsertRestaurantPaymentConnectionDraft({
        restaurant,
        payload: onboardingPayload,
        context: routeContext,
      });
    } catch (error) {
      if (
        plan.mode === OnboardingUpdateMode.PATCH &&
        restaurant.paymentConnection?.routeAccountId &&
        isPotentialProviderEditLockError(error)
      ) {
        const reinitiatePlan = await planPaymentConnectionUpdate(
          restaurant,
          onboardingPayload,
          true,
        );

        throw new AppError(
          "Razorpay rejected the in-place onboarding update. Preview again and confirm re-initiation to continue.",
          409,
          {
            ...getPaymentConnectionConfirmationDetails(reinitiatePlan),
            warnings: reinitiatePlan.warnings,
            providerLockWarnings: reinitiatePlan.providerLockWarnings,
            providerLockDetected: true,
          },
        );
      }

      throw error;
    }
  } finally {
    await releasePaymentConnectionLock(restaurantObjectId.toString(), lock.lockToken).catch(
      () => undefined,
    );
  }
};

export const completeRestaurantPaymentConnectionService = async (
  req: Request,
  restaurantId: string,
) => {
  const restaurantObjectId = toRestaurantObjectId(restaurantId);
  assertRestaurantAccess(req, restaurantId);
  if (req.user?.role !== UserRole.ADMIN) {
    await assertRestaurantPlatformOperationalService(restaurantObjectId);
  }
  await sanitizeStoredPaymentConnectionLock(restaurantObjectId.toString());

  const restaurant = await RestaurantModel.findById(restaurantObjectId);
  if (!restaurant) {
    throw new AppError("Restaurant not found.", 404);
  }

  if (
    !restaurant.paymentConnection?.routeAccountId ||
    !restaurant.paymentConnection?.productConfigId
  ) {
    throw new AppError("Start the onboarding flow before syncing the payment connection.", 400);
  }

  const productConfig = await fetchRouteProductConfig(
    restaurant.paymentConnection.routeAccountId,
    restaurant.paymentConnection.productConfigId,
    {
      requestId: req.requestId,
      restaurantId,
      operation: "complete_payment_connection_sync",
    },
  );

  syncRestaurantPaymentConnectionState(restaurant, productConfig);

  await restaurant.save();

  return mapPaymentConnection(restaurant.toObject ? restaurant.toObject() : restaurant);
};

export const manageRestaurantPaymentConnectionLifecycleService = async (
  req: Request,
  restaurantId: string,
  payload: ManageRestaurantPaymentConnectionLifecyclePayload,
) => {
  const restaurantObjectId = toRestaurantObjectId(restaurantId);
  assertRestaurantAccess(req, restaurantId);
  if (req.user?.role !== UserRole.ADMIN) {
    await assertRestaurantPlatformOperationalService(restaurantObjectId);
  }
  await sanitizeStoredPaymentConnectionLock(restaurantObjectId.toString());

  const lock = await acquirePaymentConnectionLock(restaurantObjectId.toString(), "MANAGE");
  if (!lock.restaurant) {
    throw new AppError("A payment onboarding update is already in progress.", 409);
  }

  try {
    const restaurant = lock.restaurant;

    if (!restaurant.paymentConnection?.routeAccountId) {
      throw new AppError(
        "No Razorpay Route connection is currently linked to this restaurant.",
        400,
      );
    }

    if (payload.action === "DELETE") {
      return await deleteRestaurantPaymentConnectionState({
        restaurant,
        reason: payload.reason,
      });
    }

    return await setRestaurantPaymentConnectionLifecycleState({
      restaurant,
      lifecycleStatus:
        payload.action === "INACTIVATE" ? "INACTIVE" : "ENABLED",
      reason: payload.reason,
    });
  } finally {
    await releasePaymentConnectionLock(restaurantObjectId.toString(), lock.lockToken).catch(
      () => undefined,
    );
  }
};
