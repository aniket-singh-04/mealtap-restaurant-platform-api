import { Router } from "express";
import {
  getBranchTrends,
  getPlatformOverview,
  getRestaurantOverview,
} from "../controllers/analytics.controller";
import { protect } from "../middlewares/auth.middleware";

const router = Router();

router.get("/restaurant/:restaurantId/overview", protect, getRestaurantOverview);
router.get("/branch/:branchId/trends", protect, getBranchTrends);
router.get("/platform/overview", protect, getPlatformOverview);

export default router;
