import mongoose, { type InferSchemaType, type Model } from "mongoose";
import { UserRole } from "../types/userType";

const { Schema, model, models } = mongoose;

const realtimeConnectionSchema = new Schema(
  {
    connectionId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    managementEndpoint: {
      type: String,
      required: true,
    },
    userId: {
      type: String,
      default: null,
      index: true,
    },
    role: {
      type: String,
      enum: Object.values(UserRole),
      default: null,
    },
    restaurantId: {
      type: String,
      default: null,
      index: true,
    },
    branchIds: {
      type: [String],
      default: [],
    },
    subscribedRestaurantIds: {
      type: [String],
      default: [],
      index: true,
    },
    subscribedBranchIds: {
      type: [String],
      default: [],
      index: true,
    },
    subscribedOrderIds: {
      type: [String],
      default: [],
      index: true,
    },
    connectedAt: {
      type: Date,
      default: Date.now,
    },
    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    strict: "throw",
  },
);

realtimeConnectionSchema.index({ userId: 1, lastSeenAt: 1 });
realtimeConnectionSchema.index({ restaurantId: 1, lastSeenAt: 1 });
realtimeConnectionSchema.index({ subscribedRestaurantIds: 1, lastSeenAt: 1 });
realtimeConnectionSchema.index({ subscribedBranchIds: 1, lastSeenAt: 1 });
realtimeConnectionSchema.index({ subscribedOrderIds: 1, lastSeenAt: 1 });

export type RealtimeConnectionRecord = InferSchemaType<
  typeof realtimeConnectionSchema
>;

const existingRealtimeConnectionModel = models.RealtimeConnection as
  | Model<RealtimeConnectionRecord>
  | undefined;

export const RealtimeConnectionModel =
  existingRealtimeConnectionModel ??
  model<RealtimeConnectionRecord>(
    "RealtimeConnection",
    realtimeConnectionSchema,
  );
