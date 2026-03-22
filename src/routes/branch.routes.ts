import { Router } from "express";
import {
  createBranch,
  getBranchesByRestaurant,
  getBranchById,
  updateBranchById,
} from "../controllers/branch.controllers";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";

const router = Router();

// POST /branches
router.post("/create-branch", authorize(UserRole.RESTRO_OWNER), createBranch);

// GET /branches/restaurant/:restaurantId
router.get("/restaurant/:restaurantId", authorize(UserRole.ADMIN , UserRole.RESTRO_OWNER), getBranchesByRestaurant);

// GET /branches/:branchId
router.get("/:branchId", authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER), getBranchById);

router.put("/:branchId", authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER), updateBranchById);

export default router;
