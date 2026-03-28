import { AdminActionLogModel } from "../../model/adminActionLog.model";
import { OrderModel } from "../../model/order.model";
import { PaymentAttemptModel } from "../../model/paymentAttempt.model";
import { RefundModel } from "../../model/refund.model";
import { RestaurantModel } from "../../model/restaurant.model";
import { RestaurantSubscriptionModel } from "../../model/restaurantSubscription.model";
import { UserModel } from "../../model/user.model";
import { RefundStatus } from "../../types/orderTypes";
import { PaymentStatus as PaymentAttemptStatus } from "../../types/paymentTypes";
import { computeSubscriptionAccessStatus } from "../subscription.service";

const serializeAuditLog = (log: any) => ({
  id: log._id.toString(),
  adminId: log.adminId ? log.adminId.toString() : null,
  actionType: log.actionType,
  targetType: log.targetType,
  targetId: log.targetId ?? null,
  status: log.status,
  timestamp: log.timestamp ?? log.createdAt,
  metadata: log.metadata ?? {},
});

export const getAdminDashboardService = async () => {
  const [
    totalUsers,
    totalRestaurants,
    totalOrders,
    capturedRevenueSummary,
    refundedRevenueSummary,
    subscriptions,
    recentActions,
  ] = await Promise.all([
    UserModel.countDocuments({ deletedAt: null }),
    RestaurantModel.countDocuments(),
    OrderModel.countDocuments(),
    PaymentAttemptModel.aggregate([
      {
        $match: {
          status: { $in: [PaymentAttemptStatus.CAPTURED, PaymentAttemptStatus.REFUNDED] },
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: "$amount" },
        },
      },
    ]),
    RefundModel.aggregate([
      {
        $match: {
          status: RefundStatus.REFUNDED,
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: "$amount" },
        },
      },
    ]),
    RestaurantSubscriptionModel.find().sort({ createdAt: -1 }).lean(),
    AdminActionLogModel.find().sort({ timestamp: -1, createdAt: -1 }).limit(10).lean(),
  ]);

  const latestSubscriptionsByRestaurant = new Map<string, any>();
  for (const subscription of subscriptions) {
    const restaurantId = subscription.restaurantId.toString();
    if (!latestSubscriptionsByRestaurant.has(restaurantId)) {
      latestSubscriptionsByRestaurant.set(restaurantId, subscription);
    }
  }

  const activeSubscriptions = [...latestSubscriptionsByRestaurant.values()].filter((subscription) =>
    ["ACTIVE", "GRACE"].includes(computeSubscriptionAccessStatus(subscription)),
  ).length;

  const grossRevenueMinor = Math.round(capturedRevenueSummary[0]?.total ?? 0);
  const refundedRevenueMinor = Math.round(refundedRevenueSummary[0]?.total ?? 0);

  return {
    metrics: {
      totalUsers,
      totalRestaurants,
      totalOrders,
      totalRevenueMinor: Math.max(grossRevenueMinor - refundedRevenueMinor, 0),
      activeSubscriptions,
    },
    recentActions: recentActions.map(serializeAuditLog),
  };
};
