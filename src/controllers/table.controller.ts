import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import {
  createTableService,
  getQrContextService,
  getTableByIdService,
  updateTableStatusService,
} from "../services/table.service";
import { TableStatus } from "../model/table.model";

export const createTable = asyncHandler(
  async (req: Request<{ branchId: string }>, res: Response) => {
    const result = await createTableService(req.user, req.params.branchId, req.body);

    res.status(201).json({
      success: true,
      data: result,
    });
  },
);

export const getTableById = asyncHandler(
  async (req: Request<{ tableId: string }>, res: Response) => {
    const table = await getTableByIdService(req.user, req.params.tableId);

    res.status(200).json({
      success: true,
      data: table,
    });
  },
);

export const updateTableStatus = asyncHandler(
  async (req: Request<{ tableId: string }>, res: Response) => {
    const table = await updateTableStatusService(
      req.user,
      req.params.tableId,
      req.body.status as TableStatus,
    );

    res.status(200).json({
      success: true,
      data: table,
    });
  },
);

export const getQrContext = asyncHandler(
  async (req: Request<{ publicQrId: string }>, res: Response) => {
    const context = await getQrContextService(req.params.publicQrId);

    res.status(200).json({
      success: true,
      data: context,
    });
  },
);
