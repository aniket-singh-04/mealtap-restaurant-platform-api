import { Types } from "mongoose";

export interface IBranchOwner {
  ownerId: Types.ObjectId;
  name?: string;
  email?: string;
  phone?: string;
}

export interface IStaffId {
  staffId: Types.ObjectId;
  role?: string;
  name?: string;
  email?: string;
}

export interface IBranch {
  restaurantId: Types.ObjectId;
  code?: string;
  timezone?: string;
  name: string;
  address: string;
  city: string;
  branchOwner?: IBranchOwner;
  branchStaffId?: IStaffId[];
  ownerUserIds?: Types.ObjectId[];
  staffUserIds?: Types.ObjectId[];
  paymentConfig?: {
    acceptCash?: boolean;
    advancePercentBps?: number;
  };
  status: BranchStatus;
  openingHours: {
    open: string;
    close: string;
  };
  tableCount: number;
  maxTableCount?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export enum BranchStatus {
  OPEN = "OPEN",
  CLOSED = "CLOSED",
  DISABLED = "DISABLED",
}
