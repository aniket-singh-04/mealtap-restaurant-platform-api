import mongoose from "mongoose";
import type { Request } from "express";
import { Types } from "mongoose";
import { OrderModel } from "../../model/order.model";
import { PaymentAttemptModel } from "../../model/paymentAttempt.model";
import { RefundModel } from "../../model/refund.model";
import { RestaurantModel } from "../../model/restaurant.model";
import { RestaurantSubscriptionModel } from "../../model/restaurantSubscription.model";
import {
  AdminActionStatus,
  AdminActionType,
  type PaginatedAdminResponse,
} from "../../types/admin.types";
import { RefundStatus } from "../../types/orderTypes";
import { PaymentStatus as PaymentAttemptStatus } from "../../types/paymentTypes";
import { AppError } from "../../utils/AppError";
import { computeSubscriptionAccessStatus } from "../subscription.service";
import { recordAdminActionService } from "./audit.service";
import { buildPaginatedResponse, buildRegex, parsePagination } from "./common";

const serializeRestaurant = (restaurant: any) => ({
  id: restaurant._id.toString(),
  name: restaurant.name,
  legalName: restaurant.legalName ?? "",
  supportEmail: restaurant.supportEmail,
  supportPhone: restaurant.supportPhone,
  isActive: restaurant.isActive ?? true,
  isVerified: restaurant.isVerified ?? false,
  ownerUserIds: (restaurant.ownerUserIds ?? []).map((id: Types.ObjectId) => id.toString()),
  paymentConnection: restaurant.paymentConnection ?? {},
  platformReview: {
    status: restaurant.platformReview?.status ?? "APPROVED",
    reason: restaurant.platformReview?.reason ?? "",
    reviewedByAdminId: restaurant.platformReview?.reviewedByAdminId?.toString() ?? null,
    reviewedAt: restaurant.platformReview?.reviewedAt ?? null,
  },
  platformSuspension: {
    status: restaurant.platformSuspension?.status ?? "ACTIVE",
    reason: restaurant.platformSuspension?.reason ?? "",
    updatedByAdminId: restaurant.platformSuspension?.updatedByAdminId?.toString() ?? null,
    updatedAt: restaurant.platformSuspension?.updatedAt ?? null,
  },
  createdAt: restaurant.createdAt,
  updatedAt: restaurant.updatedAt,
});

const assertValidRestaurantId = (restaurantId: string) => {
  if (!Types.ObjectId.isValid(restaurantId)) {
    throw new AppError("Invalid restaurantId", 400);
  }

  return new Types.ObjectId(restaurantId);
};

const buildRestaurantFilter = (query: {
  search?: string;
  reviewStatus?: string;
  suspensionStatus?: string;
}) => {
  const filter: Record<string, unknown> = {};

  if (query.reviewStatus?.trim()) {
    filter["platformReview.status"] = query.reviewStatus.trim();
  }

  if (query.suspensionStatus?.trim()) {
    filter["platformSuspension.status"] = query.suspensionStatus.trim();
  }

  const searchRegex = buildRegex(query.search);
  if (searchRegex) {
    filter.$or = [
      { name: searchRegex },
      { legalName: searchRegex },
      { supportEmail: searchRegex },
      { supportPhone: searchRegex },
    ];
  }

  return filter;
};

export const listAdminRestaurantsService = async (query: {
  page?: string;
  limit?: string;
  search?: string;
  reviewStatus?: string;
  suspensionStatus?: string;
}): Promise<PaginatedAdminResponse<ReturnType<typeof serializeRestaurant>>> => {
  const { page, limit, skip } = parsePagination(query);
  const filter = buildRestaurantFilter(query);

  const [restaurants, total] = await Promise.all([
    RestaurantModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    RestaurantModel.countDocuments(filter),
  ]);

  return buildPaginatedResponse(restaurants.map(serializeRestaurant), page, limit, total);
};

export const getAdminRestaurantByIdService = async (restaurantId: string) => {
  const restaurant = await RestaurantModel.findById(assertValidRestaurantId(restaurantId)).lean();

  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  return serializeRestaurant(restaurant);
};

export const reviewAdminRestaurantService = async (
  req: Request,
  restaurantId: string,
  input: {
    action: "APPROVE" | "REJECT";
    reason?: string;
  },
) => {
  const restaurantObjectId = assertValidRestaurantId(restaurantId);
  const session = await mongoose.startSession();
  let updatedRestaurant: any = null;

  try {
    await session.withTransaction(async () => {
      const restaurant = await RestaurantModel.findById(restaurantObjectId).session(session);
      if (!restaurant) {
        throw new AppError("Restaurant not found", 404);
      }

      restaurant.platformReview = {
        status: input.action === "APPROVE" ? "APPROVED" : "REJECTED",
        reason: input.reason?.trim() ?? "",
        reviewedByAdminId: req.admin?._id ?? null,
        reviewedAt: new Date(),
      };
      restaurant.isVerified = input.action === "APPROVE";

      await restaurant.save({ session });

      await recordAdminActionService(
        req,
        {
          adminId: req.admin?._id?.toString(),
          actionType:
            input.action === "APPROVE"
              ? AdminActionType.RESTAURANT_APPROVE
              : AdminActionType.RESTAURANT_REJECT,
          targetType: "RESTAURANT",
          targetId: restaurant._id.toString(),
          status: AdminActionStatus.SUCCESS,
          metadata: {
            reason: input.reason?.trim() ?? "",
          },
        },
        session,
      );

      updatedRestaurant = restaurant;
    });
  } finally {
    await session.endSession();
  }
  return serializeRestaurant(updatedRestaurant);
};

export const updateAdminRestaurantSuspensionService = async (
  req: Request,
  restaurantId: string,
  input: {
    action: "SUSPEND" | "UNSUSPEND";
    reason?: string;
  },
) => {
  const restaurantObjectId = assertValidRestaurantId(restaurantId);
  const session = await mongoose.startSession();
  let updatedRestaurant: any = null;

  try {
    await session.withTransaction(async () => {
      const restaurant = await RestaurantModel.findById(restaurantObjectId).session(session);
      if (!restaurant) {
        throw new AppError("Restaurant not found", 404);
      }

      restaurant.platformSuspension = {
        status: input.action === "SUSPEND" ? "SUSPENDED" : "ACTIVE",
        reason: input.reason?.trim() ?? "",
        updatedByAdminId: req.admin?._id ?? null,
        updatedAt: new Date(),
      };
      restaurant.isActive = input.action !== "SUSPEND";

      await restaurant.save({ session });

      await recordAdminActionService(
        req,
        {
          adminId: req.admin?._id?.toString(),
          actionType:
            input.action === "SUSPEND"
              ? AdminActionType.RESTAURANT_SUSPEND
              : AdminActionType.RESTAURANT_UNSUSPEND,
          targetType: "RESTAURANT",
          targetId: restaurant._id.toString(),
          status: AdminActionStatus.SUCCESS,
          metadata: {
            reason: input.reason?.trim() ?? "",
          },
        },
        session,
      );

      updatedRestaurant = restaurant;
    });
  } finally {
    await session.endSession();
  }
  return serializeRestaurant(updatedRestaurant);
};

export const getAdminRestaurantMetricsService = async (restaurantId: string) => {
  const restaurantObjectId = assertValidRestaurantId(restaurantId);

  const [restaurant, orderSummary, capturedRevenueSummary, refundedRevenueSummary, latestSubscription] =
    await Promise.all([
      RestaurantModel.findById(restaurantObjectId).lean(),
      OrderModel.aggregate([
        {
          $match: {
            restaurantId: restaurantObjectId,
          },
        },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
          },
        },
      ]),
      PaymentAttemptModel.aggregate([
        {
          $match: {
            status: { $in: [PaymentAttemptStatus.CAPTURED, PaymentAttemptStatus.REFUNDED] },
          },
        },
        {
          $lookup: {
            from: "orders",
            localField: "orderId",
            foreignField: "_id",
            as: "order",
          },
        },
        { $unwind: "$order" },
        {
          $match: {
            "order.restaurantId": restaurantObjectId,
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: "$amount" },
          },
        },
      ]),
      RefundModel.aggregate([
        {
          $match: {
            status: RefundStatus.REFUNDED,
          },
        },
        {
          $lookup: {
            from: "orders",
            localField: "orderId",
            foreignField: "_id",
            as: "order",
          },
        },
        { $unwind: "$order" },
        {
          $match: {
            "order.restaurantId": restaurantObjectId,
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: "$amount" },
          },
        },
      ]),
      RestaurantSubscriptionModel.findOne({ restaurantId: restaurantObjectId })
        .sort({ createdAt: -1 })
        .lean(),
    ]);

  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  return {
    restaurant: serializeRestaurant(restaurant),
    totalOrders: orderSummary[0]?.totalOrders ?? 0,
    totalRevenueMinor: Math.max(
      Math.round(capturedRevenueSummary[0]?.total ?? 0) -
        Math.round(refundedRevenueSummary[0]?.total ?? 0),
      0,
    ),
    currentSubscription: latestSubscription
      ? {
          id: latestSubscription._id.toString(),
          status: latestSubscription.status,
          accessStatus: computeSubscriptionAccessStatus(latestSubscription),
          planCode: latestSubscription.planSnapshot?.code ?? "",
          expiryDate: latestSubscription.expiryDate ?? null,
        }
      : null,
  };
};
