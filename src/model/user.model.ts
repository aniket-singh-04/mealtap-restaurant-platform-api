import { model, Schema, Types } from "mongoose";
import { IUser, UserRole, UserStatus } from "../types/userType";

export type UserType = IUser & { _id: Types.ObjectId };

const UserAvatarSchema = new Schema(
  {
    s3Key: {
      type: String,
      trim: true,
    },
    updatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    _id: false,
  },
);

const UserSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
    },

    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },

    phone: {
      type: String,
    },

    password: {
      type: String,
      required: true,
      select: false, // 🔒 never return password by default
    },

    role: {
      type: String,
      enum: Object.values(UserRole),
      required: true,
      index: true,
    },

    status: {
      type: String,
      enum: Object.values(UserStatus),
      default: UserStatus.ACTIVE,
      index: true,
    },

    gstNumber: {
      type: String,
    },

    restroId: {
      type: Types.ObjectId,
      ref: "Restaurant",
      index: true,
    },

    branchIds: [
      {
        type: Types.ObjectId,
        ref: "Branch",
        index: true,
      },
    ],

    createdBy: {
      type: Types.ObjectId,
      ref: "User",
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    avatar: {
      type: UserAvatarSchema,
      default: () => ({
        s3Key: "",
        updatedAt: null,
      }),
    },

    emailVerifiedAt: {
      type: Date,
      default: null,
    },

    lastLoginAt: {
      type: Date,
    },

    deletedAt: {
      type: Date,
      default: null,
      index: true,
    },

    deletedByAdminId: {
      type: Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    deletionReason: {
      type: String,
      trim: true,
    },

    blockedAt: {
      type: Date,
      default: null,
      index: true,
    },

    blockedByAdminId: {
      type: Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    blockReason: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

UserSchema.index(
  { email: 1 },
  { unique: true }
);

UserSchema.index({ role: 1, restroId: 1 });
UserSchema.index({ role: 1, branchIds: 1 });
UserSchema.index({ deletedAt: 1, isActive: 1 });

export const UserModel = model<IUser>("User", UserSchema);
