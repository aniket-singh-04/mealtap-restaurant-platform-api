import { Schema, model } from "mongoose";
import { UserRole } from "../types/userType";

const OtpChallengeSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },
    purpose: {
      type: String,
      enum: ["REGISTER", "LOGIN", "PASSWORD_CHANGE"],
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    codeHash: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      expires: 0,
      index: true,
    },
    consumedAt: {
      type: Date,
      default: null,
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 5,
    },
    pendingUser: {
      name: {
        type: String,
        trim: true,
      },
      email: {
        type: String,
        trim: true,
        lowercase: true,
      },
      phone: {
        type: String,
        trim: true,
      },
      passwordHash: {
        type: String,
      },
      role: {
        type: String,
        enum: Object.values(UserRole),
      },
      gstNumber: {
        type: String,
        trim: true,
      },
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

OtpChallengeSchema.index({ email: 1, purpose: 1, consumedAt: 1 });

export const OtpChallengeModel = model("OtpChallenge", OtpChallengeSchema);
