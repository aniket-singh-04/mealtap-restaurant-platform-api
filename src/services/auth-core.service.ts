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

const normalizeJwtError = (
  error: unknown,
  messages: {
    expired: string;
    invalid: string;
  },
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

export const serializeUser = (user: {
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

const assertUniqueUserEmail = async (email: string, excludeUserId?: string) => {
  const existingUser = await UserModel.findOne({
    email,
    ...(excludeUserId ? { _id: { $ne: new Types.ObjectId(excludeUserId) } } : {}),
  }).lean();

  if (existingUser) {
    throw new AppError("Email already exists.", 400);
  }
};

const assertUniqueUserPhone = async (phone: string, excludeUserId?: string) => {
  if (!phone.trim()) {
    return;
  }

  const existingUser = await UserModel.findOne({
    phone: phone.trim(),
    ...(excludeUserId ? { _id: { $ne: new Types.ObjectId(excludeUserId) } } : {}),
  }).lean();

  if (existingUser) {
    throw new AppError("Phone number already exists.", 400);
  }
};

const loadUserForAuthPayload = (userId: string) => UserModel.findById(userId);

const sendVerificationEmail = async (input: {
  userId: string;
  email: string;
  purpose: "EMAIL_VERIFICATION" | "ACCOUNT_UPDATE";
  subject: string;
  introText: string;
  pendingName?: string;
  pendingEmail?: string;
  pendingPhone?: string;
  pendingPasswordHash?: string;
}) => {
  const rawToken = generateOpaqueToken(24);
  await EmailVerificationTokenModel.deleteMany({
    userId: input.userId,
    consumedAt: null,
    purpose: input.purpose,
  });

  await EmailVerificationTokenModel.create({
    userId: input.userId,
    tokenHash: sha256(rawToken),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    purpose: input.purpose,
    ...(input.pendingName !== undefined ? { pendingName: input.pendingName } : {}),
    ...(input.pendingEmail !== undefined ? { pendingEmail: input.pendingEmail } : {}),
    ...(input.pendingPhone !== undefined ? { pendingPhone: input.pendingPhone } : {}),
    ...(input.pendingPasswordHash !== undefined
      ? { pendingPasswordHash: input.pendingPasswordHash }
      : {}),
  });

  const verificationUrl = `${ENV.APP_BASE_URL}/verify-email?userId=${input.userId}&token=${rawToken}`;

  await sendMail({
    to: input.email,
    subject: input.subject,
    text: `${input.introText}: ${verificationUrl}`,
    html: `<p>${input.introText} by clicking <a href="${verificationUrl}">this link</a>.</p>`,
  });
};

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

export const verifyAccessToken = (token: string) => {
  try {
    return jwt.verify(token, ENV.JWT_ACCESS_SECRET, {
      issuer: ACCESS_ISSUER,
    }) as AccessTokenPayload;
  } catch (error) {
    throw normalizeJwtError(error, {
      expired: "Unauthorized",
      invalid: "Unauthorized",
    });
  }
};

export const verifyRefreshToken = (token: string) => {
  try {
    return jwt.verify(token, ENV.JWT_REFRESH_SECRET, {
      issuer: REFRESH_ISSUER,
    }) as RefreshTokenPayload;
  } catch (error) {
    throw normalizeJwtError(error, {
      expired: "Session expired",
      invalid: "Session invalidated",
    });
  }
};

export const verifyToken = verifyAccessToken;

export const registerService = async (payload: IUser) => {
  const email = normalizeEmail(payload.email);
  await assertUniqueUserEmail(email);
  await assertUniqueUserPhone(payload.phone?.trim() ?? "");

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

  const user = await UserModel.findOne(query).select("+password").populate({
    path: "branchIds",
    select: "name _id",
  });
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

  await sendVerificationEmail({
    userId: user._id.toString(),
    email: user.email,
    purpose: "EMAIL_VERIFICATION",
    subject: "Verify your account",
    introText: "Verify your account",
  });

  return { message: "Verification email sent" };
};

export const requestAccountUpdateVerificationService = async (
  userId: string,
  pendingChanges: {
    name?: string;
    email?: string;
    phone?: string;
    passwordHash?: string;
  },
) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError("Invalid userId", 400);
  }

  const user = await UserModel.findById(userId);
  if (!user) {
    throw new AppError("User not found", 404);
  }

  const targetEmail = pendingChanges.email ?? user.email;
  await sendVerificationEmail({
    userId: user._id.toString(),
    email: targetEmail,
    purpose: "ACCOUNT_UPDATE",
    subject: "Confirm your account changes",
    introText: "Confirm your account changes",
    ...(pendingChanges.name !== undefined ? { pendingName: pendingChanges.name } : {}),
    ...(pendingChanges.email !== undefined ? { pendingEmail: pendingChanges.email } : {}),
    ...(pendingChanges.phone !== undefined ? { pendingPhone: pendingChanges.phone } : {}),
    ...(pendingChanges.passwordHash !== undefined
      ? { pendingPasswordHash: pendingChanges.passwordHash }
      : {}),
  });

  return {
    message: `We sent a verification link to ${targetEmail}. Open that email to finish updating your account.`,
    targetEmail,
  };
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
  const user = await loadUserForAuthPayload(userId);
  if (!user) {
    throw new AppError("User not found", 404);
  }

  if (verification.get("purpose") === "ACCOUNT_UPDATE") {
    const nextEmail = verification.get("pendingEmail") as string | undefined;
    const nextPhone = verification.get("pendingPhone") as string | undefined;

    if (nextEmail && nextEmail !== user.email) {
      await assertUniqueUserEmail(nextEmail, userId);
    }
    if (nextPhone && nextPhone !== (user.phone ?? "")) {
      await assertUniqueUserPhone(nextPhone, userId);
    }

    if (verification.get("pendingName")) {
      user.name = String(verification.get("pendingName")).trim();
    }
    if (nextEmail) {
      user.email = nextEmail;
      user.emailVerifiedAt = new Date();
    }
    if (nextPhone !== undefined) {
      user.phone = nextPhone;
    }
    if (verification.get("pendingPasswordHash")) {
      user.password = String(verification.get("pendingPasswordHash"));
    }

    await user.save();

    return {
      message: "Your account changes have been verified and applied.",
      user: serializeUser(user),
      action: "ACCOUNT_UPDATE",
    };
  }

  user.emailVerifiedAt = new Date();
  await user.save();

  return {
    message: "Email verified.",
    user: serializeUser(user),
    action: "EMAIL_VERIFICATION",
  };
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
