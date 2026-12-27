import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { AppError } from "../../utils/AppError";
import {
  adminLoginService,
  adminLogoutService,
  adminMeService,
  adminRefreshSessionService,
} from "../../services/admin/auth.service";

const refreshCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  signed: true,
  path: "/",
};

const ADMIN_REFRESH_COOKIE = "arid";
const adminRefreshMaxAge = 7 * 24 * 60 * 60 * 1000;

export const adminLogin = asyncHandler(async (req: Request, res: Response) => {
  const result = await adminLoginService(req, req.body);

  res.cookie(ADMIN_REFRESH_COOKIE, result.refreshToken, {
    ...refreshCookieOptions,
    maxAge: adminRefreshMaxAge,
  });

  res.status(200).json({
    success: true,
    message: "Login successful",
    data: {
      accessToken: result.accessToken,
      admin: result.admin,
    },
  });
});

export const adminRefresh = asyncHandler(async (req: Request, res: Response) => {
  const refreshToken = req.signedCookies?.[ADMIN_REFRESH_COOKIE];
  if (!refreshToken) {
    throw new AppError("Refresh token missing", 401);
  }

  const result = await adminRefreshSessionService(req, refreshToken);

  res.cookie(ADMIN_REFRESH_COOKIE, result.refreshToken, {
    ...refreshCookieOptions,
    maxAge: adminRefreshMaxAge,
  });

  res.status(200).json({
    success: true,
    data: {
      accessToken: result.accessToken,
      admin: result.admin,
    },
  });
});

export const adminMe = asyncHandler(async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    throw new AppError("Unauthorized", 401);
  }

  const admin = await adminMeService(authHeader.slice("Bearer ".length));

  res.status(200).json({
    success: true,
    data: admin,
  });
});

export const adminLogout = asyncHandler(async (req: Request, res: Response) => {
  const refreshToken = req.signedCookies?.[ADMIN_REFRESH_COOKIE];
  const authHeader = req.headers.authorization;

  if (!refreshToken && !authHeader?.startsWith("Bearer ")) {
    throw new AppError("No active session found", 401);
  }

  try {
    if (refreshToken) {
      await adminLogoutService(req, refreshToken, true);
    } else if (authHeader) {
      await adminLogoutService(req, authHeader.slice("Bearer ".length));
    }
  } finally {
    res.clearCookie(ADMIN_REFRESH_COOKIE, refreshCookieOptions);
  }

  res.status(200).json({
    success: true,
    message: "Logged out successfully",
  });
});
