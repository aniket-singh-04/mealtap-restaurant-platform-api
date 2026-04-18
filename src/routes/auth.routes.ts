import { Router } from "express";
import rateLimit from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import { redisSendCommand } from "../config/redis";
import {
  register,
  login,
  authMe,
  logout,
  CreateNewUser,
  confirmPasswordChangeOtp,
  refresh,
  forgotPassword,
  requestEmailVerification,
  requestPasswordChangeOtp,
  resetPassword,
  confirmEmailVerification,
  verifyLoginOtp,
  verifyRegisterOtp,
} from "../controllers/auth.controller";
import { validate } from "../middlewares/validate";
import {
  confirmPasswordChangeSchema,
  forgotPasswordSchema,
  loginSchema,
  confirmEmailVerificationSchema,
  registerSchema,
  resetPasswordSchema,
  verifyOtpSchema,
} from "../validators/auth.validator";
import { createManagedUserSchema } from "../validators/user.validator";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";
import checkAuth from "../middlewares/auth";
import { protect } from "../middlewares/auth.middleware";
import { normalizeEmail } from "../utils/security";
import { verifyTurnstile } from "../middlewares/turnstile.middleware";
import { asyncHandler } from "../utils/asyncHandler";

const router = Router();

const buildIdentityRateLimitKey = (body: Record<string, unknown>, ip: string) => {
  const email =
    typeof body.email === "string" && body.email.trim()
      ? normalizeEmail(body.email)
      : "";
  const phone =
    typeof body.phone === "string" ? body.phone.replace(/\D/g, "") : "";

  return `${ip}:${email || phone || "anonymous"}`;
};

const authStartLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    buildIdentityRateLimitKey(req.body ?? {}, req.ip ?? "unknown"),
  ...(redisSendCommand
    ? {
        store: new RedisStore({
          sendCommand: redisSendCommand,
          prefix: "rl:auth-start:",
        }),
      }
    : {}),
});

const authOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    `${req.ip ?? "unknown"}:${String(req.body?.challengeId ?? "challenge")}`,
  ...(redisSendCommand
    ? {
        store: new RedisStore({
          sendCommand: redisSendCommand,
          prefix: "rl:auth-otp:",
        }),
      }
    : {}),
});

const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    `${req.ip ?? "unknown"}:${String(req.body?.userId ?? "reset")}`,
  ...(redisSendCommand
    ? {
        store: new RedisStore({
          sendCommand: redisSendCommand,
          prefix: "rl:auth-pwd:",
        }),
      }
    : {}),
});

router.post("/register", authStartLimiter, asyncHandler(verifyTurnstile), validate(registerSchema), register);
router.post("/register/verify-otp", authOtpLimiter, validate(verifyOtpSchema), verifyRegisterOtp);
router.post("/login", authStartLimiter, asyncHandler(verifyTurnstile), validate(loginSchema), login);
router.post("/login/verify-otp", authOtpLimiter, validate(verifyOtpSchema), verifyLoginOtp);
router.post("/forgot-password", authStartLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post("/reset-password", passwordResetLimiter, validate(resetPasswordSchema), resetPassword);
router.post("/refresh", refresh);
router.post("/logout",  logout);
router.post(
  "/createuser",
  checkAuth,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(createManagedUserSchema),
  CreateNewUser,
); 
router.get("/me", protect, authMe);
router.post("/verify-email/request", protect, requestEmailVerification);
router.post("/verify-email/confirm", validate(confirmEmailVerificationSchema), confirmEmailVerification);
router.post("/password-change/request-otp", protect, requestPasswordChangeOtp);
router.post(
  "/password-change/confirm",
  protect,
  validate(confirmPasswordChangeSchema),
  confirmPasswordChangeOtp,
);

export default router;
