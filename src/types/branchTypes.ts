import { Types } from "mongoose";


export interface IBranchOwner {
  ownerId: Types.ObjectId;   // Unique MongoDB ObjectId for the branch owner
  name?: string;             // Owner's name
  email?: string;            // Owner's email
  phone?: string;            // Owner's phone number
}
export interface IStaffId {
  staffId: Types.ObjectId;  // The unique MongoDB ObjectId for the staff member
  role?: string;            // Optional: role of the staff in the branch
  name?: string;            // Optional: staff name
  email?: string;           // Optional: staff email
}
export interface IBranch {

  restaurantId: Types.ObjectId;

  name: string;
  address: string;
  city: string;
  branchOwner?: IBranchOwner;
  branchStaffId?: IStaffId[];

  // geoLocation: {
  //   type: "Point";
  //   coordinates: [number, number]; // [longitude, latitude]
  // };

  status: BranchStatus;

  openingHours: {
    open: string; // "09:00"
    close: string; // "23:00"
  };

  createdAt: Date;
  updatedAt: Date;
}

export enum BranchStatus {
  OPEN = "OPEN",
  CLOSED = "CLOSED",
  DISABLED = "DISABLED",
}
