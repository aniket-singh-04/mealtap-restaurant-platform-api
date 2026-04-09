import { randomUUID } from "crypto";
import { Types } from "mongoose";
import { RestaurantModel } from "../model/restaurant.model";

const LOCK_DURATION_MS = 2 * 60 * 1000;

const normalizeOperationLockDate = (value: unknown) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }

  if (typeof value === "string" || typeof value === "number") {
    const parsedDate = new Date(value);
    if (!Number.isNaN(parsedDate.getTime())) {
      return parsedDate;
    }
  }

  return undefined;
};

const normalizeStoredOperationLock = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const token =
    typeof record.token === "string" && record.token.trim()
      ? record.token.trim()
      : undefined;
  const operationType =
    typeof record.operationType === "string" && record.operationType.trim()
      ? record.operationType.trim()
      : undefined;
  const acquiredAt = normalizeOperationLockDate(record.acquiredAt);
  const expiresAt = normalizeOperationLockDate(record.expiresAt);

  if (!token && !operationType && !acquiredAt && !expiresAt) {
    return undefined;
  }

  return {
    ...(token ? { token } : {}),
    ...(operationType ? { operationType } : {}),
    ...(acquiredAt ? { acquiredAt } : {}),
    ...(expiresAt ? { expiresAt } : {}),
  };
};

export const sanitizeStoredPaymentConnectionLock = async (restaurantId: string) => {
  if (!Types.ObjectId.isValid(restaurantId)) {
    return;
  }

  const objectId = new Types.ObjectId(restaurantId);
  const rawRestaurant = await RestaurantModel.collection.findOne(
    { _id: objectId },
    { projection: { paymentConnection: 1 } },
  );

  const rawPaymentConnection =
    rawRestaurant?.paymentConnection &&
    typeof rawRestaurant.paymentConnection === "object" &&
    !Array.isArray(rawRestaurant.paymentConnection)
      ? (rawRestaurant.paymentConnection as Record<string, unknown>)
      : undefined;

  if (
    !rawPaymentConnection ||
    !Object.prototype.hasOwnProperty.call(rawPaymentConnection, "operationLock")
  ) {
    return;
  }

  const rawOperationLock = rawPaymentConnection.operationLock;
  const normalizedOperationLock = normalizeStoredOperationLock(rawOperationLock);

  if (!normalizedOperationLock) {
    await RestaurantModel.collection.updateOne(
      { _id: objectId },
      {
        $unset: {
          "paymentConnection.operationLock": 1,
        },
      },
    );
    return;
  }

  if (JSON.stringify(rawOperationLock) === JSON.stringify(normalizedOperationLock)) {
    return;
  }

  await RestaurantModel.collection.updateOne(
    { _id: objectId },
    {
      $set: {
        "paymentConnection.operationLock": normalizedOperationLock,
      },
    },
  );
};

export const acquirePaymentConnectionLock = async (
  restaurantId: string,
  operationType: string,
) => {
  await sanitizeStoredPaymentConnectionLock(restaurantId);

  const lockToken = randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + LOCK_DURATION_MS);
  const objectId = new Types.ObjectId(restaurantId);

  const updateResult = await RestaurantModel.collection.updateOne(
    {
      _id: objectId,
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
  );

  if (updateResult.matchedCount === 0) {
    return {
      restaurant: null,
      lockToken,
    };
  }

  const restaurant = await RestaurantModel.findOne({
    _id: objectId,
    "paymentConnection.operationLock.token": lockToken,
  });

  return {
    restaurant,
    lockToken,
  };
};

export const releasePaymentConnectionLock = async (restaurantId: string, lockToken: string) =>
  RestaurantModel.collection.updateOne(
    {
      _id: new Types.ObjectId(restaurantId),
      "paymentConnection.operationLock.token": lockToken,
    },
    {
      $unset: {
        "paymentConnection.operationLock": 1,
      },
    },
  );
