import { randomUUID } from "crypto";
import { Types } from "mongoose";
import { BranchModel } from "../model/branch.model";
import { MenuModel } from "../model/menu.model";
import { RestaurantModel } from "../model/restaurant.model";
import { TableModel, TableStatus } from "../model/table.model";
import { AppError } from "../utils/AppError";
import { generateOpaqueToken, sha256 } from "../utils/security";
import { ENV } from "../config/env";
import { UserRole } from "../types/userType";

const toObjectId = (value: string, fieldName: string) => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400);
  }
  return new Types.ObjectId(value);
};

const assertBranchScope = async (actor: Express.AuthUser | undefined, branchId: string) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === UserRole.ADMIN) {
    return;
  }

  if ((actor.branchIds ?? []).some((id) => id.toString() === branchId)) {
    return;
  }

  throw new AppError("Forbidden", 403);
};

export const createTableService = async (
  actor: Express.AuthUser | undefined,
  branchId: string,
  payload: { tableNumber: string; capacity?: number },
) => {
  await assertBranchScope(actor, branchId);

  const branch = await BranchModel.findById(branchId).lean();
  if (!branch) {
    throw new AppError("Branch not found", 404);
  }

  const publicQrId = randomUUID();
  const rawQrToken = generateOpaqueToken(16);
  const table = await TableModel.create({
    restaurantId: branch.restaurantId,
    branchId: branch._id,
    tableNumber: payload.tableNumber.trim(),
    capacity: payload.capacity ?? 2,
    publicQrId,
    qrTokenHash: sha256(rawQrToken),
  });

  return {
    table,
    qr: {
      publicQrId,
      token: rawQrToken,
      entryUrl: `${ENV.APP_BASE_URL}/?qr=${publicQrId}`,
    },
  };
};

export const getTableByIdService = async (
  actor: Express.AuthUser | undefined,
  tableId: string,
) => {
  const table = await TableModel.findById(toObjectId(tableId, "tableId")).lean();
  if (!table) {
    throw new AppError("Table not found", 404);
  }

  await assertBranchScope(actor, table.branchId.toString());
  return table;
};

export const updateTableStatusService = async (
  actor: Express.AuthUser | undefined,
  tableId: string,
  status: TableStatus,
) => {
  const table = await TableModel.findById(toObjectId(tableId, "tableId"));
  if (!table) {
    throw new AppError("Table not found", 404);
  }

  await assertBranchScope(actor, table.branchId.toString());
  table.status = status;
  await table.save();
  return table;
};

export const getQrContextService = async (publicQrId: string) => {
  const table = await TableModel.findOne({
    publicQrId,
    status: TableStatus.ACTIVE,
  }).lean();

  if (!table) {
    throw new AppError("QR context not found", 404);
  }

  const [branch, restaurant, latestMenu] = await Promise.all([
    BranchModel.findById(table.branchId).lean(),
    RestaurantModel.findById(table.restaurantId).lean(),
    MenuModel.findOne({ branchId: table.branchId, isDeleted: false })
      .sort({ menuVersion: -1 })
      .lean(),
  ]);

  if (!branch || !restaurant) {
    throw new AppError("QR context is invalid", 404);
  }

  return {
    restaurant: {
      id: restaurant._id.toString(),
      name: restaurant.name,
      slug: restaurant.slug ?? "",
    },
    branch: {
      id: branch._id.toString(),
      name: branch.name,
      status: branch.status,
      city: branch.city,
    },
    table: {
      id: table._id.toString(),
      tableNumber: table.tableNumber,
      capacity: table.capacity,
    },
    menuVersion: latestMenu?.menuVersion ?? 1,
  };
};
