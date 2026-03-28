import { NextFunction, Request, Response } from "express";
import { UserModel } from "../model/user.model";
import { verifyAccessToken } from "../services/auth-core.service";
import { AppError } from "../utils/AppError";
export default async function checkAuth(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      return next(new AppError("Unauthorized", 401));
    }
    const { userId } = verifyAccessToken(authHeader.slice("Bearer ".length));

    const user = await UserModel.findOne({ _id: userId }).lean();
    if (!user || user.deletedAt || user.blockedAt) {
      return next(new AppError("Unauthorized", 401));
    }

    req.user = user;

    next();
  } catch (err) {
    next(err);
  }
}
