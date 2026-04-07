import { Router } from "express";
import { validate } from "../../middlewares/validate";
import {
  adminReportIdSchema,
  generateAdminReportSchema,
  listAdminReportsSchema,
} from "../../validators/admin/reports.validator";
import {
  downloadAdminReport,
  generateAdminReport,
  getAdminReportById,
  listAdminReports,
} from "../../controllers/admin/reports.controller";

const router = Router();

router.get("/", validate(listAdminReportsSchema), listAdminReports);
router.post("/generate", validate(generateAdminReportSchema), generateAdminReport);
router.get("/:reportId", validate(adminReportIdSchema), getAdminReportById);
router.get("/:reportId/download", validate(adminReportIdSchema), downloadAdminReport);

export default router;
