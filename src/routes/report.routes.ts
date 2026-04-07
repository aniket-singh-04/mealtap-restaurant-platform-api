import { Router } from "express";
import { protect } from "../middlewares/auth.middleware";
import { authorize } from "../middlewares/authorize";
import { validate } from "../middlewares/validate";
import { UserRole } from "../types/userType";
import {
  downloadOwnerReport,
  generateOwnerReport,
  getOwnerReportById,
  listOwnerReports,
} from "../controllers/report.controller";
import {
  ownerReportGenerateSchema,
  ownerReportListSchema,
  reportIdParamSchema,
} from "../validators/report.validator";

const router = Router();

router.use(protect);
router.use(authorize(UserRole.RESTRO_OWNER));

router.get("/", validate(ownerReportListSchema), listOwnerReports);
router.post("/generate", validate(ownerReportGenerateSchema), generateOwnerReport);
router.get("/:reportId", validate(reportIdParamSchema), getOwnerReportById);
router.get("/:reportId/download", validate(reportIdParamSchema), downloadOwnerReport);

export default router;
