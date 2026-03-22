import type { Request, Response } from "express";
import {
  authMeService,
  confirmEmailVerificationService,
  createUserService,
  loginService,
  logoutService,
  refreshSessionService,
  registerService,
  requestEmailVerificationService,
} from "../services/auth-core.service";
import { asyncHandler } from "../utils/asyncHandler";
import { AppError } from "../utils/AppError";

const refreshCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  signed: true,
};

/* =====================
   REGISTER
===================== */

export const register = asyncHandler(async (req, res: Response) => {
  const result = await registerService(req.body);

  res.status(201).json({
    success: true,
    message: "Registration successful",
    data: result,
  });
});

/* =====================
   LOGIN
===================== */

export const login = asyncHandler(async (req, res: Response) => {
  const { email, password, phone } = req.body;
  const { user, accessToken, refreshToken } = await loginService(req, email, password, phone);

  res.cookie("rid", refreshToken, { ...refreshCookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000, });

  res.status(200).json({
    success: true,
    message: "Login successful",
    data: {
      accessToken,
      user,
    },
  });
});

export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const refreshToken = req.signedCookies?.rid;
  if (!refreshToken) {
    throw new AppError("Refresh token missing", 401);
  }

  const result = await refreshSessionService(refreshToken);
  res.cookie("rid", result.refreshToken, { ...refreshCookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000, });

  res.status(200).json({
    success: true,
    data: {
      accessToken: result.accessToken,
      user: result.user,
    },
  });
});


/* =====================
   AUTH-ME
===================== */

export const authMe = asyncHandler(async (req, res: Response) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    throw new AppError("Unauthorized", 401);
  }
  const user = await authMeService(authHeader.slice("Bearer ".length));

  return res.status(200).json({
    success: true,
    user,
  });
});

// logout 
export const logout = asyncHandler(async (req, res: Response) => {
  const refreshToken = req.signedCookies?.rid;
  const authHeader = req.headers.authorization;

  if (!refreshToken && !authHeader?.startsWith("Bearer ")) {
    throw new AppError("No active session found", 401);
  }

  if (refreshToken) {
    await logoutService(refreshToken, true);
  } else if (authHeader) {
    await logoutService(authHeader.slice("Bearer ".length));
  }

  res.clearCookie("rid", refreshCookieOptions);

  return res.status(200).json({
    success: true,
    message: "Logged out successfully",
  });
});



// Create user 
export const CreateNewUser = asyncHandler(async(req, res: Response) => {
  const result = await createUserService(req, req.body);
   res.status(201).json({
    success: true,
    message: "Registration successful",
    data: result,
  });
});

export const requestEmailVerification = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user?._id) {
      throw new AppError("Unauthorized", 401);
    }

    const result = await requestEmailVerificationService(req.user._id.toString());

    res.status(200).json({
      success: true,
      ...result,
    });
  },
);

export const confirmEmailVerification = asyncHandler(
  async (req: Request, res: Response) => {
    const { userId, token } = req.body;
    const result = await confirmEmailVerificationService(userId, token);

    res.status(200).json({
      success: true,
      ...result,
    });
  },
);
