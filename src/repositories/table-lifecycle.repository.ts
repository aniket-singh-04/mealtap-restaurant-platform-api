import { Types } from "mongoose";
import { TableModel, TableStatus } from "../model/table.model";

export const findTableByIdForLifecycle = async (tableId: string | Types.ObjectId) =>
  TableModel.findById(tableId);

export const findActiveOrderTable = async (orderId: string | Types.ObjectId) =>
  TableModel.findOne({ activeOrderId: orderId });

export const countTablesByBranch = async (branchId: string | Types.ObjectId) =>
  TableModel.countDocuments({ branchId });

export const findBranchTables = async (branchId: string | Types.ObjectId) =>
  TableModel.find({
    branchId,
    status: TableStatus.ACTIVE,
  }).lean();
