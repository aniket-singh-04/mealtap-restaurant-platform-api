import type { Types } from "mongoose";
import type { AdminRole } from "./admin.types";
import type { UserRole } from "./userType";

declare global {
  namespace Express {
    interface AuthUser {
      _id: Types.ObjectId;
      role: UserRole;
      restroId?: Types.ObjectId;
      branchIds?: Types.ObjectId[] | null;
      name?: string;
      email?: string;
      phone?: string;
      status?: string;
    }
    interface Request {
      user?: AuthUser;
      admin?: {
        _id: Types.ObjectId;
        email: string;
        role: AdminRole;
        isActive: boolean;
      };
      requestId?: string;
      csrfToken?: string;
      rawBody?: string;
    }
    interface Application {
      socketServer?: {
        emitToBranch: (branchId: string, event: string, payload: unknown) => void;
        emitToRestaurant: (restaurantId: string, event: string, payload: unknown) => void;
        emitToOrder: (orderId: string, event: string, payload: unknown) => void;
        emitToUser: (userId: string, event: string, payload: unknown) => void;
      };
    }
  }
}




// declare global → tells TypeScript you’re adding to global types
// namespace Express → extends the Express module
// interface Request → adds your custom property user
// user?: Document & { [key: string]: any } → type of your user
// Document = Mongoose document (has _id, save(), etc.)
// { [key: string]: any } = any additional fields (you can refine this with your exact UserType)
