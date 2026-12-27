import mongoose, { Types } from "mongoose";
import { TableModel, TableStatus } from "../model/table.model";
import { enqueueBackgroundJob } from "../repositories/background-job.repository";
import {
  findActiveOrderTable,
  findTableByIdForLifecycle,
} from "../repositories/table-lifecycle.repository";
import { BackgroundJobType, TableOccupancyStatus } from "../types/platformTypes";
import { AppError } from "../utils/AppError";

const TABLE_COOLDOWN_MS = 20 * 60 * 1000;

export const occupyTableForOrderService = async (input: {
  tableId: string;
  orderId: string;
  session?: mongoose.ClientSession;
}) => {
  const orderObjectId = new Types.ObjectId(input.orderId);
  const table = await TableModel.findOneAndUpdate(
    {
      _id: input.tableId,
      status: TableStatus.ACTIVE,
      $or: [
        { occupancyStatus: TableOccupancyStatus.FREE },
        { occupancyStatus: { $exists: false } },
        { occupancyStatus: null },
        {
          occupancyStatus: TableOccupancyStatus.OCCUPIED,
          activeOrderId: orderObjectId,
        },
      ],
    },
    {
      $set: {
        occupancyStatus: TableOccupancyStatus.OCCUPIED,
        activeOrderId: orderObjectId,
        occupiedAt: new Date(),
      },
      $unset: {
        cooldownEndsAt: "",
      },
      $inc: {
        occupancyVersion: 1,
      },
    },
    {
      new: true,
      session: input.session,
    },
  );

  if (table) {
    return table;
  }

  const existing = await TableModel.findById(input.tableId)
    .session(input.session ?? null)
    .lean();
  if (!existing) {
    throw new AppError("Table not found", 404);
  }
  if (existing.status !== TableStatus.ACTIVE) {
    throw new AppError("Table not available", 400);
  }
  throw new AppError("Table is currently occupied", 409);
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
  return table;
};

export const freeTableService = async (input: {
  tableId: string;
  orderId?: string;
  occupancyVersion?: number;
}) => {
  const filter: Record<string, unknown> = {
    _id: input.tableId,
  };

  if (input.occupancyVersion !== undefined) {
    filter.occupancyVersion = input.occupancyVersion;
  }

  if (input.orderId) {
    filter.$or = [
      { occupancyStatus: { $ne: TableOccupancyStatus.OCCUPIED } },
      { activeOrderId: new Types.ObjectId(input.orderId) },
      { activeOrderId: { $exists: false } },
      { activeOrderId: null },
    ];
  }

  const updated = await TableModel.findOneAndUpdate(
    filter,
    {
      $set: {
        occupancyStatus: TableOccupancyStatus.FREE,
        lastReleasedAt: new Date(),
      },
      $unset: {
        activeOrderId: "",
        cooldownEndsAt: "",
        occupiedAt: "",
      },
      $inc: {
        occupancyVersion: 1,
      },
    },
    { new: true },
  );

  if (updated) {
    return updated;
  }

  return findTableByIdForLifecycle(input.tableId);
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

  await freeTableService({
    tableId: table._id.toString(),
    occupancyVersion: table.occupancyVersion ?? 0,
  });
  return { released: true, skipped: false };
};
