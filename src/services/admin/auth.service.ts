import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Request } from "express";
import { randomUUID } from "crypto";
import { Types } from "mongoose";
import { ENV } from "../../config/env";
import { AdminModel } from "../../model/admin.model";
import { AdminSessionModel } from "../../model/adminSession.model";
import {
  AdminActionStatus,
  AdminActionType,
  AdminRole,
  type PlatformAdminUser,
} from "../../types/admin.types";
import { AppError } from "../../utils/AppError";
import { normalizeEmail, sha256 } from "../../utils/security";
import { recordAdminActionService } from "./audit.service";

type AdminAccessTokenPayload = {
  adminId: string;
  sessionId: string;
  role: AdminRole;
};

type AdminRefreshTokenPayload = {
  adminId: string;
  sessionId: string;
  jti: string;
};

const ADMIN_ACCESS_ISSUER = `${ENV.APP_NAME}-admin-access`;
const ADMIN_REFRESH_ISSUER = `${ENV.APP_NAME}-admin-refresh`;

const getExpiryDate = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

const normalizeJwtError = (
  error: unknown,
  messages: { expired: string; invalid: string },
) => {
  if (error instanceof AppError) {
    return error;
  }

  if (error instanceof Error) {
    if (error.name === "TokenExpiredError") {
      return new AppError(messages.expired, 401);
    }

    if (error.name === "JsonWebTokenError" || error.name === "NotBeforeError") {
      return new AppError(messages.invalid, 401);
    }

    return error;
  }

  return new AppError(messages.invalid, 401);
};

const getRequestFingerprint = (req: Request) => ({
  userAgentHash: req.headers["user-agent"] ? sha256(String(req.headers["user-agent"])) : undefined,
  ipHash: req.ip ? sha256(req.ip) : undefined,
});

const serializeAdmin = (admin: {
  _id: Types.ObjectId;
  email: string;
  role: AdminRole;
  isActive?: boolean;
  lastLoginAt?: Date | null;
}): PlatformAdminUser => ({
  id: admin._id.toString(),
  email: admin.email,
  role: admin.role,
  isActive: admin.isActive ?? true,
  lastLoginAt: admin.lastLoginAt ?? null,
});

const signAdminAccessToken = (payload: AdminAccessTokenPayload) =>
  jwt.sign(payload, ENV.ADMIN_JWT_ACCESS_SECRET, {
    expiresIn: `${ENV.ADMIN_ACCESS_TOKEN_TTL_MINUTES}m`,
    issuer: ADMIN_ACCESS_ISSUER,
  });

const signAdminRefreshToken = (payload: AdminRefreshTokenPayload) =>
  jwt.sign(payload, ENV.ADMIN_JWT_REFRESH_SECRET, {
    expiresIn: `${ENV.ADMIN_REFRESH_TOKEN_TTL_DAYS}d`,
    issuer: ADMIN_REFRESH_ISSUER,
  });

const createAdminSessionPair = async (req: Request, admin: {
  _id: Types.ObjectId;
  role: AdminRole;
}) => {
  const jti = randomUUID();
  const expiresAt = getExpiryDate(ENV.ADMIN_REFRESH_TOKEN_TTL_DAYS);
  const session = await AdminSessionModel.create({
    adminId: admin._id,
    refreshTokenHash: "pending",
    jti,
    expiresAt,
    ...getRequestFingerprint(req),
  });

  const refreshToken = signAdminRefreshToken({
    adminId: admin._id.toString(),
    sessionId: session._id.toString(),
    jti,
  });

  session.refreshTokenHash = sha256(refreshToken);
  await session.save();

  const accessToken = signAdminAccessToken({
    adminId: admin._id.toString(),
    sessionId: session._id.toString(),
    role: admin.role,
  });

  return {
    accessToken,
    refreshToken,
  };
};

export const verifyAdminAccessToken = (token: string) => {
  try {
    return jwt.verify(token, ENV.ADMIN_JWT_ACCESS_SECRET, {
      issuer: ADMIN_ACCESS_ISSUER,
    }) as AdminAccessTokenPayload;
  } catch (error) {
    throw normalizeJwtError(error, {
      expired: "Admin session expired",
      invalid: "Unauthorized",
    });
  }
};

export const verifyAdminRefreshToken = (token: string) => {
  try {
    return jwt.verify(token, ENV.ADMIN_JWT_REFRESH_SECRET, {
      issuer: ADMIN_REFRESH_ISSUER,
    }) as AdminRefreshTokenPayload;
  } catch (error) {
    throw normalizeJwtError(error, {
      expired: "Admin session expired",
      invalid: "Admin session invalidated",
    });
  }
};

export const adminLoginService = async (
  req: Request,
  input: {
    email: string;
    password: string;
  },
) => {
  const normalizedEmail = normalizeEmail(input.email);
  const admin = await AdminModel.findOne({ email: normalizedEmail }).select("+password");
  const invalidCredentialsError = new AppError("Invalid credentials", 401);

  if (!admin || !admin.isActive) {
    await recordAdminActionService(req, {
      actionType: AdminActionType.LOGIN_FAILURE,
      targetType: "AUTH",
      targetId: normalizedEmail,
      status: AdminActionStatus.FAILED,
      metadata: {
        email: normalizedEmail,
      },
    });
    throw invalidCredentialsError;
  }

  const isMatch = await bcrypt.compare(input.password, admin.password);
  if (!isMatch) {
    await recordAdminActionService(req, {
      adminId: admin._id.toString(),
      actionType: AdminActionType.LOGIN_FAILURE,
      targetType: "AUTH",
      targetId: admin._id.toString(),
      status: AdminActionStatus.FAILED,
      metadata: {
        email: normalizedEmail,
      },
    });
    throw invalidCredentialsError;
  }

  admin.lastLoginAt = new Date();
  await admin.save();

  const sessionPair = await createAdminSessionPair(req, admin);

  await recordAdminActionService(req, {
    adminId: admin._id.toString(),
    actionType: AdminActionType.LOGIN_SUCCESS,
    targetType: "AUTH",
    targetId: admin._id.toString(),
    status: AdminActionStatus.SUCCESS,
    metadata: {
      email: normalizedEmail,
    },
  });

  return {
    ...sessionPair,
    admin: serializeAdmin(admin),
  };
};

export const adminRefreshSessionService = async (req: Request, refreshToken: string) => {
  const decoded = verifyAdminRefreshToken(refreshToken);
  const session = await AdminSessionModel.findById(decoded.sessionId);

  if (!session || session.revokedAt) {
    throw new AppError("Admin session expired", 401);
  }

  if (session.jti !== decoded.jti || session.refreshTokenHash !== sha256(refreshToken)) {
    session.revokedAt = new Date();
    await session.save();
    throw new AppError("Admin session invalidated", 401);
  }

  if (session.expiresAt.getTime() <= Date.now()) {
    session.revokedAt = new Date();
    await session.save();
    throw new AppError("Admin session expired", 401);
  }

  const admin = await AdminModel.findById(decoded.adminId);
  if (!admin || !admin.isActive) {
    throw new AppError("Unauthorized", 401);
  }

  const nextJti = randomUUID();
  const nextRefreshToken = signAdminRefreshToken({
    adminId: decoded.adminId,
    sessionId: decoded.sessionId,
    jti: nextJti,
  });

  session.jti = nextJti;
  session.refreshTokenHash = sha256(nextRefreshToken);
  session.rotatedAt = new Date();
  await session.save();

  await recordAdminActionService(req, {
    adminId: admin._id.toString(),
    actionType: AdminActionType.TOKEN_REFRESH,
    targetType: "AUTH",
    targetId: admin._id.toString(),
    status: AdminActionStatus.SUCCESS,
  });

  return {
    accessToken: signAdminAccessToken({
      adminId: admin._id.toString(),
      sessionId: session._id.toString(),
      role: admin.role,
    }),
    refreshToken: nextRefreshToken,
    admin: serializeAdmin(admin),
  };
};

export const adminMeService = async (accessToken: string) => {
  const decoded = verifyAdminAccessToken(accessToken);
  const session = await AdminSessionModel.findById(decoded.sessionId)
    .select("revokedAt expiresAt")
    .lean();
  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
    throw new AppError("Unauthorized", 401);
  }

  const admin = await AdminModel.findById(decoded.adminId);

  if (!admin || !admin.isActive) {
    throw new AppError("Unauthorized", 401);
  }

  return serializeAdmin(admin);
};

export const adminLogoutService = async (
  req: Request,
  token: string,
  isRefreshToken = false,
) => {
  const decoded = isRefreshToken
    ? verifyAdminRefreshToken(token)
    : verifyAdminAccessToken(token);

  await AdminSessionModel.findByIdAndUpdate(decoded.sessionId, { revokedAt: new Date() });

  await recordAdminActionService(req, {
    adminId: decoded.adminId,
    actionType: AdminActionType.LOGOUT,
    targetType: "AUTH",
    targetId: decoded.adminId,
    status: AdminActionStatus.SUCCESS,
  });
};
