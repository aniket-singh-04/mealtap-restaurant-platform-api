import type { Request } from "express";
import { Types } from "mongoose";
import { ENV } from "../config/env";
import type {
  SupportedPaymentConnectionBusinessCategory,
  SupportedPaymentConnectionBusinessSubcategory,
  SupportedPaymentConnectionBusinessType,
} from "../constants/payment-connection";
import { RestaurantModel } from "../model/restaurant.model";
import { UserModel } from "../model/user.model";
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

export const startRestaurantPaymentConnectionService = async (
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

  let routeAccountId = restaurant.paymentConnection?.routeAccountId;
  if (!routeAccountId) {
    routeAccountId = await createLinkedAccountForRestaurant(restaurant, payload);
    await persistPaymentConnectionDraft(restaurant, { routeAccountId });
  } else {
    await updateLinkedAccountForRestaurant(routeAccountId, restaurant, payload);
  }

  let stakeholderId = restaurant.paymentConnection?.stakeholderId;
  if (!stakeholderId) {
    stakeholderId = await createStakeholderForRestaurant(routeAccountId, payload);
    await persistPaymentConnectionDraft(restaurant, {
      routeAccountId,
      stakeholderId,
    });
  } else {
    await updateStakeholderForRestaurant(routeAccountId, stakeholderId, payload);
  }

  let productConfigId = restaurant.paymentConnection?.productConfigId;
  const requestedProductConfig = productConfigId
    ? await fetchRouteProductConfig(routeAccountId, productConfigId)
    : await requestRouteProductConfig(routeAccountId);

  productConfigId = requestedProductConfig.id ?? productConfigId;

  if (!productConfigId) {
    throw new AppError("Razorpay did not return a Route product configuration id.", 502);
  }

  if (!restaurant.paymentConnection?.productConfigId) {
    await persistPaymentConnectionDraft(restaurant, {
      routeAccountId,
      stakeholderId,
      productConfigId,
    });
  }

  const updatedProductConfig = await updateRouteProductConfig(
    routeAccountId,
    productConfigId,
    payload,
  );

  restaurant.paymentConnection = {
    ...restaurant.paymentConnection,
    provider: "RAZORPAY_ROUTE",
    routeAccountId,
    stakeholderId,
    productConfigId,
    onboardingLink: buildPaymentConnectionOnboardingLink(),
    lastSubmittedAt: new Date(),
    metadata: {
      ...(restaurant.paymentConnection?.metadata ?? {}),
      businessType: payload.businessType,
      businessCategory: payload.businessCategory,
      businessSubcategory: payload.businessSubcategory,
      linkedAccountMode: "route",
    },
  };
  syncRestaurantPaymentConnectionState(restaurant, updatedProductConfig);

  await restaurant.save();

  return mapPaymentConnection(restaurant);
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
