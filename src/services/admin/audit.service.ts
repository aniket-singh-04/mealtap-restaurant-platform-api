import { Types, type ClientSession } from "mongoose";
import type { Request } from "express";
import { AdminActionLogModel } from "../../model/adminActionLog.model";
import type {
  AdminActionStatus,
  AdminActionTargetType,
  AdminActionType,
  PaginatedAdminResponse,
} from "../../types/admin.types";
import { AppError } from "../../utils/AppError";
import { sha256 } from "../../utils/security";
import { buildPaginatedResponse, parsePagination } from "./common";

type RecordAdminActionInput = {
  adminId?: string | null;
  actionType: AdminActionType;
  targetType: AdminActionTargetType;
  targetId?: string | null;
  status: AdminActionStatus;
  metadata?: Record<string, unknown>;
};

const serializeAuditLog = (log: any) => ({
  id: log._id.toString(),
  adminId: log.adminId ? log.adminId.toString() : null,
  actionType: log.actionType,
  targetType: log.targetType,
  targetId: log.targetId ?? null,
  status: log.status,
  timestamp: log.timestamp ?? log.createdAt,
  metadata: log.metadata ?? {},
  requestId: log.requestId ?? null,
  ipHash: log.ipHash ?? null,
});

const buildAuditRecord = (req: Request, input: RecordAdminActionInput) => ({
  ...(input.adminId ? { adminId: input.adminId } : {}),
  actionType: input.actionType,
  targetType: input.targetType,
  targetId: input.targetId ?? null,
  status: input.status,
  metadata: input.metadata ?? {},
  requestId: req.requestId,
  ipHash: req.ip ? sha256(req.ip) : undefined,
  timestamp: new Date(),
});

export const recordAdminActionService = async (
  req: Request,
  input: RecordAdminActionInput,
  session?: ClientSession,
) => {
  const payload = buildAuditRecord(req, input);

  if (session) {
    const [created] = await AdminActionLogModel.create([payload], { session });
    return created;
  }

  return AdminActionLogModel.create(payload);
};

export const listAdminActionLogsService = async (query: {
  page?: string;
  limit?: string;
  actionType?: string;
  targetType?: string;
  adminId?: string;
}): Promise<PaginatedAdminResponse<ReturnType<typeof serializeAuditLog>>> => {
  const { page, limit, skip } = parsePagination(query);
  const filter: Record<string, unknown> = {};

  if (query.actionType?.trim()) {
    filter.actionType = query.actionType.trim();
  }

  if (query.targetType?.trim()) {
    filter.targetType = query.targetType.trim();
  }

  if (query.adminId?.trim()) {
    const trimmedAdminId = query.adminId.trim();
    if (!Types.ObjectId.isValid(trimmedAdminId)) {
      throw new AppError("Invalid adminId", 400);
    }
    filter.adminId = trimmedAdminId;
  }

  const [logs, total] = await Promise.all([
    AdminActionLogModel.find(filter)
      .sort({ timestamp: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    AdminActionLogModel.countDocuments(filter),
  ]);

  return buildPaginatedResponse(logs.map(serializeAuditLog), page, limit, total);
};
