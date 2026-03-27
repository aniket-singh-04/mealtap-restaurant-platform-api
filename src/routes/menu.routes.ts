import { Router } from "express";
import {
  menuView,
  getMenuByBranch,
  menuCreate,
  deleteMenu,
  updateMenu,
  getMenuById,
  createMenuUploadUrl,
} from "../controllers/menu.controller";
import { validate } from "../middlewares/validate";
import {
  viewMenuSchema,
  menuBranchIdSchema,
  createMenuSchema,
  createMenuUploadUrlSchema,
  updateMenuSchema,
  menuIdSchema,
} from "../validators/menu.validator";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";
import { protect } from "../middlewares/auth.middleware";
import { ensureOperationalRestaurantAccess } from "../middlewares/subscription-access.middleware";

const router = Router();

/* =====================
   VIEW MENU (PUBLIC)
===================== */
router.get("/", protect, validate(viewMenuSchema), menuView);
router.get("/branch/:branchId", validate(menuBranchIdSchema), getMenuByBranch);
router.get("/:menuId", validate(menuIdSchema), getMenuById);

/* =====================
   CREATE MENU (PROTECTED)
===================== */
router.post(
  "/",
  protect,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  ensureOperationalRestaurantAccess,
  validate(createMenuSchema),
  menuCreate
);

router.post(
  "/uploads/presign",
  protect,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  ensureOperationalRestaurantAccess,
  validate(createMenuUploadUrlSchema),
  createMenuUploadUrl,
);

// Update menu
router.patch(
  "/:menuId",
  protect,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  ensureOperationalRestaurantAccess,
  validate(updateMenuSchema),
  updateMenu
);

router.delete(
  "/:menuId",
  protect,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  ensureOperationalRestaurantAccess,
  validate(menuIdSchema),
  deleteMenu,
);

export default router;
