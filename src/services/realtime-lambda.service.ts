import { Buffer } from "node:buffer";
import { Sha256 } from "@aws-crypto/sha256-js";
import { HttpRequest } from "@smithy/protocol-http";
import { SignatureV4 } from "@smithy/signature-v4";
import { ENV } from "../config/env";
import {
  RealtimeConnectionModel,
  type RealtimeConnectionRecord,
} from "../model/realtimeConnection.model";
import { UserRole } from "../types/userType";
import { AppError } from "../utils/AppError";
import { verifyAccessToken } from "./auth-core.service";

type RealtimeScope = "branch" | "restaurant" | "order" | "user";

type LambdaRealtimeEvent = {
  body?: string | null;
  isBase64Encoded?: boolean;
  queryStringParameters?: Record<string, string | undefined> | null;
  headers?: Record<string, string | undefined> | null;
  requestContext?: {
    routeKey?: string;
    connectionId?: string;
    domainName?: string;
    stage?: string;
    eventType?: string;
  } | null;
};

type LambdaRealtimeRequestContext = NonNullable<
  LambdaRealtimeEvent["requestContext"]
>;

type WebSocketConnectionClaims = {
  userId: string;
  role: UserRole;
  restaurantId?: string;
  branchIds: string[];
};

type LambdaRealtimeMessage = {
  event: string;
  payload: unknown;
  sentAt: string;
};

const logRealtimeInfo = (
  message: string,
  details: Record<string, unknown> = {},
) => {
  console.info(`[realtime] ${message}`, details);
};

const logRealtimeWarn = (
  message: string,
  details: Record<string, unknown> = {},
) => {
  console.warn(`[realtime] ${message}`, details);
};

const logRealtimeError = (
  message: string,
  details: Record<string, unknown> = {},
) => {
  console.error(`[realtime] ${message}`, details);
};

const buildManagementEndpoint = (input: { domainName: string; stage: string }) => {
  const configuredEndpoint = ENV.REALTIME_WS_MANAGEMENT_ENDPOINT.trim();
  if (configuredEndpoint) {
    return configuredEndpoint.replace(/\/+$/, "");
  }

  const normalizedBase = `${
    input.domainName.startsWith("http://") || input.domainName.startsWith("https://")
      ? input.domainName
      : `https://${input.domainName}`
  }`.replace(/\/+$/, "");

  if (!input.stage || input.stage === "$default") {
    return normalizedBase;
  }

  return `${normalizedBase}/${input.stage}`;
};

const decodeRealtimeBody = (event: LambdaRealtimeEvent) => {
  if (!event.body) {
    return {};
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  try {
    const parsed = JSON.parse(rawBody);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

const getRouteKeyFromPayload = (payload: Record<string, unknown>) => {
  const action = payload.action;
  if (typeof action === "string" && action.trim()) {
    return action.trim();
  }

  return "";
};

const extractTokenFromEvent = (event: LambdaRealtimeEvent) => {
  const queryToken =
    event.queryStringParameters?.token?.trim() ||
    event.queryStringParameters?.accessToken?.trim();
  if (queryToken) {
    return queryToken;
  }

  const authorizationHeader =
    event.headers?.authorization?.trim() || event.headers?.Authorization?.trim();
  if (authorizationHeader?.startsWith("Bearer ")) {
    return authorizationHeader.slice("Bearer ".length).trim();
  }

  return "";
};

const decodeConnectionClaims = (event: LambdaRealtimeEvent): WebSocketConnectionClaims | null => {
  const token = extractTokenFromEvent(event);
  if (!token) {
    return null;
  }

  const decoded = verifyAccessToken(token);
  return {
    userId: decoded.userId,
    role: decoded.role,
    ...(decoded.restroId ? { restaurantId: decoded.restroId } : {}),
    branchIds: decoded.branchIds ?? [],
  };
};

const getSubscriptionValue = (
  payload: Record<string, unknown>,
  key: string,
) => {
  const directValue = payload[key];
  if (typeof directValue === "string" && directValue.trim()) {
    return directValue.trim();
  }

  const nestedPayload = payload.payload;
  if (
    nestedPayload &&
    typeof nestedPayload === "object" &&
    !Array.isArray(nestedPayload)
  ) {
    const nestedValue = (nestedPayload as Record<string, unknown>)[key];
    if (typeof nestedValue === "string" && nestedValue.trim()) {
      return nestedValue.trim();
    }
  }

  return "";
};

const getAwsCredentials = () => {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim();

  if (!accessKeyId || !secretAccessKey) {
    throw new AppError(
      "AWS credentials are missing for Lambda realtime delivery.",
      500,
    );
  }

  return {
    accessKeyId,
    secretAccessKey,
    ...(process.env.AWS_SESSION_TOKEN?.trim()
      ? { sessionToken: process.env.AWS_SESSION_TOKEN.trim() }
      : {}),
  };
};

const signRealtimeRequest = async (input: {
  url: URL;
  body: string;
}) => {
  const signer = new SignatureV4({
    credentials: getAwsCredentials(),
    region: ENV.AWS_REGION,
    service: "execute-api",
    sha256: Sha256,
  });

  const signedRequest = await signer.sign(
    new HttpRequest({
      protocol: input.url.protocol,
      hostname: input.url.hostname,
      port: input.url.port ? Number(input.url.port) : undefined,
      method: "POST",
      path: `${input.url.pathname}${input.url.search}`,
      headers: {
        "content-type": "application/json",
        host: input.url.host,
      },
      body: input.body,
    }),
  );

  return Object.entries(signedRequest.headers).reduce<Record<string, string>>(
    (headers, [key, value]) => {
      if (typeof value === "string") {
        headers[key] = value;
      }
      return headers;
    },
    {},
  );
};

const sendMessageToConnection = async (input: {
  connectionId: string;
  managementEndpoint: string;
  message: LambdaRealtimeMessage;
}) => {
  const endpoint = input.managementEndpoint.replace(/\/+$/, "");
  const url = new URL(
    `${endpoint}/@connections/${encodeURIComponent(input.connectionId)}`,
  );
  const body = JSON.stringify(input.message);
  const headers = await signRealtimeRequest({ url, body });

  const response = await fetch(url, {
    method: "POST",
    headers,
    body,
  });

  if (response.status === 404 || response.status === 410) {
    await RealtimeConnectionModel.deleteOne({
      connectionId: input.connectionId,
    }).catch(() => undefined);
    return false;
  }

  if (!response.ok) {
    const responseBody = await response.text().catch(() => "");
    throw new AppError(
      `Lambda realtime delivery failed with status ${response.status}${responseBody ? `: ${responseBody}` : "."}`,
      502,
    );
  }

  return true;
};

const touchConnection = async (connectionId: string) => {
  await RealtimeConnectionModel.updateOne(
    { connectionId },
    { $set: { lastSeenAt: new Date() } },
  );
};

const registerConnection = async (
  requestContext: LambdaRealtimeRequestContext,
  claims: WebSocketConnectionClaims | null,
) => {
  if (
    !requestContext.connectionId ||
    !requestContext.domainName ||
    !requestContext.stage
  ) {
    throw new AppError("Invalid Lambda realtime connection context.", 400);
  }

  const now = new Date();
  const managementEndpoint = buildManagementEndpoint({
    domainName: requestContext.domainName,
    stage: requestContext.stage,
  });

  await RealtimeConnectionModel.findOneAndUpdate(
    { connectionId: requestContext.connectionId },
    {
      $set: {
        managementEndpoint,
        userId: claims?.userId ?? null,
        role: claims?.role ?? null,
        restaurantId: claims?.restaurantId ?? null,
        branchIds: claims?.branchIds ?? [],
        subscribedRestaurantIds: claims?.restaurantId ? [claims.restaurantId] : [],
        subscribedBranchIds: claims?.branchIds ?? [],
        subscribedOrderIds: [],
        connectedAt: now,
        lastSeenAt: now,
      },
    },
    {
      upsert: true,
      new: true,
      setDefaultsOnInsert: true,
    },
  );

  logRealtimeInfo("connection registered", {
    connectionId: requestContext.connectionId,
    routeKey: requestContext.routeKey ?? "$connect",
    userId: claims?.userId ?? null,
    restaurantId: claims?.restaurantId ?? null,
    branchCount: claims?.branchIds.length ?? 0,
    managementEndpoint,
  });
};

const removeConnection = async (connectionId: string) => {
  await RealtimeConnectionModel.deleteOne({ connectionId });
  logRealtimeInfo("connection removed", { connectionId });
};

const subscribeConnectionToOrder = async (connectionId: string, orderId: string) => {
  await RealtimeConnectionModel.updateOne(
    { connectionId },
    {
      $addToSet: { subscribedOrderIds: orderId },
      $set: { lastSeenAt: new Date() },
    },
  );

  logRealtimeInfo("order subscribed", {
    connectionId,
    orderId,
  });
};

const subscribeConnectionToBranch = async (connectionId: string, branchId: string) => {
  const connection = await RealtimeConnectionModel.findOne({
    connectionId,
  }).lean<RealtimeConnectionRecord | null>();
  if (!connection) {
    throw new AppError("Realtime connection not found.", 404);
  }

  if (!connection.branchIds.includes(branchId)) {
    throw new AppError("Forbidden branch subscription.", 403);
  }

  await RealtimeConnectionModel.updateOne(
    { connectionId },
    {
      $addToSet: { subscribedBranchIds: branchId },
      $set: { lastSeenAt: new Date() },
    },
  );

  logRealtimeInfo("branch subscribed", {
    connectionId,
    branchId,
  });
};

const subscribeConnectionToRestaurant = async (
  connectionId: string,
  restaurantId: string,
) => {
  const connection = await RealtimeConnectionModel.findOne({
    connectionId,
  }).lean<RealtimeConnectionRecord | null>();
  if (!connection) {
    throw new AppError("Realtime connection not found.", 404);
  }

  if (!connection.restaurantId || connection.restaurantId !== restaurantId) {
    throw new AppError("Forbidden restaurant subscription.", 403);
  }

  await RealtimeConnectionModel.updateOne(
    { connectionId },
    {
      $addToSet: { subscribedRestaurantIds: restaurantId },
      $set: { lastSeenAt: new Date() },
    },
  );

  logRealtimeInfo("restaurant subscribed", {
    connectionId,
    restaurantId,
  });
};

const handleSubscriptionRoute = async (
  routeKey: string,
  connectionId: string,
  payload: Record<string, unknown>,
) => {
  if (routeKey === "order.subscribe") {
    const orderId = getSubscriptionValue(payload, "orderId");
    if (orderId) {
      await subscribeConnectionToOrder(connectionId, orderId);
    } else {
      logRealtimeWarn("order subscribe received without orderId", {
        connectionId,
        routeKey,
        payload,
      });
      await touchConnection(connectionId);
    }
    return;
  }

  if (routeKey === "branch.subscribe") {
    const branchId = getSubscriptionValue(payload, "branchId");
    if (branchId) {
      await subscribeConnectionToBranch(connectionId, branchId);
    } else {
      logRealtimeWarn("branch subscribe received without branchId", {
        connectionId,
        routeKey,
        payload,
      });
      await touchConnection(connectionId);
    }
    return;
  }

  if (routeKey === "restaurant.subscribe") {
    const restaurantId = getSubscriptionValue(payload, "restaurantId");
    if (restaurantId) {
      await subscribeConnectionToRestaurant(connectionId, restaurantId);
    } else {
      logRealtimeWarn("restaurant subscribe received without restaurantId", {
        connectionId,
        routeKey,
        payload,
      });
      await touchConnection(connectionId);
    }
    return;
  }

  logRealtimeInfo("unhandled realtime route touched connection", {
    connectionId,
    routeKey,
    payloadKeys: Object.keys(payload),
  });
  await touchConnection(connectionId);
};

const getRealtimeQuery = (scope: RealtimeScope, targetId: string) => {
  if (scope === "user") {
    return { userId: targetId };
  }

  if (scope === "restaurant") {
    return { subscribedRestaurantIds: targetId };
  }

  if (scope === "branch") {
    return { subscribedBranchIds: targetId };
  }

  return { subscribedOrderIds: targetId };
};

export const emitRealtimeLambdaEvent = async (input: {
  scope: RealtimeScope;
  targetId: string;
  event: string;
  payload: unknown;
}) => {
  const connections = await RealtimeConnectionModel.find(
    getRealtimeQuery(input.scope, input.targetId),
  )
    .select({
      connectionId: 1,
      managementEndpoint: 1,
    })
    .lean<Array<Pick<RealtimeConnectionRecord, "connectionId" | "managementEndpoint">>>();

  if (connections.length === 0) {
    logRealtimeWarn("emit skipped with no matching connections", {
      scope: input.scope,
      targetId: input.targetId,
      event: input.event,
    });
    return 0;
  }

  const message: LambdaRealtimeMessage = {
    event: input.event,
    payload: input.payload,
    sentAt: new Date().toISOString(),
  };

  const deliveries = await Promise.allSettled(
    connections.map((connection: Pick<RealtimeConnectionRecord, "connectionId" | "managementEndpoint">) =>
      sendMessageToConnection({
        connectionId: connection.connectionId,
        managementEndpoint: connection.managementEndpoint,
        message,
      }),
    ),
  );

  const successCount = deliveries.filter(
    (delivery: PromiseSettledResult<boolean>) => delivery.status === "fulfilled",
  ).length;

  const failedDeliveries = deliveries
    .filter(
      (delivery): delivery is PromiseRejectedResult => delivery.status === "rejected",
    )
    .map((delivery) =>
      delivery.reason instanceof Error ? delivery.reason.message : String(delivery.reason),
    );

  logRealtimeInfo("emit attempted", {
    scope: input.scope,
    targetId: input.targetId,
    event: input.event,
    matchedConnections: connections.length,
    deliveredConnections: successCount,
    failedConnections: failedDeliveries.length,
  });

  if (failedDeliveries.length > 0) {
    logRealtimeError("emit failures detected", {
      scope: input.scope,
      targetId: input.targetId,
      event: input.event,
      failedDeliveries,
    });
  }

  return successCount;
};

export const isRealtimeWebSocketEvent = (
  event: unknown,
): event is LambdaRealtimeEvent => {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    return false;
  }

  const requestContext = (event as LambdaRealtimeEvent).requestContext;
  return Boolean(
    requestContext &&
      typeof requestContext === "object" &&
      typeof requestContext.routeKey === "string" &&
      typeof requestContext.connectionId === "string",
  );
};

export const handleRealtimeWebSocketEvent = async (
  event: LambdaRealtimeEvent,
) => {
  const routeKey = event.requestContext?.routeKey ?? "$default";
  const connectionId = event.requestContext?.connectionId;

  if (!connectionId) {
    return {
      statusCode: 400,
      body: JSON.stringify({ message: "Missing realtime connection id." }),
    };
  }

  try {
    if (routeKey === "$connect") {
      const claims = decodeConnectionClaims(event);
      await registerConnection(event.requestContext ?? {}, claims);

      return {
        statusCode: 200,
        body: JSON.stringify({ message: "Realtime connected." }),
      };
    }

    if (routeKey === "$disconnect") {
      await removeConnection(connectionId);
      return {
        statusCode: 200,
        body: JSON.stringify({ message: "Realtime disconnected." }),
      };
    }

    const payload = decodeRealtimeBody(event);
    const effectiveRouteKey =
      routeKey === "$default" ? getRouteKeyFromPayload(payload) || routeKey : routeKey;

    logRealtimeInfo("websocket message received", {
      connectionId,
      routeKey,
      effectiveRouteKey,
      payloadKeys: Object.keys(payload),
    });

    await handleSubscriptionRoute(effectiveRouteKey, connectionId, payload);

    return {
      statusCode: 200,
      body: JSON.stringify({ message: "Realtime message handled." }),
    };
  } catch (error) {
    if (error instanceof AppError) {
      logRealtimeWarn("websocket app error", {
        connectionId,
        routeKey,
        statusCode: error.statusCode,
        message: error.message,
        details: error.details,
      });
      return {
        statusCode: error.statusCode,
        body: JSON.stringify({
          message: error.message,
          details: error.details,
        }),
      };
    }

    const message =
      error instanceof Error ? error.message : "Realtime websocket request failed.";

    logRealtimeError("websocket unexpected error", {
      connectionId,
      routeKey,
      message,
    });

    return {
      statusCode: 500,
      body: JSON.stringify({ message }),
    };
  }
};
