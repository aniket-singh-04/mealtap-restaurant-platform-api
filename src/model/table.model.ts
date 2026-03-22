import { model, Schema } from "mongoose";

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
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

TableSchema.index({ branchId: 1, tableNumber: 1 }, { unique: true });

export const TableModel = model("Table", TableSchema);
