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
// import checkAuth from "../middlewares/auth";
import { UserRole } from "../types/userType";
import { protect } from "../middlewares/auth.middleware";

const router = Router();

/* =====================
   VIEW MENU (PUBLIC)
===================== */
router.get("/", protect, validate(viewMenuSchema), menuView);
router.get("/branch/:branchId", validate(menuBranchIdSchema), getMenuByBranch);
router.get("/:menuId",protect, validate(menuIdSchema), getMenuById);

/* =====================
   CREATE MENU (PROTECTED)
===================== */
router.post(
  "/",
  protect,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(createMenuSchema),
  menuCreate
);

router.post(
  "/uploads/presign",
  protect,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(createMenuUploadUrlSchema),
  createMenuUploadUrl,
);

// Update menu
router.patch(
  "/:menuId",
  protect,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(updateMenuSchema),
  updateMenu
);

router.delete(
  "/:menuId",
  protect,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(menuIdSchema),
  deleteMenu,
);

export default router;
