import { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/AppError";
import Session from "../model/session.model";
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

    if (!token) {
      return next(new AppError("Unauthorized", 401));
    }

    const payload = verifyAccessToken(token);

    const session = await Session.findById(payload.sessionId)
      .select("revokedAt expiresAt")
      .lean();
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      return next(new AppError("Unauthorized", 401));
    }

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
