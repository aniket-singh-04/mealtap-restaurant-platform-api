import { Router } from "express";
import {
  getBranchTrends,
  getPlatformOverview,
  getRestaurantOverview,
} from "../controllers/analytics.controller";
import { isAdmin, isSuperAdmin } from "../middlewares/adminAuth";
import { protect } from "../middlewares/auth.middleware";
import { authorize } from "../middlewares/authorize";
import { ensureOperationalRestaurantAccess } from "../middlewares/subscription-access.middleware";
import { UserRole } from "../types/userType";

const router = Router();

router.get(
  "/restaurant/:restaurantId/overview",
  protect,
  authorize(UserRole.BRANCH_OWNER),
  ensureOperationalRestaurantAccess,
  getRestaurantOverview,
);
router.get(
  "/branch/:branchId/trends",
  protect,
  authorize(UserRole.BRANCH_OWNER),
  ensureOperationalRestaurantAccess,
  getBranchTrends,
);
router.get("/platform/overview", isAdmin, isSuperAdmin, getPlatformOverview);

export default router;
