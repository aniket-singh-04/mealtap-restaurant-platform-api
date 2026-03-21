import { Types } from "mongoose";

export interface IUser {

  name: string;
  email: string;
  phone: string;

  password: string;
  role: UserRole;
  gstNumber?: string;

  // Multi-tenant ownership
  restroId?: Types.ObjectId;   // RESTRO_OWNER, BRANCH_OWNER, STAFF
  branchIds?: Types.ObjectId[] | null;   // BRANCH_OWNER, STAFF

  // Audit & control
  createdBy?: Types.ObjectId;  // ADMIN / RESTRO_OWNER / BRANCH_OWNER
  isActive?: boolean;

  lastLoginAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}



export enum UserRole {
  ADMIN = "ADMIN",
  RESTRO_OWNER = "RESTRO_OWNER",
  BRANCH_OWNER = "BRANCH_OWNER",
  STAFF = "STAFF",
  CUSTOMER = "CUSTOMER",
}
export enum Permission {
  // Auth & Users
  CREATE_BRANCH_OWNER = "CREATE_BRANCH_OWNER",
  CREATE_STAFF = "CREATE_STAFF",

  // Orders
  CREATE_ORDER = "CREATE_ORDER",
  MODIFY_ORDER = "MODIFY_ORDER",
  CANCEL_ORDER = "CANCEL_ORDER",
  ADVANCE_ORDER_STATE = "ADVANCE_ORDER_STATE",
  VIEW_ORDERS = "VIEW_ORDERS",

  // Restaurant / Branch
  MANAGE_RESTRO = "MANAGE_RESTRO",
  MANAGE_BRANCH = "MANAGE_BRANCH",

  // Payments
  PROCESS_PAYMENT = "PROCESS_PAYMENT",

  // System
  MANAGE_USERS = "MANAGE_USERS",
}
export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  [UserRole.ADMIN]: Object.values(Permission),

  [UserRole.RESTRO_OWNER]: [
    Permission.MANAGE_RESTRO,
    Permission.MANAGE_BRANCH,
    Permission.CREATE_BRANCH_OWNER,
    Permission.CREATE_STAFF,
    Permission.VIEW_ORDERS,
    Permission.ADVANCE_ORDER_STATE,
  ],

  [UserRole.BRANCH_OWNER]: [
    Permission.MANAGE_BRANCH,
    Permission.CREATE_STAFF,
    Permission.VIEW_ORDERS,
    Permission.ADVANCE_ORDER_STATE,
  ],

  [UserRole.STAFF]: [
    Permission.VIEW_ORDERS,
    Permission.ADVANCE_ORDER_STATE,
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