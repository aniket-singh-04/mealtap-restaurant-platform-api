import { Types } from "mongoose";
import {
  findCompletedOrderForMenuRating,
  findMenuByIdForRating,
  findMenuRatingByUser,
  upsertMenuRatingAndSummary,
} from "../repositories/menu-rating.repository";
import { AppError } from "../utils/AppError";
import { UserRole } from "../types/userType";

const toObjectId = (value: string, fieldName: string) => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400);
  }

  return new Types.ObjectId(value);
};

const assertRatingActor = (actor: Express.AuthUser | undefined) => {
  if (!actor?._id) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role !== UserRole.CUSTOMER) {
    throw new AppError("Only customers can rate menu items", 403);
  }

  return actor;
};

const serializeRating = (rating: any) =>
  rating
    ? {
        id: rating._id?.toString(),
        menuId: rating.menuId?.toString(),
        restaurantId: rating.restaurantId?.toString(),
        branchId: rating.branchId?.toString(),
        userId: rating.userId?.toString(),
        rating: rating.rating,
        review: rating.review ?? "",
        createdAt: rating.createdAt,
        updatedAt: rating.updatedAt,
      }
    : null;

export const getMyMenuRatingService = async (
  actor: Express.AuthUser | undefined,
  menuId: string,
) => {
  const customer = assertRatingActor(actor);
  const menu = await findMenuByIdForRating(menuId);
  if (!menu || menu.isDeleted) {
    throw new AppError("Menu item not found", 404);
  }

  const rating = await findMenuRatingByUser(menuId, customer._id);
  return {
    eligible: Boolean(
      await findCompletedOrderForMenuRating(customer._id, toObjectId(menuId, "menuId")),
    ),
    myRating: serializeRating(rating),
    summary: {
      avgRating: menu.avgRating ?? menu.rating?.average ?? 0,
      totalRatings: menu.totalRatings ?? menu.rating?.count ?? 0,
    },
  };
};

export const upsertMenuRatingService = async (
  actor: Express.AuthUser | undefined,
  menuId: string,
  input: {
    rating: number;
    review?: string;
  },
) => {
  const customer = assertRatingActor(actor);
  const menu = await findMenuByIdForRating(menuId);
  if (!menu || menu.isDeleted) {
    throw new AppError("Menu item not found", 404);
  }

  const completedOrder = await findCompletedOrderForMenuRating(customer._id, menu._id);
  if (!completedOrder) {
    throw new AppError("Only customers with a completed order for this item can rate it", 403);
  }

  const result = await upsertMenuRatingAndSummary({
    menuId,
    userId: customer._id,
    restaurantId: completedOrder.restaurantId,
    branchId: completedOrder.branchId,
    rating: input.rating,
    review: input.review?.trim() || undefined,
  });

  return {
    myRating: serializeRating(result.rating),
    summary: {
      avgRating: result.menu?.avgRating ?? result.menu?.rating?.average ?? 0,
      totalRatings: result.menu?.totalRatings ?? result.menu?.rating?.count ?? 0,
    },
  };
};
