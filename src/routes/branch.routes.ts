import { Router } from "express";
import {
  createBranch,
  getBranchesByRestaurant,
  getBranchById,
  updateBranchById,
} from "../controllers/branch.controllers";
import { authorize } from "../middlewares/authorize";
import { validate } from "../middlewares/validate";
import { ensureOperationalRestaurantAccess } from "../middlewares/subscription-access.middleware";
import { UserRole } from "../types/userType";
import {
  createBranchSchema,
  getBranchByIdSchema,
  getBranchesByRestaurantSchema,
  updateBranchSchema,
} from "../validators/branch.validator";
import { protect } from "../middlewares/auth.middleware";

const router = Router();

// POST /branches
router.post(
  "/create-branch",
  protect,
  authorize(UserRole.RESTRO_OWNER),
  ensureOperationalRestaurantAccess,
  validate(createBranchSchema),
  createBranch,
);

// GET /branches/restaurant/:restaurantId
router.get(
  "/restaurant/:restaurantId",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  ensureOperationalRestaurantAccess,
  validate(getBranchesByRestaurantSchema),
  getBranchesByRestaurant,
);

// GET /branches/:branchId
router.get(
  "/:branchId",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  ensureOperationalRestaurantAccess,
  validate(getBranchByIdSchema),
  getBranchById,
);

router.put(
  "/:branchId",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  ensureOperationalRestaurantAccess,
  validate(updateBranchSchema),
  updateBranchById,
);

export default router;
