import { Types } from "mongoose";

export enum AdminRole {
  SUPER_ADMIN = "SUPER_ADMIN",
}

export enum AdminActionStatus {
  SUCCESS = "SUCCESS",
  FAILED = "FAILED",
  BLOCKED = "BLOCKED",
}

export enum AdminActionType {
  LOGIN_SUCCESS = "LOGIN_SUCCESS",
  LOGIN_FAILURE = "LOGIN_FAILURE",
  ACCESS_DENIED = "ACCESS_DENIED",
  LOGOUT = "LOGOUT",
  TOKEN_REFRESH = "TOKEN_REFRESH",
  USER_BLOCK = "USER_BLOCK",
  USER_UNBLOCK = "USER_UNBLOCK",
  USER_SOFT_DELETE = "USER_SOFT_DELETE",
  RESTAURANT_APPROVE = "RESTAURANT_APPROVE",
  RESTAURANT_REJECT = "RESTAURANT_REJECT",
  RESTAURANT_SUSPEND = "RESTAURANT_SUSPEND",
  RESTAURANT_UNSUSPEND = "RESTAURANT_UNSUSPEND",
  ORDER_EXCEPTION_CANCEL = "ORDER_EXCEPTION_CANCEL",
  PAYMENT_MANUAL_REFUND = "PAYMENT_MANUAL_REFUND",
  SUBSCRIPTION_OVERRIDE = "SUBSCRIPTION_OVERRIDE",
}

export type AdminActionTargetType =
  | "AUTH"
  | "USER"
  | "RESTAURANT"
  | "ORDER"
  | "PAYMENT"
  | "SUBSCRIPTION"
  | "AUDIT";

export interface IAdmin {
  email: string;
  password: string;
  role: AdminRole;
  isActive?: boolean;
  lastLoginAt?: Date | null;
  passwordChangedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IAdminActionLog {
  adminId?: Types.ObjectId | null;
  actionType: AdminActionType;
  targetType: AdminActionTargetType;
  targetId?: string | null;
  status: AdminActionStatus;
  timestamp?: Date;
  metadata?: Record<string, unknown>;
  requestId?: string;
  ipHash?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface PlatformAdminUser {
  id: string;
  email: string;
  role: AdminRole;
  isActive: boolean;
  lastLoginAt: Date | null;
}

export interface AdminListQuery {
  page?: number;
  limit?: number;
  search?: string;
}

export interface PaginatedAdminResponse<T> {
  items: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
