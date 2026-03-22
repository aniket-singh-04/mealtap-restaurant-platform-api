import { z } from "zod";
import { TableStatus } from "../model/table.model";

export const createTableSchema = z.object({
  params: z.object({
    branchId: z.string().min(1, "branchId is required"),
  }),
  body: z.object({
    tableNumber: z.string().min(1, "tableNumber is required"),
    capacity: z.number().int().positive().optional(),
  }),
});

export const tableIdParamSchema = z.object({
  params: z.object({
    tableId: z.string().min(1, "tableId is required"),
  }),
});

export const updateTableStatusSchema = z.object({
  params: z.object({
    tableId: z.string().min(1, "tableId is required"),
  }),
  body: z.object({
    status: z.enum(Object.values(TableStatus) as [string, ...string[]]),
  }),
});

export const qrContextSchema = z.object({
  params: z.object({
    publicQrId: z.string().min(1, "publicQrId is required"),
  }),
});
