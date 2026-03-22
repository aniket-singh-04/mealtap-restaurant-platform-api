import { Router } from "express";
import {
  createTable,
  getQrContext,
  getTableById,
  updateTableStatus,
} from "../controllers/table.controller";
import { protect } from "../middlewares/auth.middleware";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";
import { validate } from "../middlewares/validate";
import {
  createTableSchema,
  qrContextSchema,
  tableIdParamSchema,
  updateTableStatusSchema,
} from "../validators/table.validator";

const router = Router();

router.get("/public/qr/:publicQrId/context", validate(qrContextSchema), getQrContext);
router.post(
  "/branch/:branchId",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(createTableSchema),
  createTable,
);
router.get(
  "/:tableId",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER, UserRole.STAFF),
  validate(tableIdParamSchema),
  getTableById,
);
router.patch(
  "/:tableId/status",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  validate(updateTableStatusSchema),
  updateTableStatus,
);

export default router;
