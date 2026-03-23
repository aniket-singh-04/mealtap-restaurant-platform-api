import { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/AppError";
import { UserModel } from "../model/user.model";
import { verifyAccessToken } from "../services/auth-core.service";

export const protect = async (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer")) {
    throw new AppError("Unauthorized", 401);
  }

  const token = authHeader.split(" ")[1];

  // ✅ CRITICAL GUARD (THIS FIXES THE ERROR)
  if (!token) {
    throw new AppError("Unauthorized", 401);
  }

  const payload = verifyAccessToken(token);

  const user = await UserModel.findById(payload.userId);
  if (!user) {
    throw new AppError("User no longer exists", 401);
  }

  req.user = {
    _id: user._id,
    role: user.role,
    ...(user.restroId ? { restroId: user.restroId } : {}),
    ...(user.branchIds ? { branchIds: user.branchIds } : {}),
  };

  next();
};
