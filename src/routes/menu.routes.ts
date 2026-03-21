import { Router } from "express";
import {
  menuView,
  menuCreate,
  updateMenu,
  getMenuById,
} from "../controllers/menu.controller";
import { validate } from "../middlewares/validate";
import {
  viewMenuSchema,
  createMenuSchema,
  updateMenuSchema,
  menuIdSchema,
} from "../validators/menu.validator";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";

const router = Router();

/* =====================
   VIEW MENU (PUBLIC)
===================== */
router.get("/", validate(viewMenuSchema), menuView);
router.get("/:menuId", validate(menuIdSchema), getMenuById);

/* =====================
   CREATE MENU (PROTECTED)
===================== */
router.post(
  "/",
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(createMenuSchema),
  menuCreate
);

// Update menu
router.patch(
  "/:menuId",
  authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(updateMenuSchema),
  updateMenu
);

export default router;
