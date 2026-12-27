import { Types } from "mongoose";

export enum UserRole {
  ADMIN = "ADMIN",
  RESTRO_OWNER = "RESTRO_OWNER",
  BRANCH_OWNER = "BRANCH_OWNER",
  STAFF = "STAFF",
  CUSTOMER = "CUSTOMER",
}

export enum UserStatus {
  ACTIVE = "ACTIVE",
  INVITED = "INVITED",
  DISABLED = "DISABLED",
}

export enum Permission {
  CREATE_BRANCH_OWNER = "CREATE_BRANCH_OWNER",
  CREATE_STAFF = "CREATE_STAFF",
  CREATE_ORDER = "CREATE_ORDER",
  MODIFY_ORDER = "MODIFY_ORDER",
  CANCEL_ORDER = "CANCEL_ORDER",
  ADVANCE_ORDER_STATE = "ADVANCE_ORDER_STATE",
  VIEW_ORDERS = "VIEW_ORDERS",
  MANAGE_RESTRO = "MANAGE_RESTRO",
  MANAGE_BRANCH = "MANAGE_BRANCH",
  PROCESS_PAYMENT = "PROCESS_PAYMENT",
  MANAGE_USERS = "MANAGE_USERS",
  VIEW_ANALYTICS = "VIEW_ANALYTICS",
  CONFIRM_CASH_PAYMENT = "CONFIRM_CASH_PAYMENT",
}

export interface IUser {
  name: string;
  email: string;
  phone?: string;
  password: string;
  role: UserRole;
  status?: UserStatus;
  gstNumber?: string;
  restroId?: Types.ObjectId;
  branchIds?: Types.ObjectId[] | null;
  createdBy?: Types.ObjectId;
  isActive?: boolean;
  avatar?: {
    s3Key?: string;
    updatedAt?: Date | null;
  };
  emailVerifiedAt?: Date | null;
  lastLoginAt?: Date | null;
  deletedAt?: Date | null;
  deletedByAdminId?: Types.ObjectId | null;
  deletionReason?: string;
  blockedAt?: Date | null;
  blockedByAdminId?: Types.ObjectId | null;
  blockReason?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export const ROLE_LEVEL: Record<UserRole, number> = {
  [UserRole.CUSTOMER]: 10,
  [UserRole.STAFF]: 30,
  [UserRole.BRANCH_OWNER]: 50,
  [UserRole.RESTRO_OWNER]: 70,
  [UserRole.ADMIN]: 100,
};

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  [UserRole.ADMIN]: Object.values(Permission),
  [UserRole.RESTRO_OWNER]: [
    Permission.MANAGE_RESTRO,
    Permission.MANAGE_BRANCH,
    Permission.CREATE_BRANCH_OWNER,
    Permission.CREATE_STAFF,
    Permission.VIEW_ORDERS,
    Permission.ADVANCE_ORDER_STATE,
    Permission.VIEW_ANALYTICS,
    Permission.CONFIRM_CASH_PAYMENT,
  ],
  [UserRole.BRANCH_OWNER]: [
    Permission.MANAGE_BRANCH,
    Permission.CREATE_STAFF,
    Permission.VIEW_ORDERS,
    Permission.ADVANCE_ORDER_STATE,
    Permission.VIEW_ANALYTICS,
    Permission.CONFIRM_CASH_PAYMENT,
  ],
  [UserRole.STAFF]: [
    Permission.VIEW_ORDERS,
    Permission.ADVANCE_ORDER_STATE,
    Permission.CONFIRM_CASH_PAYMENT,
  ],
  [UserRole.CUSTOMER]: [
    Permission.CREATE_ORDER,
    Permission.MODIFY_ORDER,
    Permission.CANCEL_ORDER,
    Permission.VIEW_ORDERS,
    Permission.PROCESS_PAYMENT,
  ],
};

/*
3️⃣ Creation guard logic (IMPORTANT)
RESTRO_OWNER creating STAFF or BRANCH_OWNER
const creatorRole = req.user.role;
const targetRole = req.body.role;

const allowed =
  (creatorRole === UserRole.RESTRO_OWNER &&
    [UserRole.BRANCH_OWNER, UserRole.STAFF].includes(targetRole)) ||
  (creatorRole === UserRole.BRANCH_OWNER &&
    targetRole === UserRole.STAFF) ||
  creatorRole === UserRole.ADMIN;

if (!allowed) {
  throw new AppError("You are not allowed to create this user", 403);
}

4️⃣ Branch assignment rule (CRITICAL)

When RESTRO_OWNER creates STAFF, you MUST enforce:

if (targetRole === UserRole.STAFF && !req.body.branchId) {
  throw new AppError("branchId is required when creating staff", 400);
}


And validate ownership:

const branch = await BranchModel.findById(req.body.branchId);

if (!branch || branch.restroOwnerId !== req.user.id) {
  throw new AppError("Invalid branch selection", 403);
}




| Role         | Can Register   | Can Create Users                    | Can Login |
| ------------ | ------------   | ----------------                    | --------- |
| ADMIN        | ❌ (DB only)  | Everyone                             | ✅         |
| RESTRO_OWNER | ✅            | Branch Owners and respected staff    | ✅         | 
| BRANCH_OWNER | ❌            | Staff                                | ✅         |
| STAFF        | ❌            | ❌                                   | ✅         |
| CUSTOMER     | ✅            | ❌                                   | ✅         |


*/
