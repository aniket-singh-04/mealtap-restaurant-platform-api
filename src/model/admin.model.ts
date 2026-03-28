import { model, Schema } from "mongoose";
import { AdminRole, IAdmin } from "../types/admin.types";

const AdminSchema = new Schema<IAdmin>(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      unique: true,
      index: true,
    },
    password: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: Object.values(AdminRole),
      default: AdminRole.SUPER_ADMIN,
      required: true,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    passwordChangedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export const AdminModel = model<IAdmin>("Admin", AdminSchema);
