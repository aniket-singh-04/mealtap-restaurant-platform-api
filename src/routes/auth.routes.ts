import { Router } from "express";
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

const router = Router();

router.post("/register", validate(registerSchema), register); // validation check baki hai register scema me
router.post("/register/verify-otp", validate(verifyOtpSchema), verifyRegisterOtp);
router.post("/login", validate(loginSchema), login);
router.post("/login/verify-otp", validate(verifyOtpSchema), verifyLoginOtp);
router.post("/forgot-password", validate(forgotPasswordSchema), forgotPassword);
router.post("/reset-password", validate(resetPasswordSchema), resetPassword);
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
