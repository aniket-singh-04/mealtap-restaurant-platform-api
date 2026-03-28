import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import {
  listAdminUsersService,
  softDeleteAdminUserService,
  updateAdminUserStatusService,
} from "../../services/admin/users.service";

export const listAdminUsers = asyncHandler(async (req: Request, res: Response) => {
  const data = await listAdminUsersService(req.query as Record<string, string>);

  res.status(200).json({
    success: true,
    data,
  });
});

export const updateAdminUserStatus = asyncHandler(
  async (req: Request<{ userId: string }>, res: Response) => {
    const data = await updateAdminUserStatusService(req, req.params.userId, req.body);

    res.status(200).json({
      success: true,
      message: req.body.action === "BLOCK" ? "User blocked" : "User unblocked",
      data,
    });
  },
);

export const softDeleteAdminUser = asyncHandler(
  async (req: Request<{ userId: string }>, res: Response) => {
    const data = await softDeleteAdminUserService(req, req.params.userId, req.body);

    res.status(200).json({
      success: true,
      message: "User deleted",
      data,
    });
  },
);
