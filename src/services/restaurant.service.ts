import { Types } from "mongoose";
import { RestaurantModel } from "../model/restaurant.model";
import { AppError } from "../utils/AppError";
import { IRestaurant } from "../types/restaurantTypes";
import { UserModel } from "../model/user.model";
import { Request } from "express";

/* =====================
   CREATE RESTAURANT
===================== */
export const createRestaurantService = async (req: Request, payload: IRestaurant) => {
  const {
    name,
    legalName,
    gstNumber,
    supportEmail,
    supportPhone,
    isActive,
    isVerified,
  } = payload;

  // Validation
  if (!name || !supportEmail || !supportPhone) {
    throw new AppError(
      "name, supportEmail and supportPhone are required",
      400
    );
  }

  // Normalize input
  const restaurantPayload: Partial<IRestaurant> = {
    name: name.trim(),
    supportEmail: supportEmail.toLowerCase().trim(),
    supportPhone: supportPhone.trim(),
    isActive: isActive ?? true,
    isVerified: isVerified ?? false,
  };

  // Optional fields (only include if present)
  if (legalName?.trim()) {
    restaurantPayload.legalName = legalName.trim();
  }

  if (gstNumber?.trim()) {
    restaurantPayload.gstNumber = gstNumber.trim();
  }
  if (!req.user) {
    throw new AppError("Unauthorized", 401);
  }
  const currentUserId = req.user?._id;
  if (!currentUserId) {
    throw new AppError("Unauthorized", 401);
  }
  if (req.user?.restroId) {
    throw new AppError("You have allready created your restaurant.", 403);
  }

  // Create restaurant
  const restaurant = await RestaurantModel.create(restaurantPayload);
  const id = restaurant._id.toString();

  // Update user with restaurant id
  await UserModel.findByIdAndUpdate(
    currentUserId,
    { restroId: id },
    {
      new: true,
      runValidators: true,
    }
  );

  return restaurant;
};

/* =====================
   GET RESTAURANT BY ID
===================== */
export const getRestaurantByIdService = async (restaurantId: string) => {
  if (!Types.ObjectId.isValid(restaurantId)) {
    throw new AppError("Invalid restaurantId", 400);
  }

  const restaurant = await RestaurantModel.findById(restaurantId).lean();
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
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
  restaurantId: string,
  updateData: any
) => {
  if (!Types.ObjectId.isValid(restaurantId)) {
    throw new AppError("Invalid restaurantId", 400);
  }

  const restaurant = await RestaurantModel.findByIdAndUpdate(
    restaurantId,
    updateData,
    { new: true }
  );

  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  return restaurant;
};




/* =====================
   TOGGLE RESTAURANT STATUS
===================== */
export const toggleRestaurantStatusService = async (
  restaurantId: string,
  isActive: boolean
) => {
  if (!Types.ObjectId.isValid(restaurantId)) {
    throw new AppError("Invalid restaurantId", 400);
  }

  const restaurant = await RestaurantModel.findByIdAndUpdate(
    restaurantId,
    { isActive },
    { new: true }
  );

  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  return restaurant;
};
