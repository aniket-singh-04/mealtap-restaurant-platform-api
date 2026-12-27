import type { Request, Response } from "express";
import {
  authMeService,
  confirmPasswordChangeOtpService,
  confirmEmailVerificationService,
  createUserService,
  loginService,
  logoutService,
  requestPasswordChangeOtpService,
  requestPasswordResetService,
  refreshSessionService,
  registerService,
  resetPasswordWithTokenService,
  verifyLoginOtpService,
  verifyRegistrationOtpService,
  requestEmailVerificationService,
} from "../services/auth-core.service";
import { asyncHandler } from "../utils/asyncHandler";
import { AppError } from "../utils/AppError";
import type { IUser } from "../types/userType";

type LoginBody = {
  email?: string;
  password: string;
  phone?: string;
};

type OtpBody = {
  challengeId: string;
  otp: string;
};

const refreshCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "strict" as const,
  signed: true,
};

/* =====================
   REGISTER
===================== */

export const register = asyncHandler(async (req, res: Response) => {
  const result = await registerService(req.body as IUser);

  res.status(201).json({
    success: true,
    message: result.message ?? "Verification code sent",
    data: result,
  });
});

export const verifyRegisterOtp = asyncHandler(async (req, res: Response) => {
  const { challengeId, otp } = req.body as OtpBody;
  const result = await verifyRegistrationOtpService(req, challengeId, otp);

  res.cookie("rid", result.refreshToken, {
    ...refreshCookieOptions,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  res.status(200).json({
    success: true,
    message: "Registration completed successfully",
    data: {
      accessToken: result.accessToken,
      user: result.user,
    },
  });
});

/* =====================
   LOGIN
===================== */

export const login = asyncHandler(async (req, res: Response) => {
  const { email, password, phone } = req.body as LoginBody;
  const result = await loginService(email, password, phone);

  res.status(202).json({
    success: true,
    message: result.message ?? "Verification code sent",
    data: result,
  });
});

export const verifyLoginOtp = asyncHandler(async (req, res: Response) => {
  const { challengeId, otp } = req.body as OtpBody;
  const result = await verifyLoginOtpService(req, challengeId, otp);

  res.cookie("rid", result.refreshToken, {
    ...refreshCookieOptions,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  res.status(200).json({
    success: true,
    message: "Login successful",
    data: {
      accessToken: result.accessToken,
      user: result.user,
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

  try {
    if (refreshToken) {
      await logoutService(refreshToken, true);
    } else if (authHeader) {
      await logoutService(authHeader.slice("Bearer ".length));
    }
  } finally {
    res.clearCookie("rid", refreshCookieOptions);
  }

  return res.status(200).json({
    success: true,
    message: "Logged out successfully",
  });
});



// Create user 
export const CreateNewUser = asyncHandler(async(req, res: Response) => {
  const result = await createUserService(req, req.body as IUser);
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

export const forgotPassword = asyncHandler(async (req: Request, res: Response) => {
  const result = await requestPasswordResetService(req.body);

  res.status(200).json({
    success: true,
    ...result,
  });
});

export const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  const result = await resetPasswordWithTokenService(req.body);

  res.status(200).json({
    success: true,
    ...result,
  });
});

export const requestPasswordChangeOtp = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user?._id) {
      throw new AppError("Unauthorized", 401);
    }

    const result = await requestPasswordChangeOtpService(req.user._id.toString());

    res.status(200).json({
      success: true,
      ...result,
    });
  },
);

export const confirmPasswordChangeOtp = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user?._id) {
      throw new AppError("Unauthorized", 401);
    }

    const result = await confirmPasswordChangeOtpService({
      userId: req.user._id.toString(),
      challengeId: req.body.challengeId,
      otp: req.body.otp,
      newPassword: req.body.newPassword,
    });

    res.status(200).json({
      success: true,
      ...result,
    });
  },
);
