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
