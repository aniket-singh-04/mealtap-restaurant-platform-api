import { Router } from "express";
import rateLimit from "express-rate-limit";
import { validate } from "../../middlewares/validate";
import {
  adminLogin,
  adminLogout,
  adminMe,
  adminRefresh,
} from "../../controllers/admin/auth.controller";
import { adminLoginSchema } from "../../validators/admin/auth.validator";
import { normalizeEmail } from "../../utils/security";
import { isAdmin, isSuperAdmin } from "../../middlewares/adminAuth";

const router = Router();

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    `${req.ip}:${normalizeEmail(String(req.body?.email ?? ""))}`,
});

router.post("/login", adminLoginLimiter, validate(adminLoginSchema), adminLogin);
router.post("/refresh", adminRefresh);
router.post("/logout", adminLogout);
router.get("/me", isAdmin, isSuperAdmin, adminMe);

export default router;
