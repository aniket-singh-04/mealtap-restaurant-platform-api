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
} from "../repositories/payment-connection.repository";
import { UserModel } from "../model/user.model";
import { OnboardingUpdateMode } from "../types/platformTypes";
import type { IRestaurant } from "../types/restaurantTypes";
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
    name: string;
    email: string;
    phone: string;
    pan: string;
    percentageOwnership: number;
    address: {
      street1: string;
      street2?: string;
      city: string;
      state: string;
      postalCode: string;
      country: string;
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

type RazorpayRouteProductConfig = {
  id?: string;
  product_name?: string;
  activation_status?: string;
  active_configuration?: Record<string, unknown>;
  requested_configuration?: Record<string, unknown>;
  requirements?: unknown;
};

type ApiFieldError = {
  field: string;
  message: string;
};

type ApiValidationDetails = {
  formErrors: string[];
  fieldErrors: ApiFieldError[];
  provider?: "RAZORPAY_ROUTE";
  code?: string;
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
  email: "restaurant.supportEmail",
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
  "addresses.residential.street": "stakeholder.address.street1",
  "addresses.residential.street1": "stakeholder.address.street1",
  "addresses.residential.street2": "stakeholder.address.street2",
  "addresses.residential.city": "stakeholder.address.city",
  "addresses.residential.state": "stakeholder.address.state",
  "addresses.residential.postal_code": "stakeholder.address.postalCode",
  "addresses.residential.country": "stakeholder.address.country",
  "settlements.account_number": "bankAccount.accountNumber",
  "settlements.ifsc_code": "bankAccount.ifscCode",
  "settlements.beneficiary_name": "bankAccount.beneficiaryName",
  tnc_accepted: "acceptTerms",
};

const mapRouteErrorField = (field?: string) => {
  if (!field) {
    return undefined;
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

  if (payload.businessType === "partnership") {
    legalInfo.pan = getEffectiveBusinessPan(payload);
  }

  if (payload.legalInfo.gst) {
    legalInfo.gst = payload.legalInfo.gst;
  }

  return Object.keys(legalInfo).length > 0 ? legalInfo : undefined;
};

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

  if (payload.name !== undefined) {
    const name = payload.name.trim();
    if (name.length < 2) {
      throw new AppError("Restaurant name must be at least 2 characters.", 400);
    }
    updateData.name = name;
  }

  if (payload.legalName !== undefined) {
    updateData.legalName = payload.legalName.trim() || undefined;
  }

  if (payload.gstNumber !== undefined) {
    updateData.gstNumber = payload.gstNumber.trim().toUpperCase() || undefined;
  }

  if (payload.supportEmail !== undefined) {
    updateData.supportEmail = normalizeEmail(payload.supportEmail);
  }

  if (payload.supportPhone !== undefined) {
    updateData.supportPhone = normalizeSupportPhone(payload.supportPhone);
  }

  if (payload.isActive !== undefined) {
    updateData.isActive = payload.isActive;
  }

  if (payload.isVerified !== undefined) {
    updateData.isVerified = payload.isVerified;
  }

  return updateData;
};

const assertRouteKeysConfigured = () => {
  if (!ENV.RAZORPAY_KEY_ID || !ENV.RAZORPAY_SECRET) {
    throw new AppError(
      "Platform Razorpay credentials are missing. Add the platform Route-enabled keys to the environment first.",
      500,
    );
  }
};

const buildRazorpayAuthHeader = () =>
  `Basic ${Buffer.from(`${ENV.RAZORPAY_KEY_ID}:${ENV.RAZORPAY_SECRET}`).toString("base64")}`;

const mapRouteApiError = async (response: Response) => {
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

  const mappedField = mapRouteErrorField(
    typeof providerError?.field === "string" ? providerError.field : undefined,
  );
  const details = createValidationDetails(
    mappedField ? [{ field: mappedField, message }] : [],
    mappedField ? [] : [message],
    {
      provider: "RAZORPAY_ROUTE",
      code: typeof providerError?.code === "string" ? providerError.code : undefined,
    },
  );

  return new AppError(
    message,
    response.status >= 400 && response.status < 500 ? response.status : 502,
    details,
  );
};

const razorpayRouteRequest = async <T,>(
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: Record<string, unknown>,
) => {
  assertRouteKeysConfigured();

  const response = await fetch(`https://api.razorpay.com${path}`, {
    method,
    headers: {
      Authorization: buildRazorpayAuthHeader(),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    throw await mapRouteApiError(response);
  }

  return (await response.json()) as T;
};

const normalizeCountry = (value?: string) => (value?.trim().toUpperCase() || "IN");

const normalizeRouteRequirements = (
  value: unknown,
  prefix = "",
  output: string[] = [],
) => {
  if (Array.isArray(value)) {
    for (const entry of value) {
      normalizeRouteRequirements(entry, prefix, output);
    }
    return output;
  }

  if (typeof value === "string") {
    output.push(prefix ? `${prefix}: ${value}` : value);
    return output;
  }

  if (value && typeof value === "object") {
    for (const [key, nestedValue] of Object.entries(value)) {
      normalizeRouteRequirements(
        nestedValue,
        prefix ? `${prefix}.${key}` : key,
        output,
      );
    }
  }

  return output;
};

const PAYMENT_CONNECTION_CONFIRMATION_TTL_MS = 10 * 60 * 1000;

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
    name: payload.stakeholder.name,
    email: payload.stakeholder.email,
    phone: payload.stakeholder.phone,
    pan: payload.stakeholder.pan,
    percentageOwnership: payload.stakeholder.percentageOwnership,
    address: {
      street1: payload.stakeholder.address.street1,
      street2: payload.stakeholder.address.street2 ?? undefined,
      city: payload.stakeholder.address.city,
      state: payload.stakeholder.address.state,
      postalCode: payload.stakeholder.address.postalCode,
      country: normalizeCountry(payload.stakeholder.address.country),
    },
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

const buildPaymentConnectionPayloadHash = (
  payload: RestaurantPaymentConnectionOnboardingPayload,
) =>
  crypto
    .createHash("sha256")
    .update(
      JSON.stringify(sortJsonValue(normalizeOnboardingPayloadForStorage(payload))),
    )
    .digest("hex");

const getStoredOnboardingPayload = (restaurant: any) => {
  const payload = restaurant.paymentConnection?.metadata?.lastSubmittedPayload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return undefined;
  }

  return sortJsonValue(payload) as Record<string, unknown>;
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

const buildPaymentConnectionConfirmationToken = (input: {
  restaurantId: string;
  payload: RestaurantPaymentConnectionOnboardingPayload;
  mode: OnboardingUpdateMode;
  currentRouteAccountId?: string;
}) => {
  const expiresAt = Date.now() + PAYMENT_CONNECTION_CONFIRMATION_TTL_MS;
  const encodedPayload = Buffer.from(
    JSON.stringify({
      restaurantId: input.restaurantId,
      payloadHash: buildPaymentConnectionPayloadHash(input.payload),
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
    confirmationHash: buildPaymentConnectionPayloadHash(input.payload),
    confirmationExpiresAt: new Date(expiresAt),
  };
};

const verifyPaymentConnectionConfirmationToken = (input: {
  restaurantId: string;
  payload: RestaurantPaymentConnectionOnboardingPayload;
  mode: OnboardingUpdateMode;
  currentRouteAccountId?: string;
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
    payloadHash: string;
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
    decodedPayload.payloadHash !==
    buildPaymentConnectionPayloadHash(input.payload)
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

const planPaymentConnectionUpdate = (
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
  const currentBusinessType =
    (restaurant.paymentConnection?.metadata?.businessType as string | undefined) ??
    (storedPayload?.businessType as string | undefined);
  const currentStakeholderEmail =
    (restaurant.paymentConnection?.metadata?.stakeholderEmail as string | undefined) ??
    (storedPayload?.stakeholder &&
    typeof storedPayload.stakeholder === "object" &&
    !Array.isArray(storedPayload.stakeholder)
      ? ((storedPayload.stakeholder as Record<string, unknown>).email as string | undefined)
      : undefined);

  if (
    restaurant.paymentConnection?.routeAccountId &&
    currentBusinessType &&
    currentBusinessType !== payload.businessType
  ) {
    immutableFields.push("businessType");
  }

  if (
    restaurant.paymentConnection?.routeAccountId &&
    currentStakeholderEmail &&
    currentStakeholderEmail !== payload.stakeholder.email
  ) {
    immutableFields.push("stakeholder.email");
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
    }),
    normalizedPayload,
  };
};

const syncRestaurantPaymentConnectionState = (
  restaurant: any,
  productConfig?: RazorpayRouteProductConfig | null,
) => {
  const activationStatus = productConfig?.activation_status ?? "pending";
  const requirements = normalizeRouteRequirements(productConfig?.requirements);
  const isActive = activationStatus.toLowerCase() === "activated";

  restaurant.paymentConnection = {
    ...restaurant.paymentConnection,
    provider: "RAZORPAY_ROUTE",
    activationStatus,
    status: isActive ? "ACTIVE" : "PENDING",
    chargesEnabled: isActive,
    payoutsEnabled: isActive,
    requirements,
    lastSyncedAt: new Date(),
  };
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

  const updateData = normalizeRestaurantPayload(payload);
  if (!Object.keys(updateData).length) {
    throw new AppError("No restaurant changes were provided.", 400);
  }

  await assertRestaurantUniqueness(updateData, restaurantId);

  const restaurant = await RestaurantModel.findByIdAndUpdate(
    restaurantObjectId,
    updateData,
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

  restaurant.paymentConnection = {
    ...restaurant.paymentConnection,
    provider: "RAZORPAY_ROUTE",
    onboardingLink: buildPaymentConnectionOnboardingLink(),
    status: nextStatus,
    ...patch,
  };

  await restaurant.save();
};

const createLinkedAccountForRestaurant = async (
  restaurant: any,
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => {
  const legalInfo = buildLinkedAccountLegalInfo(payload);
  const account = await razorpayRouteRequest<{ id: string }>("POST", "/v2/accounts", {
    type: "route",
    email: restaurant.supportEmail,
    phone: restaurant.supportPhone,
    legal_business_name: restaurant.legalName || restaurant.name,
    customer_facing_business_name:
      payload.customerFacingBusinessName || restaurant.name,
    business_type: payload.businessType,
    contact_name: payload.stakeholder.name,
    profile: {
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
    },
    ...(legalInfo ? { legal_info: legalInfo } : {}),
  });

  return account.id;
};

const updateLinkedAccountForRestaurant = async (
  accountId: string,
  restaurant: any,
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => {
  const legalInfo = buildLinkedAccountLegalInfo(payload);

  return razorpayRouteRequest("PATCH", `/v2/accounts/${accountId}`, {
    email: restaurant.supportEmail,
    phone: restaurant.supportPhone,
    legal_business_name: restaurant.legalName || restaurant.name,
    customer_facing_business_name:
      payload.customerFacingBusinessName || restaurant.name,
    contact_name: payload.stakeholder.name,
    profile: {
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
    },
    ...(legalInfo ? { legal_info: legalInfo } : {}),
  });
};

const createStakeholderForRestaurant = async (
  accountId: string,
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => {
  const stakeholder = await razorpayRouteRequest<{ id: string }>(
    "POST",
    `/v2/accounts/${accountId}/stakeholders`,
    {
      name: payload.stakeholder.name,
      email: payload.stakeholder.email,
      kyc: {
        pan: payload.stakeholder.pan,
      },
      relationship: {
        director: true,
        executive: true,
      },
      phone: {
        primary: payload.stakeholder.phone,
      },
      percentage_ownership: payload.stakeholder.percentageOwnership,
      addresses: {
        residential: {
          street: payload.stakeholder.address.street1,
          ...(payload.stakeholder.address.street2
            ? { street2: payload.stakeholder.address.street2 }
            : {}),
          city: payload.stakeholder.address.city,
          state: payload.stakeholder.address.state,
          postal_code: payload.stakeholder.address.postalCode,
          country: normalizeCountry(payload.stakeholder.address.country),
        },
      },
    },
  );

  return stakeholder.id;
};

const updateStakeholderForRestaurant = async (
  accountId: string,
  stakeholderId: string,
  payload: RestaurantPaymentConnectionOnboardingPayload,
) =>
  razorpayRouteRequest(
    "PATCH",
    `/v2/accounts/${accountId}/stakeholders/${stakeholderId}`,
    {
      name: payload.stakeholder.name,
      kyc: {
        pan: payload.stakeholder.pan,
      },
      relationship: {
        director: true,
        executive: true,
      },
      phone: {
        primary: payload.stakeholder.phone,
      },
      percentage_ownership: payload.stakeholder.percentageOwnership,
      addresses: {
        residential: {
          street: payload.stakeholder.address.street1,
          ...(payload.stakeholder.address.street2
            ? { street2: payload.stakeholder.address.street2 }
            : {}),
          city: payload.stakeholder.address.city,
          state: payload.stakeholder.address.state,
          postal_code: payload.stakeholder.address.postalCode,
          country: normalizeCountry(payload.stakeholder.address.country),
        },
      },
    },
  );

const requestRouteProductConfig = async (accountId: string) =>
  razorpayRouteRequest<RazorpayRouteProductConfig>(
    "POST",
    `/v2/accounts/${accountId}/products`,
    {
      product_name: "route",
      tnc_accepted: true,
    },
  );

const updateRouteProductConfig = async (
  accountId: string,
  productConfigId: string,
  payload: RestaurantPaymentConnectionOnboardingPayload,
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
  );

const fetchRouteProductConfig = async (
  accountId: string,
  productConfigId: string,
) =>
  razorpayRouteRequest<RazorpayRouteProductConfig>(
    "GET",
    `/v2/accounts/${accountId}/products/${productConfigId}`,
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
  input.restaurant.paymentConnection = {
    ...input.restaurant.paymentConnection,
    provider: "RAZORPAY_ROUTE",
    routeAccountId: input.routeAccountId,
    stakeholderId: input.stakeholderId,
    productConfigId: input.productConfigId,
    onboardingLink: buildPaymentConnectionOnboardingLink(),
    lastSubmittedAt: new Date(),
    metadata: {
      ...(input.restaurant.paymentConnection?.metadata ?? {}),
      businessType: input.payload.businessType,
      businessCategory: input.payload.businessCategory,
      businessSubcategory: input.payload.businessSubcategory,
      stakeholderEmail: input.payload.stakeholder.email,
      linkedAccountMode: "route",
      lastSubmittedPayload: normalizeOnboardingPayloadForStorage(input.payload),
      lastUpdateMode: input.mode,
      ...(input.metadataPatch ?? {}),
    },
  };

  syncRestaurantPaymentConnectionState(input.restaurant, input.productConfig);
  await input.restaurant.save();

  return mapPaymentConnection(input.restaurant);
};

const upsertRestaurantPaymentConnectionDraft = async (input: {
  restaurant: any;
  payload: RestaurantPaymentConnectionOnboardingPayload;
}) => {
  let routeAccountId = input.restaurant.paymentConnection?.routeAccountId;
  if (!routeAccountId) {
    routeAccountId = await createLinkedAccountForRestaurant(input.restaurant, input.payload);
  } else {
    await updateLinkedAccountForRestaurant(routeAccountId, input.restaurant, input.payload);
  }

  let stakeholderId = input.restaurant.paymentConnection?.stakeholderId;
  if (!stakeholderId) {
    stakeholderId = await createStakeholderForRestaurant(routeAccountId, input.payload);
  } else {
    await updateStakeholderForRestaurant(routeAccountId, stakeholderId, input.payload);
  }

  let productConfigId = input.restaurant.paymentConnection?.productConfigId;
  const requestedProductConfig = productConfigId
    ? await fetchRouteProductConfig(routeAccountId, productConfigId)
    : await requestRouteProductConfig(routeAccountId);

  productConfigId = requestedProductConfig.id ?? productConfigId;

  if (!productConfigId) {
    throw new AppError("Razorpay did not return a Route product configuration id.", 502);
  }

  const updatedProductConfig = await updateRouteProductConfig(
    routeAccountId,
    productConfigId,
    input.payload,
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
}) => {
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
  );
  const stakeholderId = await createStakeholderForRestaurant(routeAccountId, input.payload);
  const requestedProductConfig = await requestRouteProductConfig(routeAccountId);
  const productConfigId = requestedProductConfig.id;

  if (!productConfigId) {
    throw new AppError("Razorpay did not return a Route product configuration id.", 502);
  }

  const updatedProductConfig = await updateRouteProductConfig(
    routeAccountId,
    productConfigId,
    input.payload,
  );
  const previousConnections = Array.isArray(
    input.restaurant.paymentConnection?.metadata?.previousConnections,
  )
    ? [...(input.restaurant.paymentConnection?.metadata?.previousConnections as unknown[])]
    : [];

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

export const getRestaurantPaymentConnectionService = async (
  req: Request,
  restaurantId: string,
) => {
  const restaurantObjectId = toRestaurantObjectId(restaurantId);
  assertRestaurantAccess(req, restaurantId);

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
      );

      const restaurantDoc = await RestaurantModel.findById(restaurantObjectId);
      if (restaurantDoc) {
        syncRestaurantPaymentConnectionState(restaurantDoc, productConfig);
        await restaurantDoc.save();
        return mapPaymentConnection(restaurantDoc);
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

  const restaurant = await RestaurantModel.findById(restaurantObjectId);
  if (!restaurant) {
    throw new AppError("Restaurant not found.", 404);
  }

  assertRestaurantPaymentConnectionPrerequisites(restaurant);

  const plan = planPaymentConnectionUpdate(restaurant, payload);

  return {
    mode: plan.mode,
    changedFields: plan.changedFields,
    immutableFields: plan.immutableFields,
    warnings: plan.warnings,
    providerLockWarnings: plan.providerLockWarnings,
    requiresConfirmation: true,
    confirmationToken: plan.confirmation.confirmationToken,
    confirmationHash: plan.confirmation.confirmationHash,
    confirmationExpiresAt: plan.confirmation.confirmationExpiresAt,
  };
};

export const startRestaurantPaymentConnectionService = async (
  req: Request,
  restaurantId: string,
  payload: StartRestaurantPaymentConnectionPayload,
) => {
  const restaurantObjectId = toRestaurantObjectId(restaurantId);
  assertRestaurantAccess(req, restaurantId);

  const lock = await acquirePaymentConnectionLock(restaurantObjectId.toString(), "ONBOARD");
  if (!lock.restaurant) {
    throw new AppError("A payment onboarding update is already in progress.", 409);
  }

  try {
    const restaurant = lock.restaurant;
    const onboardingPayload = extractOnboardingPayload(payload);
    assertRestaurantPaymentConnectionPrerequisites(restaurant);

    const plan = planPaymentConnectionUpdate(
      restaurant,
      onboardingPayload,
      payload.forceReinitiate === true,
    );

    if (payload.confirmationToken) {
      verifyPaymentConnectionConfirmationToken({
        restaurantId,
        payload: onboardingPayload,
        mode: plan.mode,
        currentRouteAccountId: restaurant.paymentConnection?.routeAccountId,
        confirmationToken: payload.confirmationToken,
      });
    } else if (
      restaurant.paymentConnection?.routeAccountId &&
      plan.mode === OnboardingUpdateMode.REINITIATE
    ) {
      throw new AppError(
        "These changes require confirmation before re-initiating onboarding.",
        409,
        {
          mode: plan.mode,
          changedFields: plan.changedFields,
          immutableFields: plan.immutableFields,
          warnings: plan.warnings,
          providerLockWarnings: plan.providerLockWarnings,
          requiresConfirmation: true,
          confirmationToken: plan.confirmation.confirmationToken,
          confirmationHash: plan.confirmation.confirmationHash,
          confirmationExpiresAt: plan.confirmation.confirmationExpiresAt,
        },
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
        });
      }

      return await upsertRestaurantPaymentConnectionDraft({
        restaurant,
        payload: onboardingPayload,
      });
    } catch (error) {
      if (
        plan.mode === OnboardingUpdateMode.PATCH &&
        restaurant.paymentConnection?.routeAccountId &&
        isPotentialProviderEditLockError(error)
      ) {
        throw new AppError(
          "Razorpay rejected the in-place onboarding update. Preview again and confirm re-initiation to continue.",
          409,
          {
            mode: OnboardingUpdateMode.REINITIATE,
            changedFields: plan.changedFields,
            immutableFields: plan.immutableFields,
            warnings: [
              ...plan.warnings,
              ...plan.providerLockWarnings,
            ],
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
  );

  syncRestaurantPaymentConnectionState(restaurant, productConfig);

  await restaurant.save();

  return mapPaymentConnection(restaurant);
};
