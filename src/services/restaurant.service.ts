import type { Request } from "express";
import { Types } from "mongoose";
import { ENV } from "../config/env";
import { RestaurantModel } from "../model/restaurant.model";
import { UserModel } from "../model/user.model";
import type { IRestaurant } from "../types/restaurantTypes";
import { UserRole } from "../types/userType";
import { AppError } from "../utils/AppError";
import { normalizeEmail } from "../utils/security";

const getPlatformReviewStatus = (restaurant: Partial<IRestaurant> | null | undefined) =>
  restaurant?.platformReview?.status ?? "APPROVED";

const getPlatformSuspensionStatus = (restaurant: Partial<IRestaurant> | null | undefined) =>
  restaurant?.platformSuspension?.status ?? "ACTIVE";

type RestaurantPaymentConnectionOnboardingPayload = {
  businessType: string;
  businessCategory: string;
  businessSubcategory: string;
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
    pan: string;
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

  const message =
    payload?.error?.description ??
    payload?.description ??
    payload?.message ??
    "Razorpay Route request failed.";

  return new AppError(message, response.status >= 400 && response.status < 500 ? response.status : 502, payload);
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
  if (!restaurant.name?.trim()) {
    throw new AppError("Restaurant name is required before starting payment onboarding.", 400);
  }

  if (!restaurant.supportEmail?.trim()) {
    throw new AppError("Add the restaurant support email before starting payment onboarding.", 400);
  }

  if (!restaurant.supportPhone?.trim()) {
    throw new AppError("Add the restaurant support phone before starting payment onboarding.", 400);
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
  const account = await razorpayRouteRequest<{ id: string }>("POST", "/v2/accounts", {
    type: "route",
    email: restaurant.supportEmail,
    phone: restaurant.supportPhone,
    reference_id: `r_${Date.now().toString().slice(-10)}`,
    legal_business_name: restaurant.legalName || restaurant.name,
    customer_facing_business_name:
      payload.customerFacingBusinessName?.trim() || restaurant.name,
    business_type: payload.businessType.trim(),
    contact_name: payload.stakeholder.name.trim(),
    profile: {
      category: payload.businessCategory.trim(),
      subcategory: payload.businessSubcategory.trim(),
      addresses: {
        registered: {
          street1: payload.businessAddress.street1.trim(),
          ...(payload.businessAddress.street2?.trim()
            ? { street2: payload.businessAddress.street2.trim() }
            : {}),
          city: payload.businessAddress.city.trim(),
          state: payload.businessAddress.state.trim(),
          postal_code: payload.businessAddress.postalCode.trim(),
          country: normalizeCountry(payload.businessAddress.country),
        },
      },
    },
    legal_info: {
      pan: payload.legalInfo.pan.trim().toUpperCase(),
      ...(payload.legalInfo.gst?.trim()
        ? { gst: payload.legalInfo.gst.trim().toUpperCase() }
        : {}),
    },
  });

  return account.id;
};

const createStakeholderForRestaurant = async (
  accountId: string,
  payload: RestaurantPaymentConnectionOnboardingPayload,
) => {
  const stakeholder = await razorpayRouteRequest<{ id: string }>(
    "POST",
    `/v2/accounts/${accountId}/stakeholders`,
    {
      name: payload.stakeholder.name.trim(),
      email: payload.stakeholder.email.trim().toLowerCase(),
      kyc: {
        pan: payload.stakeholder.pan.trim().toUpperCase(),
      },
      relationship: {
        director: true,
        executive: true,
      },
      phone: {
        primary: payload.stakeholder.phone.trim(),
      },
      percentage_ownership: payload.stakeholder.percentageOwnership,
      addresses: {
        residential: {
          street: payload.stakeholder.address.street1.trim(),
          ...(payload.stakeholder.address.street2?.trim()
            ? { street2: payload.stakeholder.address.street2.trim() }
            : {}),
          city: payload.stakeholder.address.city.trim(),
          state: payload.stakeholder.address.state.trim(),
          postal_code: payload.stakeholder.address.postalCode.trim(),
          country: normalizeCountry(payload.stakeholder.address.country),
        },
      },
    },
  );

  return stakeholder.id;
};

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
        account_number: payload.bankAccount.accountNumber.trim(),
        ifsc_code: payload.bankAccount.ifscCode.trim().toUpperCase(),
        beneficiary_name: payload.bankAccount.beneficiaryName.trim(),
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
  }

  let stakeholderId = restaurant.paymentConnection?.stakeholderId;
  if (!stakeholderId) {
    stakeholderId = await createStakeholderForRestaurant(routeAccountId, payload);
    await persistPaymentConnectionDraft(restaurant, {
      routeAccountId,
      stakeholderId,
    });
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
      businessType: payload.businessType.trim(),
      businessCategory: payload.businessCategory.trim(),
      businessSubcategory: payload.businessSubcategory.trim(),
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
