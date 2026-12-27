import mongoose from "mongoose";
import type { Request } from "express";
import { Types } from "mongoose";
import Session from "../../model/session.model";
import { RestaurantModel } from "../../model/restaurant.model";
import { RestaurantSubscriptionModel } from "../../model/restaurantSubscription.model";
import { UserModel } from "../../model/user.model";
import {
  AdminActionStatus,
  AdminActionType,
  type PaginatedAdminResponse,
} from "../../types/admin.types";
import { UserRole, UserStatus } from "../../types/userType";
import { AppError } from "../../utils/AppError";
import { computeSubscriptionAccessStatus } from "../subscription.service";
import { recordAdminActionService } from "./audit.service";
import { buildPaginatedResponse, buildRegex, parsePagination } from "./common";

const serializeAdminUser = (user: any) => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  phone: user.phone ?? "",
  role: user.role,
  status: user.status,
  isActive: user.isActive ?? true,
  restroId: user.restroId?.toString() ?? null,
  branchIds: (user.branchIds ?? []).map((branchId: Types.ObjectId) => branchId.toString()),
  deletedAt: user.deletedAt ?? null,
  blockedAt: user.blockedAt ?? null,
  blockReason: user.blockReason ?? "",
  deletionReason: user.deletionReason ?? "",
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const assertValidUserId = (userId: string) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError("Invalid userId", 400);
  }

  return new Types.ObjectId(userId);
};

const assertOwnerDeletionAllowed = async (
  userId: Types.ObjectId,
  session?: mongoose.ClientSession,
) => {
  const restaurants = await RestaurantModel.find({
    ownerUserIds: userId,
  })
    .session(session ?? null)
    .lean();

  if (!restaurants.length) {
    return;
  }

  for (const restaurant of restaurants) {
    if (restaurant.isActive !== false) {
      throw new AppError(
        "This restaurant owner still owns an active restaurant and cannot be deleted.",
        409,
      );
    }

    const latestSubscription = await RestaurantSubscriptionModel.findOne({
      restaurantId: restaurant._id,
    })
      .sort({ createdAt: -1 })
      .session(session ?? null)
      .lean();

    if (
      latestSubscription &&
      ["ACTIVE", "GRACE"].includes(computeSubscriptionAccessStatus(latestSubscription))
    ) {
      throw new AppError(
        "This restaurant owner still has an active subscription state and cannot be deleted.",
        409,
      );
    }
  }
};

export const listAdminUsersService = async (query: {
  page?: string;
  limit?: string;
  search?: string;
  role?: string;
  status?: string;
  isDeleted?: string;
}): Promise<PaginatedAdminResponse<ReturnType<typeof serializeAdminUser>>> => {
  const { page, limit, skip } = parsePagination(query);
  const filter: Record<string, unknown> = {};

  if (query.role?.trim()) {
    filter.role = query.role.trim();
  }

  if (query.status?.trim()) {
    filter.status = query.status.trim();
  }

  if (query.isDeleted === "true") {
    filter.deletedAt = { $ne: null };
  } else if (query.isDeleted === "false") {
    filter.deletedAt = null;
  }

  const searchRegex = buildRegex(query.search);
  if (searchRegex) {
    filter.$or = [
      { name: searchRegex },
      { email: searchRegex },
      { phone: searchRegex },
    ];
  }

  const [users, total] = await Promise.all([
    UserModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    UserModel.countDocuments(filter),
  ]);

  return buildPaginatedResponse(users.map(serializeAdminUser), page, limit, total);
};

export const updateAdminUserStatusService = async (
  req: Request,
  userId: string,
  input: {
    action: "BLOCK" | "UNBLOCK";
    reason: string;
  },
) => {
  const userObjectId = assertValidUserId(userId);
  const session = await mongoose.startSession();
  let updatedUser: any = null;

  try {
    await session.withTransaction(async () => {
      const user = await UserModel.findById(userObjectId).session(session);
      if (!user) {
        throw new AppError("User not found", 404);
      }

      if (user.deletedAt) {
        throw new AppError("Deleted users cannot be updated", 400);
      }

      const nextBlockedState = input.action === "BLOCK";
      user.isActive = !nextBlockedState;
      user.status = nextBlockedState ? UserStatus.DISABLED : UserStatus.ACTIVE;
      user.blockedAt = nextBlockedState ? new Date() : null;
      user.blockedByAdminId = nextBlockedState ? req.admin?._id ?? null : null;
      user.blockReason = nextBlockedState ? input.reason.trim() : "";

      await user.save({ session });

      await Session.updateMany(
        {
          userId: user._id,
          revokedAt: null,
        },
        {
          $set: { revokedAt: new Date() },
        },
        { session },
      );

      await recordAdminActionService(
        req,
        {
          adminId: req.admin?._id?.toString(),
          actionType:
            input.action === "BLOCK"
              ? AdminActionType.USER_BLOCK
              : AdminActionType.USER_UNBLOCK,
          targetType: "USER",
          targetId: user._id.toString(),
          status: AdminActionStatus.SUCCESS,
          metadata: {
            reason: input.reason.trim(),
            role: user.role,
          },
        },
        session,
      );

      updatedUser = user;
    });
  } finally {
    await session.endSession();
  }
  return serializeAdminUser(updatedUser);
};

export const softDeleteAdminUserService = async (
  req: Request,
  userId: string,
  input: { reason: string },
) => {
  const userObjectId = assertValidUserId(userId);
  const session = await mongoose.startSession();
  let deletedUser: any = null;

  try {
    await session.withTransaction(async () => {
      const user = await UserModel.findById(userObjectId).session(session);
      if (!user) {
        throw new AppError("User not found", 404);
      }

      if (user.deletedAt) {
        throw new AppError("User is already deleted", 400);
      }

      if (user.role === UserRole.RESTRO_OWNER) {
        await assertOwnerDeletionAllowed(user._id, session);
      }

      user.deletedAt = new Date();
      user.deletedByAdminId = req.admin?._id ?? null;
      user.deletionReason = input.reason.trim();
      user.isActive = false;
      user.status = UserStatus.DISABLED;

      await user.save({ session });

      await Session.updateMany(
        {
          userId: user._id,
          revokedAt: null,
        },
        {
          $set: { revokedAt: new Date() },
        },
        { session },
      );

      await recordAdminActionService(
        req,
        {
          adminId: req.admin?._id?.toString(),
          actionType: AdminActionType.USER_SOFT_DELETE,
          targetType: "USER",
          targetId: user._id.toString(),
          status: AdminActionStatus.SUCCESS,
          metadata: {
            reason: input.reason.trim(),
            role: user.role,
          },
        },
        session,
      );

      deletedUser = user;
    });
  } finally {
    await session.endSession();
  }
  return serializeAdminUser(deletedUser);
};
