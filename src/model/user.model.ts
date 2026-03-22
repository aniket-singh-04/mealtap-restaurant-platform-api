import { model, Schema, Types } from "mongoose";
import { IUser, UserRole, UserStatus } from "../types/userType";

export type UserType = IUser & { _id: Types.ObjectId };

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
      unique: true,
      lowercase: true,
      trim: true,
      // index: true,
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

    emailVerifiedAt: {
      type: Date,
      default: null,
    },

    lastLoginAt: {
      type: Date,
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

export const UserModel = model<IUser>("User", UserSchema);

// import { Schema, model } from "mongoose";
// import { IUser } from "../types/userType";

// /* ==========================
//    USER SCHEMA
// ========================== */

// const UserSchema = new Schema<IUser>(
//   {
//     username: {
//       type: String,
//       required: true,
//       trim: true,
//     },

//     email: {
//       type: String,
//       required: true,
//       lowercase: true,
//       // trim: true,
//       unique: true,
//       index: true,
//     },

//     phoneNumber: {
//       type: String,
//       required: true,
//       // unique: true,
//       index: true,
//     },

//     role: {
//       type: String,
//       enum: ["ADMIN", "SYSTEM", "CUSTOMER"],
//       // default: "CUSTOMER",
//       required: true,
//       index: true,
//     },

//     restaurantId: {
//       type: Schema.Types.ObjectId,
//       ref: "Restaurant",
//       index: true,
//       required: function () {
//         return this.role === "ADMIN";
//       },
//     },
//   },
//   {
//     timestamps: true,
//     versionKey: false,
//   }
// );
// // /**
// //  * Indexes for fast lookup
// //  * (login + admin queries)
// //  */
// // UserSchema.index({ email: 1 });
// // UserSchema.index({ phoneNumber: 1 });

// export const UserModel = model<IUser>("User", UserSchema);

// /* ==========================
//    AUTH SCHEMA
// ========================== */

// const UserAuthSchema = new Schema(
//   {
//     userId: {
//       type: Schema.Types.ObjectId,
//       ref: "User",
//       required: true,
//       unique: true,
//     },

//     passwordHash: {
//       type: String,
//       required: true,
//     },
//   },
//   {
//     timestamps: false,
//     versionKey: false,
//   }
// );

// export const UserAuthModel = model("UserAuth", UserAuthSchema);
