import { NextFunction, Request, Response } from "express";
import { UserModel } from "../model/user.model";
import { verifyToken } from "../services/auth.service";
export default async function checkAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const sid = req.signedCookies?.sid;
    if (!sid) {
      return res.status(401).json({ message: "Unauthorized: No session" });
    }
    const { userId } = verifyToken(sid);

    const user = await UserModel.findOne({ _id: userId }).lean();
    if (!user) {
      return res.status(401).json({ message: "Unauthorized: Invalid session" });
    }

    req.user = user;

    next();
  } catch (err) {
    next(err);
  }
}
