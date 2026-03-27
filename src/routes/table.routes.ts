import { Router } from "express";
import {
  createTable,
  deleteTable,
  getQrContext,
  getTablesByBranch,
  updateTable,
} from "../controllers/table.controller";
import { authorize } from "../middlewares/authorize";
import { protect } from "../middlewares/auth.middleware";
import { ensureOperationalRestaurantAccess } from "../middlewares/subscription-access.middleware";
import { validate } from "../middlewares/validate";
import { UserRole } from "../types/userType";
import {
  createTableSchema,
  getTablesByBranchSchema,
  qrContextSchema,
  tableIdParamSchema,
  updateTableSchema,
} from "../validators/table.validator";

const router = Router();

// PUBLIC QR
router.get("/public/qr/:publicQrId/context", validate(qrContextSchema), getQrContext);

router.use(protect, authorize(UserRole.STAFF), ensureOperationalRestaurantAccess);

router.post("/branch/:branchId", validate(createTableSchema), createTable);
router.get("/branch/:branchId", validate(getTablesByBranchSchema), getTablesByBranch);
router.put("/:tableId", validate(updateTableSchema), updateTable);
router.delete("/:tableId", validate(tableIdParamSchema), deleteTable);

export default router;
