import { model, Schema } from "mongoose";
import { TableOccupancyStatus } from "../types/platformTypes";

export enum TableStatus {
  ACTIVE = "ACTIVE",
  BLOCKED = "BLOCKED",
  ARCHIVED = "ARCHIVED",
}

const TableSchema = new Schema(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Restaurant",
      index: true,
    },
    branchId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Branch",
      index: true,
    },
    tableNumber: {
      type: String,
      required: true,
      trim: true,
    },
    capacity: {
      type: Number,
      default: 2,
      min: 1,
    },
    publicQrId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    qrTokenHash: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(TableStatus),
      default: TableStatus.ACTIVE,
      index: true,
    },
    occupancyStatus: {
      type: String,
      enum: Object.values(TableOccupancyStatus),
      default: TableOccupancyStatus.FREE,
      index: true,
    },
    activeOrderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      index: true,
    },
    occupiedAt: {
      type: Date,
    },
    cooldownEndsAt: {
      type: Date,
      index: true,
    },
    occupancyVersion: {
      type: Number,
      default: 0,
    },
    lastReleasedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

TableSchema.index({ branchId: 1, tableNumber: 1 }, { unique: true });
TableSchema.index({ branchId: 1, occupancyStatus: 1, cooldownEndsAt: 1 });

export const TableModel = model("Table", TableSchema);
