import { z } from "zod";
import { TableStatus } from "../model/table.model";
import { Types } from "mongoose";

const tableStatusValues = Object.values(TableStatus) as [
  TableStatus,
  ...TableStatus[],
];

export const createTableSchema = z.object({
  params: z.object({
    branchId: z.string().min(1, "branchId is required"),
  }),
  body: z.object({
    tableNumber: z.string().trim().min(1, "tableNumber is required"),
    capacity: z.number().int().positive().optional(),
    status: z.enum(tableStatusValues).optional(),
  }),
});

export const getTablesByBranchSchema = z.object({
  params: z.object({
    branchId: z.string().min(1, "branchId is required"),
  }),
});

export const tableIdParamSchema = z.object({
  params: z.object({
    tableId: z.string().min(1, "tableId is required"),
  }),
});

export const updateTableSchema = z.object({
  params: z.object({
    tableId: z.string().min(1, "tableId is required"),
  }),
  body: z
    .object({
      tableNumber: z.string().trim().min(1, "tableNumber is required").optional(),
      capacity: z.number().int().positive().optional(),
      status: z.enum(tableStatusValues).optional(),
    })
    .refine(
      (value) =>
        value.tableNumber !== undefined ||
        value.capacity !== undefined ||
        value.status !== undefined,
      {
        message: "At least one field is required to update a table.",
      },
    ),
});

export const qrContextSchema = z.object({
  params: z.object({
    publicQrId: z.string().min(1, "publicQrId is required"),
  }),
});

export const validateObjectId = (id: string | undefined): boolean => {
  if (!id) return false;
  return Types.ObjectId.isValid(id);
};
