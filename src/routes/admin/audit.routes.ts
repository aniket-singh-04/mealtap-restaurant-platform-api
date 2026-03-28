import { Router } from "express";
import { listAdminAuditLogs } from "../../controllers/admin/audit.controller";
import { validate } from "../../middlewares/validate";
import { listAdminAuditLogsSchema } from "../../validators/admin/audit.validator";

const router = Router();

router.get("/", validate(listAdminAuditLogsSchema), listAdminAuditLogs);

export default router;
