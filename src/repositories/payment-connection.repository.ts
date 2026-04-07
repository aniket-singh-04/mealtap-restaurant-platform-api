import { randomUUID } from "crypto";
import { RestaurantModel } from "../model/restaurant.model";

const LOCK_DURATION_MS = 2 * 60 * 1000;

export const acquirePaymentConnectionLock = async (
  restaurantId: string,
  operationType: string,
) => {
  const lockToken = randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + LOCK_DURATION_MS);

  const restaurant = await RestaurantModel.findOneAndUpdate(
    {
      _id: restaurantId,
      $or: [
        { "paymentConnection.operationLock.expiresAt": { $exists: false } },
        { "paymentConnection.operationLock.expiresAt": null },
        { "paymentConnection.operationLock.expiresAt": { $lte: now } },
      ],
    },
    {
      $set: {
        "paymentConnection.operationLock": {
          token: lockToken,
          operationType,
          acquiredAt: now,
          expiresAt,
        },
      },
    },
    { new: true },
  );

  return {
    restaurant,
    lockToken,
  };
};

export const releasePaymentConnectionLock = async (restaurantId: string, lockToken: string) =>
  RestaurantModel.findOneAndUpdate(
    {
      _id: restaurantId,
      "paymentConnection.operationLock.token": lockToken,
    },
    {
      $set: {
        "paymentConnection.operationLock": null,
      },
    },
    { new: true },
  );
