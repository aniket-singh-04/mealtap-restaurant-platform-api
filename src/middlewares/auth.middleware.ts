import { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/AppError";
import { UserModel } from "../model/user.model";
import { verifyAccessToken } from "../services/auth-core.service";
import { UserStatus } from "../types/userType";

export const protect = async (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return next(new AppError("Unauthorized", 401));
    }

    const token = authHeader.split(" ")[1];

  // ✅ CRITICAL GUARD (THIS FIXES THE ERROR)
    if (!token) {
      return next(new AppError("Unauthorized", 401));
    }

    const payload = verifyAccessToken(token);

    const user = await UserModel.findById(payload.userId);
    if (
      !user ||
      !user.isActive ||
      user.status === UserStatus.DISABLED ||
      user.deletedAt ||
      user.blockedAt
    ) {
      return next(new AppError("Unauthorized", 401));
    }

    req.user = {
      _id: user._id,
      role: user.role,
      ...(user.restroId ? { restroId: user.restroId } : {}),
      ...(user.branchIds ? { branchIds: user.branchIds } : {}),
    };

    return next();
  } catch (error) {
    return next(error);
  }
};
