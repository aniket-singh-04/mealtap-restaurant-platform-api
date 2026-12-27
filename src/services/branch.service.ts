import { Types } from "mongoose";
import { BranchModel } from "../model/branch.model";
import { TableModel } from "../model/table.model";
import { BranchStatus, type IBranch } from "../types/branchTypes";
import { AppError } from "../utils/AppError";
import { UserModel } from "../model/user.model";
import type { Request } from "express";
import { UserRole } from "../types/userType";
import { syncBranchAssignmentsForRestaurant } from "./user.service";

export interface UpdateBranchPayload {
  name?: string;
  address?: string;
  city?: string;
  status?: BranchStatus;
  openingHours?: {
    open: string;
    close: string;
  };
  branchOwnerId?: string | null;
  staffIds?: string[];
  tableCount?: number;
  maxTableCount?: number;
}

const toObjectId = (value: string, label: string) => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${label}`, 400);
  }

  return new Types.ObjectId(value);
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

/* =====================
   CREATE BRANCH
===================== */
export const createBranchService = async (req: Request, payload: IBranch) => {
    const {
        name,
        address,
        city,
        // geoLocation,
        openingHours,
        status,
        tableCount,
        maxTableCount,
    } = payload;

    const userRestroId = req.user?.restroId;
    const currentUserId = req.user?._id;
    if(!userRestroId){
        throw new AppError("You are not authorized to create branch",401);
    }
    if (!currentUserId) {
        throw new AppError("Unauthorized", 401);
    }

    // if (!name || !address || !city || !geoLocation || !openingHours) {
    if (!name || !address || !city || !openingHours) {
        throw new AppError("Missing required branch fields", 400);
    }
    
    // if (
    //     geoLocation.type !== "Point" ||
    //     geoLocation.coordinates.length !== 2
    // ) {
    //     throw new AppError("Invalid geoLocation format", 400);
    // }
    
    const branchData = {
        restaurantId: userRestroId,
        name: name.trim(),
        address: address.trim(),
        city: city.trim(),
        // geoLocation,
        openingHours,
        status,
        tableCount: tableCount ?? 0,
        maxTableCount: maxTableCount ?? tableCount ?? 1,
    };

    
    const branch = await BranchModel.create(branchData);


    const branchId = branch._id.toString();

    await UserModel.findByIdAndUpdate(
        currentUserId,
        { $addToSet: { branchIds: branchId } },
        { new: true, runValidators: true } // Ensures schema rules are enforced
    );
    return branch;
};

/* =====================
   GET BRANCHES BY RESTAURANT
===================== */
export const getBranchesByRestaurantService = async (
    req: Request,
    restaurantId: string
) => {
    if (!Types.ObjectId.isValid(restaurantId)) {
        throw new AppError("Invalid restaurantId", 400);
    }

    assertRestaurantAccess(req, restaurantId);

    const branches = await BranchModel.find({ restaurantId }).lean();
    return branches;
};

/* =====================
   GET BRANCH BY ID
===================== */
export const getBranchByIdService = async (req: Request, branchId: string) => {
    if (!Types.ObjectId.isValid(branchId)) {
        throw new AppError("Invalid branchId", 400);
    }
    const branch = await BranchModel.findById(branchId).lean();
    if (!branch) {
        throw new AppError("Branch not found", 404);
    }

    assertRestaurantAccess(req, branch.restaurantId.toString());

    return branch;
};

/* =====================
   UPDATE BRANCH
===================== */
export const updateBranchService = async (
    req: Request,
    branchId: string,
    data: UpdateBranchPayload
) => {
    const branchObjectId = toObjectId(branchId, "branchId");
    const branch = await BranchModel.findById(branchObjectId);

    if (!branch) {
        throw new AppError("Branch not found", 404);
    }

    const restaurantId = branch.restaurantId.toString();
    assertRestaurantAccess(req, restaurantId);

    if (data.name !== undefined) branch.name = data.name.trim();
    if (data.address !== undefined) branch.address = data.address.trim();
    if (data.city !== undefined) branch.city = data.city.trim();
    if (data.status !== undefined) branch.status = data.status;
    if (data.tableCount !== undefined) branch.tableCount = data.tableCount;
    if (data.maxTableCount !== undefined) {
        const actualTableCount = await TableModel.countDocuments({ branchId: branchObjectId });
        if (data.maxTableCount < Math.max(branch.tableCount, actualTableCount)) {
            throw new AppError("maxTableCount cannot be lower than the current table count", 400);
        }
        branch.maxTableCount = data.maxTableCount;
    }
    if (data.openingHours !== undefined) {
        branch.openingHours = {
            open: data.openingHours.open,
            close: data.openingHours.close,
        };
    }

    let validatedOwner: any = null;
    if (data.branchOwnerId) {
        const ownerId = toObjectId(data.branchOwnerId, "branchOwnerId");
        validatedOwner = await UserModel.findOne({
            _id: ownerId,
            restroId: branch.restaurantId,
            role: { $in: [UserRole.BRANCH_OWNER, UserRole.STAFF] },
        });

        if (!validatedOwner) {
            throw new AppError("Branch owner must belong to this restaurant", 400);
        }
    }

    let validatedStaffObjectIds: Types.ObjectId[] | null = null;
    if (data.staffIds !== undefined) {
        const uniqueStaffIds = [...new Set(data.staffIds.filter(Boolean))];
        const staffObjectIds = uniqueStaffIds.map((staffId) => toObjectId(staffId, "staffId"));

        if (
            data.branchOwnerId &&
            uniqueStaffIds.includes(data.branchOwnerId)
        ) {
            throw new AppError("Owner cannot also be assigned as staff for the same branch", 400);
        }

        if (staffObjectIds.length) {
            const staffUsers = await UserModel.find({
                _id: { $in: staffObjectIds },
                restroId: branch.restaurantId,
                role: UserRole.STAFF,
            });

            if (staffUsers.length !== staffObjectIds.length) {
                throw new AppError("All assigned staff must be active staff belonging to this restaurant", 400);
            }
        }

        validatedStaffObjectIds = staffObjectIds;
    }

    await branch.save();

    if (data.branchOwnerId !== undefined) {
        await UserModel.updateMany(
            {
                restroId: branch.restaurantId,
                role: UserRole.BRANCH_OWNER,
                branchIds: branch._id,
                ...(data.branchOwnerId ? { _id: { $ne: toObjectId(data.branchOwnerId, "branchOwnerId") } } : {}),
            },
            {
                $pull: { branchIds: branch._id },
            },
        );

        if (validatedOwner) {
            validatedOwner.role = UserRole.BRANCH_OWNER;
            validatedOwner.branchIds = Array.from(
                new Set([...(validatedOwner.branchIds ?? []).map((id: Types.ObjectId) => id.toString()), branchId]),
            ).map((id) => new Types.ObjectId(id));
            await validatedOwner.save();
        }
    }

    if (validatedStaffObjectIds !== null) {
        if (validatedStaffObjectIds.length) {
            await UserModel.updateMany(
                {
                    restroId: branch.restaurantId,
                    role: UserRole.STAFF,
                    branchIds: branch._id,
                    _id: { $nin: validatedStaffObjectIds },
                },
                {
                    $pull: { branchIds: branch._id },
                },
            );

            await UserModel.updateMany(
                {
                    _id: { $in: validatedStaffObjectIds },
                },
                {
                    $addToSet: { branchIds: branch._id },
                },
            );
        } else {
            await UserModel.updateMany(
                {
                    restroId: branch.restaurantId,
                    role: UserRole.STAFF,
                    branchIds: branch._id,
                },
                {
                    $pull: { branchIds: branch._id },
                },
            );
        }
    }

    if (data.branchOwnerId !== undefined || data.staffIds !== undefined) {
        await syncBranchAssignmentsForRestaurant(restaurantId);
    }

    const refreshedBranch = await BranchModel.findById(branchObjectId);
    if (!refreshedBranch) {
        throw new AppError("Branch not found", 404);
    }

    return refreshedBranch;
};
