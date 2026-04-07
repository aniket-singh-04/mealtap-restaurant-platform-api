import mongoose from "mongoose";
import { Types } from "mongoose";
import { MenuModel } from "../model/menu.model";
import { MenuRatingModel } from "../model/menuRating.model";
import { OrderModel } from "../model/order.model";
import { OrderStatus } from "../types/orderTypes";

export const findMenuByIdForRating = async (menuId: string) =>
  MenuModel.findById(menuId);

export const findMenuRatingByUser = async (menuId: string, userId: Types.ObjectId | string) =>
  MenuRatingModel.findOne({
    menuId,
    userId,
  });

export const findCompletedOrderForMenuRating = async (
  userId: Types.ObjectId | string,
  menuId: Types.ObjectId | string,
) =>
  OrderModel.findOne({
    userId,
    OrderStatus: OrderStatus.COMPLETED,
    "itemsSnapshot.itemId": new Types.ObjectId(menuId.toString()),
  })
    .select("_id restaurantId branchId")
    .lean();

export const upsertMenuRatingAndSummary = async (input: {
  menuId: string;
  userId: Types.ObjectId;
  restaurantId: Types.ObjectId;
  branchId: Types.ObjectId;
  rating: number;
  review?: string;
}) => {
  const session = await mongoose.startSession();
  let nextRating: any = null;
  let menu: any = null;

  await session.withTransaction(async () => {
    const existingRating = await MenuRatingModel.findOne({
      menuId: input.menuId,
      userId: input.userId,
    }).session(session);

    menu = await MenuModel.findById(input.menuId).session(session);
    if (!menu) {
      throw new Error("Menu item not found");
    }

    const previousRating = existingRating?.rating ?? 0;
    const previousCount =
      typeof menu.totalRatings === "number" ? menu.totalRatings : menu.rating?.count ?? 0;
    const previousSum = typeof menu.ratingSum === "number" ? menu.ratingSum : 0;

    const totalRatings = existingRating ? previousCount : previousCount + 1;
    const ratingSum = existingRating
      ? previousSum - previousRating + input.rating
      : previousSum + input.rating;
    const avgRating = totalRatings > 0 ? Number((ratingSum / totalRatings).toFixed(2)) : 0;

    if (existingRating) {
      existingRating.rating = input.rating;
      existingRating.review = input.review;
      nextRating = await existingRating.save({ session });
    } else {
      const [createdRating] = await MenuRatingModel.create(
        [
          {
            restaurantId: input.restaurantId,
            branchId: input.branchId,
            menuId: input.menuId,
            userId: input.userId,
            rating: input.rating,
            review: input.review,
          },
        ],
        { session },
      );
      nextRating = createdRating;
    }

    menu.avgRating = avgRating;
    menu.totalRatings = totalRatings;
    menu.ratingSum = ratingSum;
    menu.rating = {
      average: avgRating,
      count: totalRatings,
    };
    await menu.save({ session });
  });

  session.endSession();
  return {
    rating: nextRating,
    menu,
  };
};
