import { createHash } from "crypto";
import ExcelJS from "exceljs";
import { Types } from "mongoose";
import { ENV } from "../config/env";
import { OrderModel } from "../model/order.model";
import { PaymentAttemptModel } from "../model/paymentAttempt.model";
import { RestaurantModel } from "../model/restaurant.model";
import { RefundModel } from "../model/refund.model";
import { AppError } from "../utils/AppError";
import { OrderStatus, RefundStatus } from "../types/orderTypes";
import { PaymentProvider, PaymentStatus } from "../types/paymentTypes";
import {
  BackgroundJobType,
  ReportArtifactStatus,
  ReportPeriodType,
} from "../types/platformTypes";
import { deleteStoredObject, getSignedReadUrl, putPrivateObject } from "./s3.service";
import { enqueueBackgroundJob } from "../repositories/background-job.repository";
import {
  findExpiredReportArtifacts,
  findMonthlyArtifactsForYear,
  findReportArtifactById,
  listReportArtifacts,
  markReportArtifactExpired,
  markReportArtifactFailed,
  markReportArtifactGenerating,
  markReportArtifactReady,
  requeueReportArtifact,
  upsertReportArtifact,
} from "../repositories/report.repository";

const toObjectId = (value: string, fieldName = "id") => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400);
  }

  return new Types.ObjectId(value);
};

const startOfUtcDay = (date: Date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

const buildReportWindow = (periodType: ReportPeriodType, referenceDate = new Date()) => {
  const todayStart = startOfUtcDay(referenceDate);

  if (periodType === ReportPeriodType.DAILY) {
    return {
      periodStart: todayStart,
      periodEnd: new Date(todayStart.getTime() + 24 * 60 * 60 * 1000),
    };
  }

  if (periodType === ReportPeriodType.WEEKLY) {
    const day = todayStart.getUTCDay();
    const diff = day === 0 ? 6 : day - 1;
    const periodStart = new Date(todayStart.getTime() - diff * 24 * 60 * 60 * 1000);
    return {
      periodStart,
      periodEnd: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    };
  }

  if (periodType === ReportPeriodType.MONTHLY) {
    const periodStart = new Date(Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), 1));
    return {
      periodStart,
      periodEnd: new Date(Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth() + 1, 1)),
    };
  }

  const periodStart = new Date(Date.UTC(referenceDate.getUTCFullYear(), 0, 1));
  return {
    periodStart,
    periodEnd: new Date(Date.UTC(referenceDate.getUTCFullYear() + 1, 0, 1)),
  };
};

const getReportExpiryDate = (periodType: ReportPeriodType, periodEnd: Date) => {
  if (periodType === ReportPeriodType.DAILY) {
    return new Date(periodEnd.getTime() + 2 * 24 * 60 * 60 * 1000);
  }

  if (periodType === ReportPeriodType.WEEKLY) {
    return new Date(periodEnd.getTime() + 3 * 24 * 60 * 60 * 1000);
  }

  return null;
};

const assertOwnerReportAccess = (actor: Express.AuthUser | undefined, restaurantId: string) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === "ADMIN") {
    return;
  }

  if (actor.restroId?.toString() === restaurantId) {
    return;
  }

  throw new AppError("Forbidden", 403);
};

const serializeReportArtifact = (artifact: any) => ({
  id: artifact._id.toString(),
  restaurantId: artifact.restaurantId.toString(),
  branchId: artifact.branchId?.toString?.() ?? null,
  periodType: artifact.periodType,
  periodStart: artifact.periodStart,
  periodEnd: artifact.periodEnd,
  status: artifact.status,
  expiresAt: artifact.expiresAt ?? null,
  metrics: artifact.metrics ?? {},
  generatedAt: artifact.generatedAt ?? null,
  generationError: artifact.generationError ?? null,
});

const aggregateReportMetrics = async (restaurantId: string, periodStart: Date, periodEnd: Date) => {
  const restaurantObjectId = new Types.ObjectId(restaurantId);
  const orders = await OrderModel.find({
    restaurantId: restaurantObjectId,
    OrderStatus: OrderStatus.COMPLETED,
    completedAt: {
      $gte: periodStart,
      $lt: periodEnd,
    },
  }).lean();

  const orderIds = orders.map((order) => order._id);
  const [payments, refunds] = await Promise.all([
    PaymentAttemptModel.find({
      orderId: { $in: orderIds },
      status: PaymentStatus.CAPTURED,
    }).lean(),
    RefundModel.find({
      orderId: { $in: orderIds },
      status: RefundStatus.REFUNDED,
    }).lean(),
  ]);

  const totalOrders = orders.length;
  const grossRevenueMinor = orders.reduce(
    (sum, order) => sum + (order.totalsSnapshot?.grandTotal ?? 0),
    0,
  );
  const refundTotalMinor = refunds.reduce((sum, refund) => sum + (refund.amount ?? 0), 0);
  const totalRevenueMinor = Math.max(grossRevenueMinor - refundTotalMinor, 0);
  const onlineRevenueMinor = payments
    .filter((payment) => payment.provider === PaymentProvider.RAZORPAY)
    .reduce((sum, payment) => sum + payment.amount, 0);
  const cashRevenueMinor = payments
    .filter((payment) => payment.provider === PaymentProvider.CASH)
    .reduce((sum, payment) => sum + payment.amount, 0);

  const itemWiseQuantity = orders.reduce<Record<string, number>>((accumulator, order) => {
    for (const item of order.itemsSnapshot ?? []) {
      accumulator[item.nameSnapshot] = (accumulator[item.nameSnapshot] ?? 0) + (item.quantity ?? 0);
    }
    return accumulator;
  }, {});

  return {
    totalOrders,
    grossRevenueMinor,
    refundTotalMinor,
    totalRevenueMinor,
    onlineRevenueMinor,
    cashRevenueMinor,
    itemWiseQuantity,
    orders: orders.map((order) => ({
      id: order._id.toString(),
      branchId: order.branchId?.toString?.() ?? "",
      totalMinor: order.totalsSnapshot?.grandTotal ?? 0,
      completedAt: order.completedAt ?? order.updatedAt ?? order.createdAt,
      status: order.OrderStatus,
    })),
  };
};

const buildWorkbook = async (input: {
  restaurantName: string;
  periodType: ReportPeriodType;
  periodStart: Date;
  periodEnd: Date;
  metrics: Awaited<ReturnType<typeof aggregateReportMetrics>>;
}) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = ENV.APP_NAME;
  workbook.created = new Date();

  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.addRows([
    ["Restaurant", input.restaurantName],
    ["Period Type", input.periodType],
    ["Period Start", input.periodStart.toISOString()],
    ["Period End", input.periodEnd.toISOString()],
    ["Total Orders", input.metrics.totalOrders],
    ["Gross Revenue", input.metrics.grossRevenueMinor / 100],
    ["Refund Total", input.metrics.refundTotalMinor / 100],
    ["Net Revenue", input.metrics.totalRevenueMinor / 100],
    ["Online Revenue", input.metrics.onlineRevenueMinor / 100],
    ["Cash Revenue", input.metrics.cashRevenueMinor / 100],
  ]);

  const itemsSheet = workbook.addWorksheet("Items");
  itemsSheet.addRow(["Item", "Quantity"]);
  for (const [itemName, quantity] of Object.entries(input.metrics.itemWiseQuantity)) {
    itemsSheet.addRow([itemName, quantity]);
  }

  const ordersSheet = workbook.addWorksheet("Orders");
  ordersSheet.addRow(["Order ID", "Branch ID", "Status", "Completed At", "Total"]);
  for (const order of input.metrics.orders) {
    ordersSheet.addRow([
      order.id,
      order.branchId,
      order.status,
      order.completedAt ? new Date(order.completedAt).toISOString() : "",
      order.totalMinor / 100,
    ]);
  }

  return workbook.xlsx.writeBuffer();
};

const buildReportS3Key = (restaurantId: string, periodType: ReportPeriodType, periodStart: Date) =>
  `reports/${restaurantId}/${periodType.toLowerCase()}/${periodStart.toISOString().slice(0, 10)}.xlsx`;

export const queueReportGenerationService = async (input: {
  restaurantId: string;
  periodType: ReportPeriodType;
  requestedBy?: string;
  forceRegenerate?: boolean;
}) => {
  const restaurantObjectId = toObjectId(input.restaurantId, "restaurantId");
  const restaurantExists = await RestaurantModel.exists({ _id: restaurantObjectId });
  if (!restaurantExists) {
    throw new AppError("Restaurant not found", 404);
  }

  const { periodStart, periodEnd } = buildReportWindow(input.periodType);
  let artifact = await upsertReportArtifact({
    restaurantId: restaurantObjectId,
    periodType: input.periodType,
    periodStart,
    periodEnd,
    expiresAt: getReportExpiryDate(input.periodType, periodEnd),
  });

  const shouldRequeueArtifact =
    input.forceRegenerate === true ||
    artifact.status === ReportArtifactStatus.FAILED ||
    artifact.status === ReportArtifactStatus.EXPIRED;

  if (
    shouldRequeueArtifact &&
    artifact.status !== ReportArtifactStatus.PENDING &&
    artifact.status !== ReportArtifactStatus.GENERATING
  ) {
    artifact = (await requeueReportArtifact(artifact._id.toString())) ?? artifact;
  }

  await enqueueBackgroundJob({
    type: BackgroundJobType.REPORT_GENERATE,
    dedupeKey: `report:${input.restaurantId}:${input.periodType}:${periodStart.toISOString()}`,
    runAt: new Date(),
    payload: {
      reportId: artifact._id.toString(),
      requestedBy: input.requestedBy ?? null,
    },
    resetIfCompleted: shouldRequeueArtifact,
  });

  return artifact;
};

export const queueScheduledReportsForActiveRestaurantsService = async () => {
  const restaurants = await RestaurantModel.find({
    isActive: true,
  })
    .select("_id")
    .lean();

  const periodTypes = [
    ReportPeriodType.DAILY,
    ReportPeriodType.WEEKLY,
    ReportPeriodType.MONTHLY,
    ReportPeriodType.YEARLY,
  ];

  for (const restaurant of restaurants) {
    for (const periodType of periodTypes) {
      await queueReportGenerationService({
        restaurantId: restaurant._id.toString(),
        periodType,
      });
    }
  }

  await enqueueBackgroundJob({
    type: BackgroundJobType.REPORT_RETENTION_CLEANUP,
    dedupeKey: `report-retention:${startOfUtcDay(new Date()).toISOString()}`,
    runAt: new Date(),
    payload: {},
  });
};

export const listOwnerReportsService = async (
  actor: Express.AuthUser | undefined,
  restaurantId: string,
  periodType?: ReportPeriodType,
) => {
  assertOwnerReportAccess(actor, restaurantId);

  const artifacts = await listReportArtifacts({
    restaurantId: toObjectId(restaurantId, "restaurantId"),
    ...(periodType ? { periodType } : {}),
  });

  return artifacts.map(serializeReportArtifact);
};

export const getOwnerReportByIdService = async (
  actor: Express.AuthUser | undefined,
  reportId: string,
) => {
  toObjectId(reportId, "reportId");
  const artifact = await findReportArtifactById(reportId);
  if (!artifact) {
    throw new AppError("Report not found", 404);
  }

  assertOwnerReportAccess(actor, artifact.restaurantId.toString());

  return serializeReportArtifact(artifact);
};

export const getReportDownloadService = async (
  actor: Express.AuthUser | undefined,
  reportId: string,
) => {
  toObjectId(reportId, "reportId");
  const artifact = await findReportArtifactById(reportId);
  if (!artifact) {
    throw new AppError("Report not found", 404);
  }

  assertOwnerReportAccess(actor, artifact.restaurantId.toString());

  if (artifact.status !== ReportArtifactStatus.READY || !artifact.s3Key) {
    throw new AppError("Report file is not ready", 409);
  }

  if (artifact.expiresAt && artifact.expiresAt.getTime() <= Date.now()) {
    await markReportArtifactExpired(artifact._id.toString()).catch(() => undefined);
    throw new AppError("Report file has expired", 410);
  }

  return {
    reportId: artifact._id.toString(),
    downloadUrl: await getSignedReadUrl(artifact.s3Key, 600),
    s3Key: artifact.s3Key,
  };
};

export const listPlatformReportsService = async (input: {
  restaurantId?: string;
  periodType?: ReportPeriodType;
}) => {
  const filter: Record<string, unknown> = {};

  if (input.restaurantId) {
    filter.restaurantId = toObjectId(input.restaurantId, "restaurantId");
  }

  if (input.periodType) {
    filter.periodType = input.periodType;
  }

  const artifacts = await listReportArtifacts(filter);
  return artifacts.map(serializeReportArtifact);
};

export const getPlatformReportByIdService = async (reportId: string) => {
  toObjectId(reportId, "reportId");
  const artifact = await findReportArtifactById(reportId);
  if (!artifact) {
    throw new AppError("Report not found", 404);
  }

  return serializeReportArtifact(artifact);
};

export const getPlatformReportDownloadService = async (reportId: string) => {
  toObjectId(reportId, "reportId");
  const artifact = await findReportArtifactById(reportId);
  if (!artifact) {
    throw new AppError("Report not found", 404);
  }

  if (artifact.status !== ReportArtifactStatus.READY || !artifact.s3Key) {
    throw new AppError("Report file is not ready", 409);
  }

  if (artifact.expiresAt && artifact.expiresAt.getTime() <= Date.now()) {
    await markReportArtifactExpired(artifact._id.toString()).catch(() => undefined);
    throw new AppError("Report file has expired", 410);
  }

  return {
    reportId: artifact._id.toString(),
    downloadUrl: await getSignedReadUrl(artifact.s3Key, 600),
    s3Key: artifact.s3Key,
  };
};

export const generateReportArtifactByIdService = async (reportId: string) => {
  const artifact = await markReportArtifactGenerating(reportId);
  if (!artifact) {
    throw new AppError("Report not found", 404);
  }

  try {
    const restaurant = await RestaurantModel.findById(artifact.restaurantId)
      .select("name")
      .lean();

    const metrics = await aggregateReportMetrics(
      artifact.restaurantId.toString(),
      artifact.periodStart,
      artifact.periodEnd,
    );
    const buffer = await buildWorkbook({
      restaurantName: restaurant?.name ?? "Restaurant",
      periodType: artifact.periodType,
      periodStart: artifact.periodStart,
      periodEnd: artifact.periodEnd,
      metrics,
    });
    const checksum = createHash("sha256").update(Buffer.from(buffer)).digest("hex");
    const s3Key = buildReportS3Key(
      artifact.restaurantId.toString(),
      artifact.periodType,
      artifact.periodStart,
    );

    await putPrivateObject({
      key: s3Key,
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      body: Buffer.from(buffer),
    });

    const readyArtifact = await markReportArtifactReady(reportId, {
      s3Key,
      checksum,
      metrics,
      expiresAt: getReportExpiryDate(artifact.periodType, artifact.periodEnd),
    });

    return readyArtifact;
  } catch (error) {
    await markReportArtifactFailed(
      reportId,
      error instanceof Error ? error.message : "Report generation failed",
    );
    throw error;
  }
};

export const cleanupExpiredReportsService = async () => {
  const expiredArtifacts = await findExpiredReportArtifacts();

  for (const artifact of expiredArtifacts) {
    if (artifact.s3Key) {
      await deleteStoredObject(artifact.s3Key).catch(() => undefined);
    }
    await markReportArtifactExpired(artifact._id.toString());
  }

  const currentYear = new Date().getUTCFullYear();
  const yearlyArtifacts = await listReportArtifacts({
    periodType: ReportPeriodType.YEARLY,
    status: ReportArtifactStatus.READY,
  });
  const processedRestaurantYears = new Set<string>();

  for (const yearly of yearlyArtifacts) {
    const year = new Date(yearly.periodStart).getUTCFullYear();
    if (year >= currentYear) {
      continue;
    }

    const scopeKey = `${yearly.restaurantId.toString()}:${year}`;
    if (processedRestaurantYears.has(scopeKey)) {
      continue;
    }
    processedRestaurantYears.add(scopeKey);

    const monthlyArtifacts = await findMonthlyArtifactsForYear(yearly.restaurantId.toString(), year);

    for (const monthlyArtifact of monthlyArtifacts) {
      if (monthlyArtifact.s3Key) {
        await deleteStoredObject(monthlyArtifact.s3Key).catch(() => undefined);
      }
      await markReportArtifactExpired(monthlyArtifact._id.toString());
    }
  }

  return {
    cleaned: expiredArtifacts.length,
  };
};
