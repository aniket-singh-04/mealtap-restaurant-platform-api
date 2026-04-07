import { Request, Response } from "express";
import { Types } from "mongoose";
import { asyncHandler } from "../utils/asyncHandler";
import {
  createBranchService,
  getBranchesByRestaurantService,
  getBranchByIdService,
  updateBranchService,
  type UpdateBranchPayload,
} from "../services/branch.service";
import { IBranch } from "../types/branchTypes";

interface BranchRecord extends IBranch {
  _id: Types.ObjectId;
}

const mapBranchResponse = (branch: BranchRecord) => ({
  id: branch._id.toString(),
  restaurantId: branch.restaurantId.toString(),
  name: branch.name,
  address: branch.address,
  city: branch.city,
  openingHours: branch.openingHours,
  status: branch.status,
  branchOwner: branch.branchOwner
    ? {
        ownerId: branch.branchOwner.ownerId.toString(),
        name: branch.branchOwner.name ?? "",
        email: branch.branchOwner.email ?? "",
        phone: branch.branchOwner.phone ?? "",
      }
    : null,
  branchStaffId: (branch.branchStaffId ?? []).map((staff) => ({
    staffId: staff.staffId.toString(),
    role: staff.role ?? "",
    name: staff.name ?? "",
    email: staff.email ?? "",
  })),
  tableCount: branch.tableCount,
  maxTableCount: branch.maxTableCount ?? branch.tableCount,
  createdAt: branch.createdAt,
  updatedAt: branch.updatedAt,
});

/* =====================
   CREATE BRANCH
===================== */
export const createBranch = asyncHandler(
  async (req: Request<{}, {}, IBranch>, res: Response) => {
    const branch = await createBranchService(req, req.body);

    res.status(201).json({
      success: true,
      data: mapBranchResponse(branch as BranchRecord),
    });
  }
);

/* =====================
   GET BRANCHES BY RESTAURANT
===================== */
export const getBranchesByRestaurant = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const branches = await getBranchesByRestaurantService(
      req,
      req.params.restaurantId
    );

    res.status(200).json({
      success: true,
      count: branches.length,
      data: branches.map((branch) => mapBranchResponse(branch as BranchRecord)),
    });
  }
);

/* =====================
   GET BRANCH BY ID
===================== */
export const getBranchById = asyncHandler(
  async (req: Request<{ branchId: string }>, res: Response) => {
    const branch = await getBranchByIdService(req, req.params.branchId);

    res.status(200).json({
      success: true,
      data: mapBranchResponse(branch as BranchRecord),
    });
  }
);

/* =====================
   UPDATE BRANCH
===================== */
export const updateBranchById = asyncHandler(
  async (
    req: Request<{ branchId: string }, {}, UpdateBranchPayload>,
    res: Response
  ) => {
    const branch = await updateBranchService(
      req,
      req.params.branchId,
      req.body
    );

    res.status(200).json({
      success: true,
      data: mapBranchResponse(branch as BranchRecord),
    });
  }
);
