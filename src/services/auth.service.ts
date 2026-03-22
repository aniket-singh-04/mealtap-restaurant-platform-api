import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { UserModel } from "../model/user.model";
import { IUser, UserRole } from "../types/userType";
import { AppError } from "../utils/AppError";
import { ENV } from "../config/env";
import Session from "../model/session.model";
import { Request } from "express";
import { createManagedUserService } from "./user.service";

export const generateToken = (payload: {
  userId: string;
  sessionId: string;
}) => {
  return jwt.sign(payload, process.env.JWT_SECRET as string, {
    expiresIn: "7d",
    issuer: "your-app-name",
  });
};

export const verifyToken = (token: string) => {
  const userData = jwt.verify(token, ENV.JWT_SECRET!) as {
    userId: string;
    sessionId: string;
  };
  return userData;
}

/* =====================
   REGISTER
===================== */


export const registerService = async (payload: IUser) => {
  const { email, password, role } = payload;

  const existingUser = await UserModel.findOne({ email });
  if (existingUser) {
    throw new AppError("Email already registered", 400);
  }

  // 2️⃣ Only CUSTOMER and RESTRO_OWNER can self-register
  if (role !== UserRole.CUSTOMER && role !== UserRole.RESTRO_OWNER) {
    throw new AppError(
      "Only customers and restaurant owners can self-register",
      403
    );
  }

  const hashedPassword = await bcrypt.hash(password, 12);

  const user = await UserModel.create({
    ...payload,
    password: hashedPassword,
    isActive: true,
  });


  // 5️⃣ Return user info + token
  return {
    user: {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
  };
};

/* =====================
   LOGIN
===================== */

export const loginService = async (
  email: string | undefined,
  password: string,
  phone: string | undefined,
) => {
  // Build query dynamically
  const query: Partial<{ email: string; phone: string }> = {};

  if (email && email.trim() !== "") {
    query.email = email;
  }

  if (phone && phone.trim() !== "") {
    query.phone = phone;
  }

  // Ensure at least one field exists
  if (!query.email && !query.phone) {
    throw new AppError("Email or phone is required", 400);
  }

  // Find user
  const user = await UserModel.findOne(query).select("+password");
  if (!user) {
    throw new AppError("Invalid email/phone or password", 401);
  }

  if (!user.isActive) {
    throw new AppError("Account is deactivated", 403);
  }

  const isMatch = await bcrypt.compare(password, user.password);
  if (!isMatch) {
    throw new AppError("Invalid email/phone or password", 401);
  }

  // Limit user to 2 active sessions
  const sessionsCount = await Session.countDocuments({
    userId: user._id,
  });

  if (sessionsCount >= 2) {
    await Session.findOneAndDelete(
      { userId: user._id },
      { sort: { createdAt: 1 } } // delete oldest session
    );
  }

  const newSession = await Session.create({ userId: user._id });

  user.lastLoginAt = new Date();
  await user.save();

  return {
    user,
    sessionId: newSession._id,
  };
};



export const authMeService = async (token: string) => {
  try {
    const decoded = jwt.verify(token, ENV.JWT_SECRET!) as {
      userId: string;
      sessionId: string;
    };

    const user = await UserModel.findById(decoded.userId).select("-password").populate({ path: 'branchIds', select: 'name _id' });
    if (!user) {
      throw new Error("User not found");
    }

    return user;

  } catch (error) {
    throw new Error("Unauthorized");
  }
};


export const logoutService = async (token: string) => {
  try {
    const decoded = verifyToken(token);

    const user = await UserModel.findById(decoded.userId).select("-password");
    if (!user) {
      throw new Error("User not found");
    }

    await Session.findByIdAndDelete(decoded.sessionId);

    return { message: "Logged out successfully" };
  } catch (error) {
    throw new Error("Unauthorized");
  }
};


export const createUserService = async (req: Request, payload: IUser) => {
  if (payload.role !== UserRole.BRANCH_OWNER && payload.role !== UserRole.STAFF) {
    throw new AppError("Only branch owners and staff can be created here", 400);
  }

  const createPayload = {
    name: payload.name,
    email: payload.email,
    phone: payload.phone,
    password: payload.password,
    role: payload.role,
  } as const;

  return createManagedUserService(req, {
    ...createPayload,
    ...(payload.branchIds ? { branchIds: payload.branchIds.map((branchId) => branchId.toString()) } : {}),
    ...(payload.restroId ? { restroId: payload.restroId.toString() } : {}),
    ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    phone: payload.phone || "", // <--- default to empty string if undefined
  });

  // return createManagedUserService(req, {
  //     ...createPayload,
  //     ...(payload.branchIds ? { branchIds: payload.branchIds.map((branchId) => branchId.toString()) } : {}),
  //     ...(payload.restroId ? { restroId: payload.restroId.toString() } : {}),
  //     ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
  //   });
};


export * from "./auth-core.service";
