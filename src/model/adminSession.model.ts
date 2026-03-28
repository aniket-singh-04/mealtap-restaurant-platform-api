import { model, Schema } from "mongoose";

const adminSessionSchema = new Schema(
  {
    adminId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
      ref: "Admin",
    },
    refreshTokenHash: {
      type: String,
      required: true,
    },
    jti: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userAgentHash: {
      type: String,
    },
    ipHash: {
      type: String,
    },
    expiresAt: {
      type: Date,
      required: true,
      expires: 0,
    },
    rotatedAt: {
      type: Date,
    },
    revokedAt: {
      type: Date,
      default: null,
      index: true,
    },
  },
  {
    timestamps: true,
    strict: "throw",
    versionKey: false,
  },
);

adminSessionSchema.index({ adminId: 1, revokedAt: 1 });

export const AdminSessionModel = model("AdminSession", adminSessionSchema);
