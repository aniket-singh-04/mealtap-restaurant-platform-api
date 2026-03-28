import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { listAdminActionLogsService } from "../../services/admin/audit.service";

export const listAdminAuditLogs = asyncHandler(async (req: Request, res: Response) => {
  const data = await listAdminActionLogsService(req.query as Record<string, string>);

  res.status(200).json({
    success: true,
    data,
  });
});
