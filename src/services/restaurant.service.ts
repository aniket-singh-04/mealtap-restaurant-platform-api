import type { Request } from "express";
import { Types } from "mongoose";
import { RestaurantModel } from "../model/restaurant.model";
import { UserModel } from "../model/user.model";
import type { IRestaurant } from "../types/restaurantTypes";
import { UserRole } from "../types/userType";
import { AppError } from "../utils/AppError";
import { normalizeEmail } from "../utils/security";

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
