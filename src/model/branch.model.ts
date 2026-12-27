import { model, Schema } from "mongoose";
import { BranchStatus, IBranch, IBranchOwner, IStaffId } from "../types/branchTypes";


const StaffIdSchema = new Schema<IStaffId>(
  {
    staffId: { type: Schema.Types.ObjectId, required: true, ref: "User" },
    role: { type: String },
    name: { type: String },
    email: { type: String, lowercase: true, trim: true },
  },
  { _id: false } // prevent creating extra _id for subdocuments
);

const BranchOwnerSchema = new Schema<IBranchOwner>(
  {
    ownerId: { type: Schema.Types.ObjectId, required: true, ref: "User" },
    name: { type: String, trim: true },
    email: { type: String, lowercase: true, trim: true },
    phone: { type: String },
  },
  { _id: false }
);

const BranchSchema = new Schema<IBranch>(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Restaurant",
    },
    code: {
      type: String,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    address: {
      type: String,
      required: true,
      trim: true,
    },
    city: {
      type: String,
      required: true,
      trim: true,
    },
    timezone: {
      type: String,
      default: "Asia/Kolkata",
    },
    branchOwner: BranchOwnerSchema,
    branchStaffId: [StaffIdSchema],
    ownerUserIds: [
      {
        type: Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
    ],
    staffUserIds: [
      {
        type: Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
    ],
    paymentConfig: {
      acceptCash: {
        type: Boolean,
        default: true,
      },
      advancePercentBps: {
        type: Number,
        default: 5000,
      },
    },
    
    // geoLocation: {
    //   type: { type: String, enum: ["Point"], required: true },
    //   coordinates: { type: [Number], required: true }, // [lng, lat]
    // },
    status: {
      type: String,
      enum: Object.values(BranchStatus),
      default: BranchStatus.OPEN,
    },
    openingHours: {
      open: { type: String, required: true }, // "HH:mm"
      close: { type: String, required: true }, // "HH:mm"
    },
    tableCount:{
      type : Number,
      default: 1
    },
    maxTableCount: {
      type: Number,
      min: 1,
      default: 1,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

BranchSchema.index({ restaurantId: 1, code: 1 }, { unique: true, sparse: true });
BranchSchema.index({ restaurantId: 1, status: 1 });

/**
 * GEO INDEX (MANDATORY FOR LOCATION SEARCH)
 */
// BranchSchema.index({ geoLocation: "2dsphere" });

/**
 * Model Export
 * Collection name: branches
 */
export const BranchModel = model<IBranch>("Branch", BranchSchema);
