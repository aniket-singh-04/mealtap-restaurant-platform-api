import mongoose from "mongoose";
import type { Request } from "express";
import { Types } from "mongoose";
import { RestaurantSubscriptionModel } from "../../model/restaurantSubscription.model";
import {
  AdminActionStatus,
  AdminActionType,
  type PaginatedAdminResponse,
} from "../../types/admin.types";
import { AppError } from "../../utils/AppError";
import { computeSubscriptionAccessStatus } from "../subscription.service";
import { recordAdminActionService } from "./audit.service";
import { buildPaginatedResponse, buildRegex, parsePagination } from "./common";

const serializeAdminSubscription = (subscription: any) => ({
  id: subscription._id.toString(),
  restaurantId: subscription.restaurantId.toString(),
  ownerUserId: subscription.ownerUserId.toString(),
  planId: subscription.planId.toString(),
  kind: subscription.kind,
  status: subscription.status,
  paymentStatus: subscription.paymentStatus,
  accessStatus: computeSubscriptionAccessStatus(subscription),
  subscriptionId: subscription.subscriptionId ?? "",
  planSnapshot: subscription.planSnapshot,
  expiryDate: subscription.expiryDate ?? null,
  currentPeriodEnd: subscription.currentPeriodEnd ?? null,
  adminOverride: {
    mode: subscription.adminOverride?.mode ?? "NONE",
    effectiveUntil: subscription.adminOverride?.effectiveUntil ?? null,
    reason: subscription.adminOverride?.reason ?? "",
    updatedByAdminId: subscription.adminOverride?.updatedByAdminId?.toString() ?? null,
    updatedAt: subscription.adminOverride?.updatedAt ?? null,
  },
  createdAt: subscription.createdAt,
  updatedAt: subscription.updatedAt,
});

export const listAdminSubscriptionsService = async (query: {
  page?: string;
  limit?: string;
  search?: string;
  accessStatus?: string;
  planCode?: string;
}): Promise<PaginatedAdminResponse<ReturnType<typeof serializeAdminSubscription>>> => {
  const { page, limit, skip } = parsePagination(query);
  const filter: Record<string, unknown> = {};

  if (query.planCode?.trim()) {
    filter["planSnapshot.code"] = query.planCode.trim();
  }

  const search = query.search?.trim();
  const searchRegex = buildRegex(search);
  if (search) {
    const orFilter: Record<string, unknown>[] = [];
    if (searchRegex) {
      orFilter.push({ subscriptionId: searchRegex });
      orFilter.push({ "planSnapshot.name": searchRegex });
      orFilter.push({ "planSnapshot.code": searchRegex });
    }

    if (Types.ObjectId.isValid(search)) {
      const objectId = new Types.ObjectId(search);
      orFilter.push({ restaurantId: objectId });
      orFilter.push({ ownerUserId: objectId });
      orFilter.push({ _id: objectId });
    }

    if (orFilter.length) {
      filter.$or = orFilter;
    }
  }

  const subscriptions = await RestaurantSubscriptionModel.find(filter)
    .sort({ createdAt: -1 })
    .lean();

  const filteredSubscriptions = query.accessStatus?.trim()
    ? subscriptions.filter(
        (subscription) =>
          computeSubscriptionAccessStatus(subscription) === query.accessStatus?.trim(),
      )
    : subscriptions;

  const pagedSubscriptions = filteredSubscriptions.slice(skip, skip + limit);

  return buildPaginatedResponse(
    pagedSubscriptions.map(serializeAdminSubscription),
    page,
    limit,
    filteredSubscriptions.length,
  );
};

export const updateAdminSubscriptionOverrideService = async (
  req: Request,
  subscriptionId: string,
  input: {
    action: "ACTIVATE" | "DEACTIVATE" | "EXTEND";
    reason: string;
    effectiveUntil?: string;
  },
) => {
  if (!Types.ObjectId.isValid(subscriptionId)) {
    throw new AppError("Invalid subscriptionId", 400);
  }

  const session = await mongoose.startSession();
  let updatedSubscription: any = null;

  try {
    await session.withTransaction(async () => {
      const subscription = await RestaurantSubscriptionModel.findById(subscriptionId).session(session);
      if (!subscription) {
        throw new AppError("Subscription not found", 404);
      }

      const effectiveUntil =
        input.action === "EXTEND"
          ? new Date(input.effectiveUntil as string)
          : null;

      if (input.action === "EXTEND") {
        if (!effectiveUntil || Number.isNaN(effectiveUntil.getTime())) {
          throw new AppError("effectiveUntil must be a valid ISO date", 400);
        }

        if (effectiveUntil.getTime() <= Date.now()) {
          throw new AppError("effectiveUntil must be in the future", 400);
        }
      }

      subscription.adminOverride = {
        mode:
          input.action === "DEACTIVATE"
            ? "FORCED_BLOCKED"
            : input.action === "EXTEND"
              ? "FORCED_ACTIVE"
              : "FORCED_ACTIVE",
        effectiveUntil,
        reason: input.reason.trim(),
        updatedByAdminId: req.admin?._id ?? null,
        updatedAt: new Date(),
      };
      subscription.accessStatus = computeSubscriptionAccessStatus(subscription);

      await subscription.save({ session });

      await recordAdminActionService(
        req,
        {
          adminId: req.admin?._id?.toString(),
          actionType: AdminActionType.SUBSCRIPTION_OVERRIDE,
          targetType: "SUBSCRIPTION",
          targetId: subscription._id.toString(),
          status: AdminActionStatus.SUCCESS,
          metadata: {
            action: input.action,
            reason: input.reason.trim(),
            effectiveUntil: effectiveUntil?.toISOString() ?? null,
          },
        },
        session,
      );

      updatedSubscription = subscription.toObject();
    });
  } finally {
    await session.endSession();
  }
  return serializeAdminSubscription(updatedSubscription);
};
