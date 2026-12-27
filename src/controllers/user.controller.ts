import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import {
  createUserAvatarUploadUrlService,
  listManagedUsersByRestaurantService,
  saveUserAvatarService,
  updateOwnAccountService,
  updateManagedUserService,
  type UpdateOwnAccountPayload,
  type UpdateManagedUserPayload,
} from "../services/user.service";

export const getUsersByRestaurant = asyncHandler(
  async (
    req: Request<{}, {}, {}, { restaurantId?: string }>,
    res: Response,
  ) => {
    const restaurantId =
      typeof req.query.restaurantId === "string" && req.query.restaurantId.trim()
        ? req.query.restaurantId.trim()
        : undefined;

    const users = await listManagedUsersByRestaurantService(req, restaurantId);

    res.status(200).json({
      success: true,
      count: users.length,
      data: users,
    });
  },
);

export const updateUserById = asyncHandler(
  async (
    req: Request<{ userId: string }, {}, UpdateManagedUserPayload>,
    res: Response,
  ) => {
    const user = await updateManagedUserService(req, req.params.userId, req.body);

    res.status(200).json({
      success: true,
      data: user,
    });
  },
);

export const updateOwnAccount = asyncHandler(
  async (
    req: Request<{}, {}, UpdateOwnAccountPayload>,
    res: Response,
  ) => {
    const result = await updateOwnAccountService(req, req.body);

    res.status(200).json({
      success: true,
      message: result.message,
      verificationRequired: result.verificationRequired,
      ...(result.targetEmail ? { targetEmail: result.targetEmail } : {}),
      data: result.user,
    });
  },
);

export const createOwnAvatarUploadUrl = asyncHandler(
  async (
    req: Request<{}, {}, { fileName: string; contentType: string }>,
    res: Response,
  ) => {
    const data = await createUserAvatarUploadUrlService(req, req.body);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const saveOwnAvatar = asyncHandler(
  async (req: Request<{}, {}, { s3Key: string }>, res: Response) => {
    const data = await saveUserAvatarService(req, req.body);

    res.status(200).json({
      success: true,
      message: "Profile image updated successfully.",
      data,
    });
  },
);
