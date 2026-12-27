import { createHash, randomUUID } from "crypto";
import { Types } from "mongoose";
import { ENV } from "../config/env";
import { BranchModel } from "../model/branch.model";
import { MenuModel } from "../model/menu.model";
import { RestaurantModel } from "../model/restaurant.model";
import { TableModel, TableStatus } from "../model/table.model";
import { BranchStatus } from "../types/branchTypes";
import { TableOccupancyStatus } from "../types/platformTypes";
import { UserRole } from "../types/userType";
import { AppError } from "../utils/AppError";
import { assertRestaurantPlatformOperationalService } from "./restaurant.service";
import { assertRestaurantOperationalSubscriptionAccessService } from "./subscription.service";

type CreateTablePayload = {
  tableNumber: string;
  capacity?: number;
  status?: TableStatus;
};

type UpdateTablePayload = {
  tableNumber?: string;
  capacity?: number;
  status?: TableStatus;
};

const toObjectId = (value: string, fieldName: string) => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400);
  }

  return new Types.ObjectId(value);
};

const buildQrUrl = (publicQrId: string) =>
  `${ENV.APP_BASE_URL.replace(/\/+$/, "")}/qr/${publicQrId}`;

const assertTableAccess = (
  actor: Express.AuthUser | undefined,
  restaurantId: string,
  branchId: string,
) => {
  if (!actor?._id) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === UserRole.ADMIN) {
    return;
  }

  if (
    actor.role === UserRole.RESTRO_OWNER &&
    actor.restroId?.toString() === restaurantId
  ) {
    return;
  }

  if (
    [UserRole.BRANCH_OWNER, UserRole.STAFF].includes(actor.role) &&
    (!actor.restroId || actor.restroId.toString() === restaurantId) &&
    (actor.branchIds ?? []).some((id) => id.toString() === branchId)
  ) {
    return;
  }

  throw new AppError("Forbidden", 403);
};

const syncBranchTableCount = async (branchId: Types.ObjectId | string) => {
  const normalizedBranchId =
    typeof branchId === "string" ? toObjectId(branchId, "branchId") : branchId;

  const tableCount = await TableModel.countDocuments({ branchId: normalizedBranchId });

  await BranchModel.findByIdAndUpdate(normalizedBranchId, {
    $set: { tableCount },
  });
};

const serializeTable = (
  table: {
    _id: Types.ObjectId;
    restaurantId: Types.ObjectId;
    branchId: Types.ObjectId;
    tableNumber: string;
    capacity: number;
    status: string;
    publicQrId: string;
    occupancyStatus?: string;
    activeOrderId?: Types.ObjectId | null;
    occupiedAt?: Date | null;
    cooldownEndsAt?: Date | null;
    occupancyVersion?: number;
    lastReleasedAt?: Date | null;
    createdAt?: Date;
    updatedAt?: Date;
  },
  branch?: {
    name?: string;
    maxTableCount?: number;
  } | null,
) => ({
  id: table._id.toString(),
  restaurantId: table.restaurantId.toString(),
  branchId: table.branchId.toString(),
  branchName: branch?.name,
  tableNumber: table.tableNumber,
  capacity: table.capacity,
  status: table.status,
  publicQrId: table.publicQrId,
  occupancyStatus: table.occupancyStatus ?? TableOccupancyStatus.FREE,
  activeOrderId: table.activeOrderId?.toString(),
  occupiedAt: table.occupiedAt?.toISOString(),
  cooldownEndsAt: table.cooldownEndsAt?.toISOString(),
  occupancyVersion: table.occupancyVersion ?? 0,
  lastReleasedAt: table.lastReleasedAt?.toISOString(),
  branchMaxTableCount: branch?.maxTableCount ?? null,
  qrUrl: buildQrUrl(table.publicQrId),
  createdAt: table.createdAt?.toISOString(),
  updatedAt: table.updatedAt?.toISOString(),
});

export const createTableService = async (
  actor: Express.AuthUser | undefined,
  branchId: string,
  payload: CreateTablePayload,
) => {
  const branch = await BranchModel.findById(toObjectId(branchId, "branchId")).lean();

  if (!branch) {
    throw new AppError("Branch not found", 404);
  }

  assertTableAccess(
    actor,
    branch.restaurantId.toString(),
    branch._id.toString(),
  );

  const currentTableCount = await TableModel.countDocuments({ branchId: branch._id });
  const maxTableCount = branch.maxTableCount ?? branch.tableCount ?? 1;
  if (currentTableCount >= maxTableCount) {
    throw new AppError(
      "This branch has reached its configured table limit. Increase the branch max table count first.",
      409,
    );
  }

  const publicQrId = randomUUID();

  const table = await TableModel.create({
    restaurantId: branch.restaurantId,
    branchId: branch._id,
    tableNumber: payload.tableNumber.trim(),
    capacity: payload.capacity ?? 2,
    publicQrId,
    qrTokenHash: createHash("sha256").update(publicQrId).digest("hex"),
    status: payload.status ?? TableStatus.ACTIVE,
    occupancyStatus: TableOccupancyStatus.FREE,
  });

  await syncBranchTableCount(branch._id);

  return serializeTable(
    {
      _id: table._id,
      restaurantId: table.restaurantId,
      branchId: table.branchId,
      tableNumber: table.tableNumber,
      capacity: table.capacity,
      status: table.status,
      publicQrId: table.publicQrId,
      occupancyStatus: table.occupancyStatus,
      activeOrderId: table.activeOrderId,
      occupiedAt: table.occupiedAt,
      cooldownEndsAt: table.cooldownEndsAt,
      occupancyVersion: table.occupancyVersion,
      lastReleasedAt: table.lastReleasedAt,
      createdAt: table.createdAt,
      updatedAt: table.updatedAt,
    },
    branch,
  );
};

export const getTablesByBranchService = async (
  actor: Express.AuthUser | undefined,
  branchId: string,
) => {
  const branch = await BranchModel.findById(toObjectId(branchId, "branchId")).lean();

  if (!branch) {
    throw new AppError("Branch not found", 404);
  }

  assertTableAccess(
    actor,
    branch.restaurantId.toString(),
    branch._id.toString(),
  );

  const tables = await TableModel.find({ branchId: branch._id })
    .sort({ tableNumber: 1, createdAt: -1 })
    .lean();

  return tables.map((table) => serializeTable(table, branch));
};

export const updateTableService = async (
  actor: Express.AuthUser | undefined,
  tableId: string,
  payload: UpdateTablePayload,
) => {
  const table = await TableModel.findById(toObjectId(tableId, "tableId"));

  if (!table) {
    throw new AppError("Table not found", 404);
  }

  assertTableAccess(
    actor,
    table.restaurantId.toString(),
    table.branchId.toString(),
  );

  if (payload.tableNumber !== undefined) {
    table.tableNumber = payload.tableNumber.trim();
  }
  if (payload.capacity !== undefined) {
    table.capacity = payload.capacity;
  }
  if (payload.status !== undefined) {
    table.status = payload.status;
  }

  await table.save();

  const branch = await BranchModel.findById(table.branchId).lean();

  return serializeTable(
    {
      _id: table._id,
      restaurantId: table.restaurantId,
      branchId: table.branchId,
      tableNumber: table.tableNumber,
      capacity: table.capacity,
      status: table.status,
      publicQrId: table.publicQrId,
      occupancyStatus: table.occupancyStatus,
      activeOrderId: table.activeOrderId,
      occupiedAt: table.occupiedAt,
      cooldownEndsAt: table.cooldownEndsAt,
      occupancyVersion: table.occupancyVersion,
      lastReleasedAt: table.lastReleasedAt,
      createdAt: table.createdAt,
      updatedAt: table.updatedAt,
    },
    branch,
  );
};

export const deleteTableService = async (
  actor: Express.AuthUser | undefined,
  tableId: string,
) => {
  const table = await TableModel.findById(toObjectId(tableId, "tableId"));

  if (!table) {
    throw new AppError("Table not found", 404);
  }

  assertTableAccess(
    actor,
    table.restaurantId.toString(),
    table.branchId.toString(),
  );

  const deletedTable = serializeTable({
    _id: table._id,
    restaurantId: table.restaurantId,
    branchId: table.branchId,
    tableNumber: table.tableNumber,
    capacity: table.capacity,
    status: table.status,
    publicQrId: table.publicQrId,
    occupancyStatus: table.occupancyStatus,
    activeOrderId: table.activeOrderId,
    occupiedAt: table.occupiedAt,
    cooldownEndsAt: table.cooldownEndsAt,
    occupancyVersion: table.occupancyVersion,
    lastReleasedAt: table.lastReleasedAt,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt,
  });

  await table.deleteOne();
  await syncBranchTableCount(table.branchId);

  return deletedTable;
};

export const getQrContextService = async (publicQrId: string) => {
  const table = await TableModel.findOne({ publicQrId }).lean();

  if (!table) {
    throw new AppError("QR code not found.", 404);
  }

  if (table.status !== TableStatus.ACTIVE) {
    throw new AppError("This table QR is no longer active.", 410);
  }

  const [branch, restaurant, menus] = await Promise.all([
    BranchModel.findById(table.branchId).lean(),
    RestaurantModel.findById(table.restaurantId).lean(),
    MenuModel.find({
      branchId: table.branchId,
      isDeleted: false,
    })
      .select("menuVersion")
      .lean(),
  ]);

  if (!branch || branch.status === BranchStatus.DISABLED) {
    throw new AppError("Branch not found.", 404);
  }

  if (!restaurant || !restaurant.isActive) {
    throw new AppError("Restaurant not available.", 404);
  }

  await assertRestaurantPlatformOperationalService(restaurant._id);
  await assertRestaurantOperationalSubscriptionAccessService(restaurant._id);

  const menuVersion = menus.reduce((latestVersion, menu) => {
    const nextVersion =
      typeof menu.menuVersion === "number" ? menu.menuVersion : 0;
    return Math.max(latestVersion, nextVersion);
  }, 0);

  return {
    publicQrId: table.publicQrId,
    scanUrl: buildQrUrl(table.publicQrId),
    restaurant: {
      id: restaurant._id.toString(),
      name: restaurant.name,
      slug: restaurant.slug,
    },
    branch: {
      id: branch._id.toString(),
      name: branch.name,
      city: branch.city,
      status: branch.status,
    },
    table: {
      id: table._id.toString(),
      tableNumber: table.tableNumber,
      capacity: table.capacity,
      status: table.status,
      occupancyStatus: table.occupancyStatus ?? TableOccupancyStatus.FREE,
      activeOrderId: table.activeOrderId?.toString(),
      cooldownEndsAt: table.cooldownEndsAt?.toISOString(),
    },
    menuVersion,
  };
};
