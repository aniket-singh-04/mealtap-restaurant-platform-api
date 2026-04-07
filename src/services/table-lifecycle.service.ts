import { Types } from "mongoose";
import { BranchModel } from "../model/branch.model";
import { OrderModel } from "../model/order.model";
import { TableModel, TableStatus } from "../model/table.model";
import { enqueueBackgroundJob } from "../repositories/background-job.repository";
import {
  findActiveOrderTable,
  findTableByIdForLifecycle,
} from "../repositories/table-lifecycle.repository";
import { OrderStatus } from "../types/orderTypes";
import { BackgroundJobType, TableOccupancyStatus } from "../types/platformTypes";
import { AppError } from "../utils/AppError";
import { emitToBranch, emitToRestaurant } from "../utils/socket";

const TABLE_COOLDOWN_MS = 20 * 60 * 1000;

const toBranchObjectId = (branchId: string) => new Types.ObjectId(branchId);

const emitTableOccupancyUpdate = (table: any) => {
  const payload = {
    tableId: table._id.toString(),
    branchId: table.branchId.toString(),
    restaurantId: table.restaurantId.toString(),
    occupancyStatus: table.occupancyStatus,
    activeOrderId: table.activeOrderId?.toString() ?? null,
    cooldownEndsAt: table.cooldownEndsAt ?? null,
    occupiedAt: table.occupiedAt ?? null,
    version: table.occupancyVersion ?? 0,
  };

  emitToBranch(table.branchId.toString(), "table.occupancy.updated", payload);
  emitToRestaurant(table.restaurantId.toString(), "table.occupancy.updated", payload);
};

export const buildKitchenStatusPayload = async (branchId: string) => {
  const [summary, branch] = await Promise.all([
    OrderModel.aggregate([
      {
        $match: {
          branchId: toBranchObjectId(branchId),
          OrderStatus: {
            $in: [
              OrderStatus.PLACED,
              OrderStatus.ACCEPTANCE_EXPIRED,
              OrderStatus.ACCEPTED,
              OrderStatus.PREPARING,
              OrderStatus.READY,
            ],
          },
        },
      },
      {
        $group: {
          _id: "$OrderStatus",
          count: { $sum: 1 },
        },
      },
    ]),
    BranchModel.findById(branchId).select("restaurantId").lean(),
  ]);

  const countsByStatus = summary.reduce<Record<string, number>>((acc, item) => {
    acc[item._id] = item.count;
    return acc;
  }, {});

  return {
    branchId,
    restaurantId: branch?.restaurantId?.toString() ?? "",
    countsByStatus,
  };
};

export const emitKitchenStatusUpdated = async (
  branchId: string,
  changedOrder?: {
    _id?: { toString: () => string };
    OrderStatus?: string;
  },
) => {
  const payload = await buildKitchenStatusPayload(branchId);
  const finalPayload = {
    ...payload,
    changedOrderId: changedOrder?._id?.toString() ?? null,
    changedStatus: changedOrder?.OrderStatus ?? null,
  };

  if (payload.branchId) {
    emitToBranch(payload.branchId, "kitchen.status.updated", finalPayload);
  }
  if (payload.restaurantId) {
    emitToRestaurant(payload.restaurantId, "kitchen.status.updated", finalPayload);
  }
};

export const occupyTableForOrderService = async (input: {
  tableId: string;
  orderId: string;
}) => {
  const table = await findTableByIdForLifecycle(input.tableId);
  if (!table) {
    throw new AppError("Table not found", 404);
  }

  if (table.status !== TableStatus.ACTIVE) {
    throw new AppError("Table not available", 400);
  }

  if (
    table.occupancyStatus === TableOccupancyStatus.OCCUPIED &&
    table.activeOrderId?.toString() !== input.orderId
  ) {
    throw new AppError("Table is currently occupied", 409);
  }

  table.occupancyStatus = TableOccupancyStatus.OCCUPIED;
  table.activeOrderId = new Types.ObjectId(input.orderId);
  table.occupiedAt = new Date();
  table.cooldownEndsAt = undefined;
  table.occupancyVersion = (table.occupancyVersion ?? 0) + 1;
  await table.save();

  emitTableOccupancyUpdate(table);
  return table;
};

export const moveTableToCooldownService = async (input: {
  tableId: string;
  orderId: string;
}) => {
  const table = await findTableByIdForLifecycle(input.tableId);
  if (!table) {
    return null;
  }

  if (table.activeOrderId?.toString() !== input.orderId) {
    return table;
  }

  table.occupancyStatus = TableOccupancyStatus.COOLDOWN;
  table.activeOrderId = undefined;
  table.cooldownEndsAt = new Date(Date.now() + TABLE_COOLDOWN_MS);
  table.lastReleasedAt = new Date();
  table.occupancyVersion = (table.occupancyVersion ?? 0) + 1;
  await table.save();

  await enqueueBackgroundJob({
    type: BackgroundJobType.TABLE_AUTO_RELEASE,
    dedupeKey: `table:auto-release:${table._id.toString()}:v${table.occupancyVersion}`,
    runAt: table.cooldownEndsAt,
    payload: {
      tableId: table._id.toString(),
      occupancyVersion: table.occupancyVersion,
    },
  });

  emitTableOccupancyUpdate(table);
  return table;
};

export const freeTableService = async (input: {
  tableId: string;
  orderId?: string;
}) => {
  const table = await findTableByIdForLifecycle(input.tableId);
  if (!table) {
    return null;
  }

  if (
    input.orderId &&
    table.activeOrderId &&
    table.activeOrderId.toString() !== input.orderId &&
    table.occupancyStatus === TableOccupancyStatus.OCCUPIED
  ) {
    return table;
  }

  table.occupancyStatus = TableOccupancyStatus.FREE;
  table.activeOrderId = undefined;
  table.cooldownEndsAt = undefined;
  table.occupiedAt = undefined;
  table.lastReleasedAt = new Date();
  table.occupancyVersion = (table.occupancyVersion ?? 0) + 1;
  await table.save();

  emitTableOccupancyUpdate(table);
  return table;
};

export const releaseTableForCompletedOrderService = async (orderId: string) => {
  const table = await findActiveOrderTable(orderId);
  if (!table) {
    return null;
  }

  return moveTableToCooldownService({
    tableId: table._id.toString(),
    orderId,
  });
};

export const releaseTableForCancelledOrderService = async (orderId: string) => {
  const table = await findActiveOrderTable(orderId);
  if (!table) {
    return null;
  }

  return freeTableService({
    tableId: table._id.toString(),
    orderId,
  });
};

export const processTableAutoReleaseJobService = async (payload: {
  tableId?: string;
  occupancyVersion?: number;
}) => {
  if (!payload.tableId) {
    return { released: false, skipped: true };
  }

  const table = await findTableByIdForLifecycle(payload.tableId);
  if (!table) {
    return { released: false, skipped: true };
  }

  if ((table.occupancyVersion ?? 0) !== (payload.occupancyVersion ?? -1)) {
    return { released: false, skipped: true };
  }

  if (
    table.occupancyStatus !== TableOccupancyStatus.COOLDOWN ||
    !table.cooldownEndsAt ||
    table.cooldownEndsAt.getTime() > Date.now()
  ) {
    return { released: false, skipped: true };
  }

  await freeTableService({ tableId: table._id.toString() });
  return { released: true, skipped: false };
};
