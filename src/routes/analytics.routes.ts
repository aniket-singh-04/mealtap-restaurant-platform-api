import { Router } from "express";
import {
  getBranchTrends,
  getPlatformOverview,
  getRestaurantOverview,
} from "../controllers/analytics.controller";
import { protect } from "../middlewares/auth.middleware";
import { ensureOperationalRestaurantAccess } from "../middlewares/subscription-access.middleware";

const router = Router();

router.get("/restaurant/:restaurantId/overview", protect, ensureOperationalRestaurantAccess, getRestaurantOverview);
router.get("/branch/:branchId/trends", protect, ensureOperationalRestaurantAccess, getBranchTrends);
router.get("/platform/overview", protect, getPlatformOverview);

export default router;
