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
import checkAuth from "../middlewares/auth";
import { UserRole } from "../types/userType";

const router = Router();

/* =====================
   VIEW MENU (PUBLIC)
===================== */
router.get("/", validate(viewMenuSchema), menuView);
router.get("/branch/:branchId", validate(menuBranchIdSchema), getMenuByBranch);
router.get("/:menuId", validate(menuIdSchema), getMenuById);

/* =====================
   CREATE MENU (PROTECTED)
===================== */
router.post(
  "/",
  checkAuth,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(createMenuSchema),
  menuCreate
);

router.post(
  "/uploads/presign",
  checkAuth,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(createMenuUploadUrlSchema),
  createMenuUploadUrl,
);

// Update menu
router.patch(
  "/:menuId",
  checkAuth,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(updateMenuSchema),
  updateMenu
);

router.delete(
  "/:menuId",
  checkAuth,
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(menuIdSchema),
  deleteMenu,
);

export default router;
