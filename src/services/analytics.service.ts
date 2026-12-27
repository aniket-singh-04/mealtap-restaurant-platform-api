import { Types } from "mongoose";
import { BranchModel } from "../model/branch.model";
import { OrderModel } from "../model/order.model";
import { AppError } from "../utils/AppError";
import { AdminRole } from "../types/admin.types";
import { OrderStatus } from "../types/orderTypes";
import { UserRole } from "../types/userType";

const ANALYTICS_INCLUDED_ORDER_STATUSES = [
  OrderStatus.PLACED,
  OrderStatus.ACCEPTED,
  OrderStatus.PREPARING,
  OrderStatus.READY,
  OrderStatus.COMPLETED,
];

const toObjectId = (value: string, fieldName: string) => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400);
  }
  return new Types.ObjectId(value);
};

const assertAnalyticsScope = (
  actor: Express.AuthUser | undefined,
  target: { restaurantId?: string; branchId?: string },
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === UserRole.ADMIN) {
    return;
  }

  if (actor.role === UserRole.RESTRO_OWNER) {
    if (target.restaurantId && actor.restroId?.toString() === target.restaurantId) {
      return;
    }
    throw new AppError("Forbidden", 403);
  }

  if (actor.role === UserRole.BRANCH_OWNER) {
    if (
      target.branchId &&
      (actor.branchIds ?? []).some((id) => id.toString() === target.branchId)
    ) {
      return;
    }
    throw new AppError("Forbidden", 403);
  }

  throw new AppError("Forbidden", 403);
};

export const getRestaurantOverviewService = async (
  actor: Express.AuthUser | undefined,
  restaurantId: string,
) => {
  const restaurantObjectId = toObjectId(restaurantId, "restaurantId");
  assertAnalyticsScope(actor, { restaurantId: restaurantObjectId.toString() });

  const [summary] = await OrderModel.aggregate([
    {
      $match: {
        restaurantId: restaurantObjectId,
        OrderStatus: { $in: ANALYTICS_INCLUDED_ORDER_STATUSES },
      },
    },
    {
      $group: {
        _id: null,
        orders: { $sum: 1 },
        revenueMinor: { $sum: "$totalsSnapshot.grandTotal" },
        avgOrderValueMinor: { $avg: "$totalsSnapshot.grandTotal" },
      },
    },
  ]);

  return {
    orders: summary?.orders ?? 0,
    revenueMinor: Math.round(summary?.revenueMinor ?? 0),
    avgOrderValueMinor: Math.round(summary?.avgOrderValueMinor ?? 0),
  };
};

export const getBranchTrendsService = async (
  actor: Express.AuthUser | undefined,
  branchId: string,
) => {
  const branchObjectId = toObjectId(branchId, "branchId");
  const branch = await BranchModel.findById(branchObjectId).select("restaurantId").lean();
  if (!branch) {
    throw new AppError("Branch not found", 404);
  }

  assertAnalyticsScope(actor, {
    branchId: branchObjectId.toString(),
    restaurantId: branch.restaurantId.toString(),
  });

  return OrderModel.aggregate([
    {
      $match: {
        branchId: branchObjectId,
        OrderStatus: { $in: ANALYTICS_INCLUDED_ORDER_STATUSES },
      },
    },
    {
      $group: {
        _id: {
          year: { $year: "$createdAt" },
          month: { $month: "$createdAt" },
          day: { $dayOfMonth: "$createdAt" },
        },
        revenueMinor: { $sum: "$totalsSnapshot.grandTotal" },
        orders: { $sum: 1 },
      },
    },
    { $sort: { "_id.year": 1, "_id.month": 1, "_id.day": 1 } },
  ]);
};

export const getPlatformOverviewService = async (
  actor: Express.AuthUser | Express.Request["admin"] | undefined,
) => {
  const role = actor?.role;
  if (!actor || (role !== UserRole.ADMIN && role !== AdminRole.SUPER_ADMIN)) {
    throw new AppError("Forbidden", 403);
  }

  const [summary] = await OrderModel.aggregate([
    {
      $match: {
        OrderStatus: { $in: ANALYTICS_INCLUDED_ORDER_STATUSES },
      },
    },
    {
      $group: {
        _id: null,
        orders: { $sum: 1 },
        revenueMinor: { $sum: "$totalsSnapshot.grandTotal" },
        restaurants: { $addToSet: "$restaurantId" },
      },
    },
  ]);

  return {
    orders: summary?.orders ?? 0,
    revenueMinor: Math.round(summary?.revenueMinor ?? 0),
    restaurants: (summary?.restaurants ?? []).length,
  };
};
