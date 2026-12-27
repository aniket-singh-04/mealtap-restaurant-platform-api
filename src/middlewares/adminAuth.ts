import type { NextFunction, Request, Response } from "express";
import { AdminModel } from "../model/admin.model";
import { AdminSessionModel } from "../model/adminSession.model";
import { AdminActionStatus, AdminActionType, AdminRole } from "../types/admin.types";
import { AppError } from "../utils/AppError";
import { verifyAdminAccessToken } from "../services/admin/auth.service";
import { recordAdminActionService } from "../services/admin/audit.service";

export const isAdmin = async (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader?.startsWith("Bearer ")) {
      return next(new AppError("Unauthorized", 401));
    }

    const token = authHeader.slice("Bearer ".length);
    if (!token) {
      return next(new AppError("Unauthorized", 401));
    }

    const payload = verifyAdminAccessToken(token);
    const session = await AdminSessionModel.findById(payload.sessionId)
      .select("revokedAt expiresAt")
      .lean();
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      return next(new AppError("Unauthorized", 401));
    }

    const admin = await AdminModel.findById(payload.adminId);

    if (!admin || !admin.isActive) {
      return next(new AppError("Unauthorized", 401));
    }

    req.admin = {
      _id: admin._id,
      email: admin.email,
      role: admin.role,
      isActive: admin.isActive ?? true,
    };

    return next();
  } catch (error) {
    return next(error);
  }
};

export const isSuperAdmin = async (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.admin) {
      throw new AppError("Unauthorized", 401);
    }

    if (req.admin.role !== AdminRole.SUPER_ADMIN) {
      await recordAdminActionService(req, {
        adminId: req.admin._id.toString(),
        actionType: AdminActionType.ACCESS_DENIED,
        targetType: "AUTH",
        targetId: req.admin._id.toString(),
        status: AdminActionStatus.BLOCKED,
        metadata: {
          reason: "Non-super-admin attempted to access super-admin route",
        },
      });
      throw new AppError("Forbidden", 403);
    }

    return next();
  } catch (error) {
    return next(error);
  }
};
