import bcrypt from "bcryptjs";
import type { Request } from "express";
import { Types } from "mongoose";
import { BranchModel } from "../model/branch.model";
import { UserModel } from "../model/user.model";
import type { IBranchOwner, IStaffId } from "../types/branchTypes";
import { UserRole } from "../types/userType";
import { AppError } from "../utils/AppError";

const MANAGED_ROLES = [UserRole.BRANCH_OWNER, UserRole.STAFF] as const;
type ManagedRole = (typeof MANAGED_ROLES)[number];

export interface ManagedUserResponse {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: ManagedRole;
  restroId: string | null;
  branchIds: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpdateManagedUserPayload {
  name?: string;
  email?: string;
  phone?: string;
  role?: ManagedRole;
  branchIds?: string[];
  password?: string;
  isActive?: boolean;
}

export interface CreateManagedUserPayload {
  name: string;
  email: string;
  phone: string;
  password: string;
  role: ManagedRole;
  branchIds?: string[];
  restroId?: string;
  isActive?: boolean;
}

const isManagedRole = (role: UserRole): role is ManagedRole =>
  role === UserRole.BRANCH_OWNER || role === UserRole.STAFF;

const normalizeEmail = (email: string) => email.trim().toLowerCase();

const getRestaurantObjectId = (restaurantId: string) => {
  if (!Types.ObjectId.isValid(restaurantId)) {
    throw new AppError("Invalid restaurantId", 400);
  }

  return new Types.ObjectId(restaurantId);
};

const assertRestaurantAccess = (req: Request, restaurantId: string) => {
  getRestaurantObjectId(restaurantId);

  if (req.user?.role === UserRole.ADMIN) {
    return;
  }

  const currentRestaurantId = req.user?.restroId?.toString();
  if (!currentRestaurantId || currentRestaurantId !== restaurantId) {
    throw new AppError("Forbidden", 403);
  }
};

const getManagedRestaurantId = (
  req: Request,
  requestedRestaurantId?: string,
) => {
  if (req.user?.role === UserRole.ADMIN) {
    if (!requestedRestaurantId) {
      throw new AppError("restaurantId is required", 400);
    }

    assertRestaurantAccess(req, requestedRestaurantId);
    return requestedRestaurantId;
  }

  const currentRestaurantId = req.user?.restroId?.toString();
  if (!currentRestaurantId) {
    throw new AppError("Restaurant not found for current user", 400);
  }

  if (requestedRestaurantId && requestedRestaurantId !== currentRestaurantId) {
    throw new AppError("Forbidden", 403);
  }

  return currentRestaurantId;
};

const normalizeBranchIds = async (
  restaurantId: string,
  branchIds: string[] = [],
) => {
  const uniqueBranchIds = [...new Set(branchIds.filter(Boolean))];

  for (const branchId of uniqueBranchIds) {
    if (!Types.ObjectId.isValid(branchId)) {
      throw new AppError("Invalid branchId", 400);
    }
  }

  if (!uniqueBranchIds.length) {
    return [] as Types.ObjectId[];
  }

  const restaurantObjectId = getRestaurantObjectId(restaurantId);
  const objectIds = uniqueBranchIds.map((branchId) => new Types.ObjectId(branchId));

  const matchingBranchesCount = await BranchModel.countDocuments({
    _id: { $in: objectIds },
    restaurantId: restaurantObjectId,
  });

  if (matchingBranchesCount !== objectIds.length) {
    throw new AppError("One or more branches do not belong to this restaurant", 400);
  }

  return objectIds;
};

const mapManagedUser = (user: {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  restroId?: Types.ObjectId;
  branchIds?: Types.ObjectId[] | null;
  isActive?: boolean;
  createdAt: Date;
  updatedAt: Date;
}): ManagedUserResponse => {
  if (!isManagedRole(user.role)) {
    throw new AppError("Unsupported user role for account management", 400);
  }

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone ?? "",
    role: user.role,
    restroId: user.restroId?.toString() ?? null,
    branchIds: (user.branchIds ?? []).map((branchId) => branchId.toString()),
    isActive: user.isActive ?? true,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
};

const clearOwnerConflicts = async (
  userId: string,
  branchIds: Types.ObjectId[],
) => {
  if (!branchIds.length) return;

  await UserModel.updateMany(
    {
      _id: { $ne: new Types.ObjectId(userId) },
      role: UserRole.BRANCH_OWNER,
      branchIds: { $in: branchIds },
    },
    {
      $pull: { branchIds: { $in: branchIds } },
    },
  );
};

export const syncBranchAssignmentsForRestaurant = async (restaurantId: string) => {
  const restaurantObjectId = getRestaurantObjectId(restaurantId);

  const [users, branches] = await Promise.all([
    UserModel.find({
      restroId: restaurantObjectId,
      role: { $in: MANAGED_ROLES },
    }),
    BranchModel.find({ restaurantId: restaurantObjectId }),
  ]);

  const branchIds = new Set(branches.map((branch) => branch._id.toString()));
  const ownersByBranch = new Map<string, IBranchOwner>();
  const staffByBranch = new Map<string, IStaffId[]>();

  for (const user of users) {
    const assignedBranchIds = (user.branchIds ?? [])
      .map((branchId) => branchId.toString())
      .filter((branchId) => branchIds.has(branchId));

    for (const branchId of assignedBranchIds) {
      if (user.role === UserRole.BRANCH_OWNER && !ownersByBranch.has(branchId)) {
        ownersByBranch.set(branchId, {
          ownerId: user._id,
          name: user.name,
          email: user.email,
          phone: user.phone,
        });
        continue;
      }

      if (user.role === UserRole.STAFF) {
        const existingStaff = staffByBranch.get(branchId) ?? [];
        existingStaff.push({
          staffId: user._id,
          role: user.role,
          name: user.name,
          email: user.email,
        });
        staffByBranch.set(branchId, existingStaff);
      }
    }
  }

  for (const branch of branches) {
    const branchId = branch._id.toString();
    branch.set("branchOwner", ownersByBranch.get(branchId) ?? undefined);
    branch.set("branchStaffId", staffByBranch.get(branchId) ?? []);
    await branch.save();
  }
};

export const listManagedUsersByRestaurantService = async (
  req: Request,
  restaurantId: string,
) => {
  assertRestaurantAccess(req, restaurantId);

  const users = await UserModel.find({
    restroId: getRestaurantObjectId(restaurantId),
    role: { $in: MANAGED_ROLES },
  }).sort({ createdAt: -1 });

  return users.map(mapManagedUser);
};

export const createManagedUserService = async (
  req: Request,
  payload: CreateManagedUserPayload,
) => {
  const restaurantId = getManagedRestaurantId(req, payload.restroId);
  const email = normalizeEmail(payload.email);

  const existingUser = await UserModel.findOne({ email });
  if (existingUser) {
    throw new AppError("Email already registered", 400);
  }

  const branchIds = await normalizeBranchIds(restaurantId, payload.branchIds ?? []);
  const hashedPassword = await bcrypt.hash(payload.password, 12);
  const createData = {
    name: payload.name.trim(),
    email,
    phone: payload.phone.trim(),
    password: hashedPassword,
    role: payload.role,
    restroId: getRestaurantObjectId(restaurantId),
    branchIds,
    isActive: payload.isActive ?? true,
    ...(req.user?._id ? { createdBy: req.user._id } : {}),
  };

  const user = await UserModel.create(createData);

  if (payload.role === UserRole.BRANCH_OWNER) {
    await clearOwnerConflicts(user._id.toString(), branchIds);
  }

  await syncBranchAssignmentsForRestaurant(restaurantId);

  return mapManagedUser(user);
};

export const updateManagedUserService = async (
  req: Request,
  userId: string,
  payload: UpdateManagedUserPayload,
) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError("Invalid userId", 400);
  }

  const user = await UserModel.findById(userId);
  if (!user) {
    throw new AppError("User not found", 404);
  }
  if (!isManagedRole(user.role)) {
    throw new AppError("Only branch owners and staff can be managed here", 400);
  }

  const restaurantId = user.restroId?.toString();
  if (!restaurantId) {
    throw new AppError("User is not linked to a restaurant", 400);
  }

  assertRestaurantAccess(req, restaurantId);

  const nextRole = payload.role ?? user.role;
  if (!isManagedRole(nextRole)) {
    throw new AppError("Invalid user role", 400);
  }

  const nextBranchIds =
    payload.branchIds !== undefined
      ? await normalizeBranchIds(restaurantId, payload.branchIds)
      : ((user.branchIds ?? []) as Types.ObjectId[]);

  if (payload.email) {
    const email = normalizeEmail(payload.email);
    const existingUser = await UserModel.findOne({
      email,
      _id: { $ne: user._id },
    });
    if (existingUser) {
      throw new AppError("Email already registered", 400);
    }
  }

  const updateData: Record<string, unknown> = {};

  if (payload.name !== undefined) updateData.name = payload.name.trim();
  if (payload.email !== undefined) updateData.email = normalizeEmail(payload.email);
  if (payload.phone !== undefined) updateData.phone = payload.phone.trim();
  if (payload.role !== undefined) updateData.role = payload.role;
  if (payload.branchIds !== undefined) updateData.branchIds = nextBranchIds;
  if (payload.isActive !== undefined) updateData.isActive = payload.isActive;

  if (payload.password && payload.password.trim()) {
    updateData.password = await bcrypt.hash(payload.password, 12);
  }

  if (nextRole === UserRole.BRANCH_OWNER) {
    await clearOwnerConflicts(userId, nextBranchIds);
  }

  const updatedUser = await UserModel.findByIdAndUpdate(userId, updateData, {
    new: true,
    runValidators: true,
  });

  if (!updatedUser) {
    throw new AppError("User not found", 404);
  }

  await syncBranchAssignmentsForRestaurant(restaurantId);

  return mapManagedUser(updatedUser);
};
