import { model, Schema } from "mongoose";
import {
  AdminActionStatus,
  AdminActionType,
  IAdminActionLog,
} from "../types/admin.types";

const AdminActionLogSchema = new Schema<IAdminActionLog>(
  {
    adminId: {
      type: Schema.Types.ObjectId,
      ref: "Admin",
      index: true,
      default: null,
    },
    actionType: {
      type: String,
      enum: Object.values(AdminActionType),
      required: true,
      index: true,
    },
    targetType: {
      type: String,
      required: true,
      index: true,
    },
    targetId: {
      type: String,
      default: null,
      index: true,
    },
    status: {
      type: String,
      enum: Object.values(AdminActionStatus),
      required: true,
      index: true,
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
    requestId: {
      type: String,
    },
    ipHash: {
      type: String,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

AdminActionLogSchema.index({ adminId: 1, timestamp: -1 });
AdminActionLogSchema.index({ actionType: 1, timestamp: -1 });
AdminActionLogSchema.index({ targetType: 1, targetId: 1, timestamp: -1 });

export const AdminActionLogModel = model<IAdminActionLog>(
  "AdminActionLog",
  AdminActionLogSchema,
);
