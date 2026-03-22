import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Request } from "express";
import { randomUUID } from "crypto";
import { Types } from "mongoose";
import { ENV } from "../config/env";
import { EmailVerificationTokenModel } from "../model/emailVerificationToken.model";
import Session from "../model/session.model";
import { UserModel } from "../model/user.model";
import { IUser, UserRole, UserStatus } from "../types/userType";
import { AppError } from "../utils/AppError";
import { normalizeEmail, sha256, generateOpaqueToken } from "../utils/security";
import { createManagedUserService } from "./user.service";
import { sendMail } from "./mail.service";

type AccessTokenPayload = {
  userId: string;
  sessionId: string;
  role: UserRole;
  restroId?: string;
  branchIds?: string[];
};

type RefreshTokenPayload = {
  userId: string;
  sessionId: string;
  jti: string;
};

const ACCESS_ISSUER = `${ENV.APP_NAME}-access`;
const REFRESH_ISSUER = `${ENV.APP_NAME}-refresh`;

const getExpiryDate = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

const getRequestFingerprint = (req: Request) => ({
  userAgentHash: req.headers["user-agent"] ? sha256(String(req.headers["user-agent"])) : undefined,
  ipHash: req.ip ? sha256(req.ip) : undefined,
});

const buildAccessPayload = (user: {
  _id: Types.ObjectId;
  role: UserRole;
  restroId?: Types.ObjectId;
  branchIds?: Types.ObjectId[] | null;
}, sessionId: string): AccessTokenPayload => ({
  userId: user._id.toString(),
  sessionId,
  role: user.role,
  ...(user.restroId ? { restroId: user.restroId.toString() } : {}),
  ...(user.branchIds ? { branchIds: user.branchIds.map((id) => id.toString()) } : {}),
});

const signAccessToken = (payload: AccessTokenPayload) =>
  jwt.sign(payload, ENV.JWT_ACCESS_SECRET, {
    expiresIn: `${ENV.ACCESS_TOKEN_TTL_MINUTES}m`,
    issuer: ACCESS_ISSUER,
  });

const signRefreshToken = (payload: RefreshTokenPayload) =>
  jwt.sign(payload, ENV.JWT_REFRESH_SECRET, {
    expiresIn: `${ENV.REFRESH_TOKEN_TTL_DAYS}d`,
    issuer: REFRESH_ISSUER,
  });

const serializeUser = (user: {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  restroId?: Types.ObjectId;
  branchIds?: Array<Types.ObjectId | { _id: Types.ObjectId; name?: string }> | null;
  gstNumber?: string;
  emailVerifiedAt?: Date | null;
  status?: UserStatus;
}) => ({
  id: user._id.toString(),
  _id: user._id.toString(),
  name: user.name,
  email: user.email,
  phone: user.phone ?? "",
  role: user.role,
  restroId: user.restroId?.toString() ?? null,
  branchIds: (user.branchIds ?? []).map((branch) =>
    branch instanceof Types.ObjectId
      ? { _id: branch.toString(), name: branch.toString() }
      : { _id: branch._id.toString(), name: branch.name ?? "Branch" },
  ),
  gstNumber: user.gstNumber,
  emailVerifiedAt: user.emailVerifiedAt ?? null,
  status: user.status ?? UserStatus.ACTIVE,
});

const createSessionPair = async (req: Request, user: {
  _id: Types.ObjectId;
  role: UserRole;
  restroId?: Types.ObjectId;
  branchIds?: Types.ObjectId[] | null;
}) => {
  const jti = randomUUID();
  const expiresAt = getExpiryDate(ENV.REFRESH_TOKEN_TTL_DAYS);
  const session = await Session.create({
    userId: user._id,
    refreshTokenHash: "pending",
    jti,
    expiresAt,
    ...getRequestFingerprint(req),
  });

  const refreshToken = signRefreshToken({
    userId: user._id.toString(),
    sessionId: session._id.toString(),
    jti,
  });

  session.refreshTokenHash = sha256(refreshToken);
  await session.save();

  const accessToken = signAccessToken(buildAccessPayload(user, session._id.toString()));

  return {
    sessionId: session._id.toString(),
    accessToken,
    refreshToken,
  };
};

export const generateToken = (payload: { userId: string; sessionId: string }) =>
  signAccessToken({
    ...payload,
    role: UserRole.CUSTOMER,
  });

export const verifyAccessToken = (token: string) =>
  jwt.verify(token, ENV.JWT_ACCESS_SECRET, {
    issuer: ACCESS_ISSUER,
  }) as AccessTokenPayload;

export const verifyRefreshToken = (token: string) =>
  jwt.verify(token, ENV.JWT_REFRESH_SECRET, {
    issuer: REFRESH_ISSUER,
  }) as RefreshTokenPayload;

export const verifyToken = verifyAccessToken;

export const registerService = async (payload: IUser) => {
  const email = normalizeEmail(payload.email);
  const existingUser = await UserModel.findOne({ email });
  if (existingUser) {
    throw new AppError("Email already registered", 400);
  }

  if (![UserRole.CUSTOMER, UserRole.RESTRO_OWNER].includes(payload.role)) {
    throw new AppError("Only customers and restaurant owners can self-register", 403);
  }

  const password = await bcrypt.hash(payload.password, 12);

  const user = await UserModel.create({
    name: payload.name.trim(),
    email,
    phone: payload.phone?.trim(),
    password,
    role: payload.role,
    gstNumber: payload.gstNumber?.trim(),
    isActive: true,
    status: UserStatus.ACTIVE,
  });

  await requestEmailVerificationService(user._id.toString());

  return {
    user: serializeUser(user),
  };
};

export const loginService = async (
  req: Request,
  email: string | undefined,
  password: string,
  phone?: string,
) => {
  const query: Record<string, string> = {};
  if (email?.trim()) query.email = normalizeEmail(email);
  if (phone?.trim()) query.phone = phone.trim();

  if (!query.email && !query.phone) {
    throw new AppError("Email or phone is required", 400);
  }

  const user = await UserModel.findOne(query).select("+password");
  if (!user) {
    throw new AppError("Invalid credentials", 401);
  }
  if (!user.isActive || user.status === UserStatus.DISABLED) {
    throw new AppError("Account is disabled", 403);
  }

  const isMatch = await bcrypt.compare(password, user.password);
  if (!isMatch) {
    throw new AppError("Invalid credentials", 401);
  }

  const activeSessions = await Session.find({
    userId: user._id,
    revokedAt: null,
  }).sort({ createdAt: 1 });

  if (activeSessions.length >= 5) {
    await Session.findByIdAndUpdate(activeSessions[0]?._id, { revokedAt: new Date() });
  }

  user.lastLoginAt = new Date();
  await user.save();

  const sessionPair = await createSessionPair(req, user);

  return {
    ...sessionPair,
    user: serializeUser(user),
  };
};

export const refreshSessionService = async (refreshToken: string) => {
  const decoded = verifyRefreshToken(refreshToken);

  const session = await Session.findById(decoded.sessionId);
  if (!session || session.revokedAt || session.jti !== decoded.jti) {
    throw new AppError("Session expired", 401);
  }
  if (session.refreshTokenHash !== sha256(refreshToken)) {
    session.revokedAt = new Date();
    await session.save();
    throw new AppError("Session invalidated", 401);
  }
  if (session.expiresAt.getTime() <= Date.now()) {
    session.revokedAt = new Date();
    await session.save();
    throw new AppError("Session expired", 401);
  }

  const user = await UserModel.findById(decoded.userId).populate({
    path: "branchIds",
    select: "name _id",
  });
  if (!user || !user.isActive) {
    throw new AppError("User not found", 401);
  }

  const nextJti = randomUUID();
  const nextRefreshToken = signRefreshToken({
    userId: decoded.userId,
    sessionId: decoded.sessionId,
    jti: nextJti,
  });

  session.jti = nextJti;
  session.refreshTokenHash = sha256(nextRefreshToken);
  session.rotatedAt = new Date();
  await session.save();

  return {
    accessToken: signAccessToken(buildAccessPayload(user, session._id.toString())),
    refreshToken: nextRefreshToken,
    user: serializeUser(user),
  };
};

export const authMeService = async (accessToken: string) => {
  const decoded = verifyAccessToken(accessToken);
  const user = await UserModel.findById(decoded.userId)
    .select("-password")
    .populate({ path: "branchIds", select: "name _id" });

  if (!user || !user.isActive) {
    throw new AppError("Unauthorized", 401);
  }

  return serializeUser(user);
};

export const logoutService = async (token: string, isRefreshToken = false) => {
  const decoded = isRefreshToken ? verifyRefreshToken(token) : verifyAccessToken(token);
  await Session.findByIdAndUpdate(decoded.sessionId, { revokedAt: new Date() });
  return { message: "Logged out successfully" };
};

export const requestEmailVerificationService = async (userId: string) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError("Invalid userId", 400);
  }

  const user = await UserModel.findById(userId);
  if (!user) {
    throw new AppError("User not found", 404);
  }
  if (user.emailVerifiedAt) {
    return { message: "Email already verified" };
  }

  const rawToken = generateOpaqueToken(24);
  await EmailVerificationTokenModel.deleteMany({ userId: user._id, consumedAt: null });
  await EmailVerificationTokenModel.create({
    userId: user._id,
    tokenHash: sha256(rawToken),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  });

  const verificationUrl = `${ENV.APP_BASE_URL}/verify-email?userId=${user._id.toString()}&token=${rawToken}`;
  await sendMail({
    to: user.email,
    subject: "Verify your account",
    text: `Verify your account: ${verificationUrl}`,
    html: `<p>Verify your account by clicking <a href="${verificationUrl}">this link</a>.</p>`,
  });

  return { message: "Verification email sent" };
};

export const confirmEmailVerificationService = async (userId: string, token: string) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError("Invalid userId", 400);
  }

  const verification = await EmailVerificationTokenModel.findOne({
    userId,
    tokenHash: sha256(token),
    consumedAt: null,
  });

  if (!verification || verification.expiresAt.getTime() <= Date.now()) {
    throw new AppError("Verification token is invalid or expired", 400);
  }

  verification.consumedAt = new Date();
  await verification.save();

  await UserModel.findByIdAndUpdate(userId, {
    emailVerifiedAt: new Date(),
  });

  return { message: "Email verified" };
};

export const createUserService = async (req: Request, payload: IUser) => {
  if (payload.role !== UserRole.BRANCH_OWNER && payload.role !== UserRole.STAFF) {
    throw new AppError("Only branch owners and staff can be created here", 400);
  }

  return createManagedUserService(req, {
    name: payload.name,
    email: payload.email,
    phone: payload.phone ?? "",
    password: payload.password,
    role: payload.role,
    ...(payload.branchIds
      ? { branchIds: payload.branchIds.map((branchId) => branchId.toString()) }
      : {}),
    ...(payload.restroId ? { restroId: payload.restroId.toString() } : {}),
    ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
  });
};
