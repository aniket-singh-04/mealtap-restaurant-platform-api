import { Request, Response } from "express";
import {
  createTableService,
  deleteTableService,
  getQrContextService,
  getTablesByBranchService,
  updateTableService,
} from "../services/table.service";
import { asyncHandler } from "../utils/asyncHandler";

export const createTable = asyncHandler(
  async (req: Request<{ branchId: string }>, res: Response) => {
  const result = await createTableService(req.user, req.params.branchId, req.body);

  res.status(201).json({
    success: true,
    message: "Table created successfully",
    data: result,
  });
  },
);

export const getTablesByBranch = asyncHandler(
  async (req: Request<{ branchId: string }>, res: Response) => {
  const data = await getTablesByBranchService(req.user, req.params.branchId);

  res.json({
    success: true,
    count: data.length,
    data,
  });
  },
);

export const updateTable = asyncHandler(
  async (req: Request<{ tableId: string }>, res: Response) => {
  const table = await updateTableService(req.user, req.params.tableId, req.body);

  res.json({
    success: true,
    message: "Table updated successfully",
    data: table,
  });
  },
);

export const deleteTable = asyncHandler(
  async (req: Request<{ tableId: string }>, res: Response) => {
  const table = await deleteTableService(req.user, req.params.tableId);

  res.json({
    success: true,
    message: "Table deleted successfully",
    data: table,
  });
  },
);

export const getQrContext = asyncHandler(
  async (req: Request<{ publicQrId: string }>, res: Response) => {
  const data = await getQrContextService(req.params.publicQrId);

  res.json({
    success: true,
    data,
  });
  },
);
