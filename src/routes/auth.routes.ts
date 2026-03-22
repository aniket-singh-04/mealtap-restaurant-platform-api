import { Router } from "express";
import {
  register,
  login,
  authMe,
  logout,
  CreateNewUser,
  refresh,
  requestEmailVerification,
  confirmEmailVerification,
} from "../controllers/auth.controller";
import { validate } from "../middlewares/validate";
import {
  registerSchema,
  loginSchema,
  confirmEmailVerificationSchema,
} from "../validators/auth.validator";
import { createManagedUserSchema } from "../validators/user.validator";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";
import checkAuth from "../middlewares/auth";
import { protect } from "../middlewares/auth.middleware";

const router = Router();

router.post("/register", validate(registerSchema), register); // validation check baki hai register scema me
router.post("/login", validate(loginSchema), login);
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

export default router;
