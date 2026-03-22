import { model, Schema } from "mongoose";

const EmailVerificationTokenSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "User",
      // index: true,
    },
    tokenHash: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      expires: 0,
    },
    consumedAt: {
      type: Date,
      default: null,
    },
    purpose: {
      type: String,
      enum: ["EMAIL_VERIFICATION", "ACCOUNT_UPDATE"],
      default: "EMAIL_VERIFICATION",
      index: true,
    },
    pendingName: {
      type: String,
      trim: true,
    },
    pendingEmail: {
      type: String,
      trim: true,
      lowercase: true,
    },
    pendingPhone: {
      type: String,
      trim: true,
    },
    pendingPasswordHash: {
      type: String,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

EmailVerificationTokenSchema.index({ userId: 1, consumedAt: 1 });

export const EmailVerificationTokenModel = model(
  "EmailVerificationToken",
  EmailVerificationTokenSchema,
);
