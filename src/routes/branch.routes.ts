import { Router } from "express";
import {
  createBranch,
  getBranchesByRestaurant,
  getBranchById,
  updateBranchById,
} from "../controllers/branch.controllers";
import { authorize } from "../middlewares/authorize";
import { validate } from "../middlewares/validate";
import { UserRole } from "../types/userType";
import {
  createBranchSchema,
  getBranchByIdSchema,
  getBranchesByRestaurantSchema,
  updateBranchSchema,
} from "../validators/branch.validator";

const router = Router();

// POST /branches
router.post(
  "/create-branch",
  authorize(UserRole.RESTRO_OWNER),
  validate(createBranchSchema),
  createBranch,
);

// GET /branches/restaurant/:restaurantId
router.get(
  "/restaurant/:restaurantId",
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(getBranchesByRestaurantSchema),
  getBranchesByRestaurant,
);

// GET /branches/:branchId
router.get(
  "/:branchId",
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(getBranchByIdSchema),
  getBranchById,
);

router.put(
  "/:branchId",
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(updateBranchSchema),
  updateBranchById,
);

export default router;
