import { model, Schema } from "mongoose";

const sessionSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
      ref: "User",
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

sessionSchema.index({ userId: 1, revokedAt: 1 });

const Session = model("Session", sessionSchema);
export default Session;
