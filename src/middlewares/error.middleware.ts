import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/AppError";

const normalizeDuplicateField = (field: string) => {
  if (field === "email") return "Email already exists.";
  if (field === "phone") return "Phone number already exists.";
  if (field === "supportEmail") return "Support email already exists.";
  if (field === "supportPhone") return "Support phone number already exists.";
  if (field === "gstNumber") return "GST number already exists.";
  return `${field} already exists.`;
};

const sendError = (
  res: Response,
  req: Request,
  statusCode: number,
  message: string,
  details?: unknown,
) =>
  res.status(statusCode).json({
    success: false,
    message,
    ...(details !== undefined ? { details } : {}),
    requestId: req.requestId,
  });

export const globalErrorHandler = (
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction,
) => {
  if (err instanceof AppError) {
    return sendError(res, req, err.statusCode, err.message, err.details);
  }

  const maybeMongoError = err as Error & {
    code?: number;
    keyPattern?: Record<string, number>;
    keyValue?: Record<string, unknown>;
    errors?: Record<string, { message?: string }>;
    path?: string;
    issues?: Array<{ path?: Array<string | number>; message?: string }>;
  };

  if (maybeMongoError.code === 11000) {
    const field = Object.keys(maybeMongoError.keyPattern ?? maybeMongoError.keyValue ?? {})[0] ?? "Field";
    return sendError(res, req, 400, normalizeDuplicateField(field));
  }

  if (err.name === "ValidationError" && maybeMongoError.errors) {
    const firstMessage = Object.values(maybeMongoError.errors)[0]?.message;
    return sendError(res, req, 400, firstMessage ?? "Validation failed.");
  }

  if (err.name === "CastError" && maybeMongoError.path) {
    return sendError(res, req, 400, `Invalid ${maybeMongoError.path}.`);
  }

  if (err.name === "ZodError" && maybeMongoError.issues?.length) {
    const fieldErrors = maybeMongoError.issues
      .filter((issue) => (issue.path?.length ?? 0) > 0)
      .map((issue) => ({
        field: issue.path?.join(".") ?? "body",
        message: issue.message ?? "Validation failed.",
      }));
    const formErrors = maybeMongoError.issues
      .filter((issue) => !issue.path?.length)
      .map((issue) => issue.message ?? "Validation failed.");

    return sendError(
      res,
      req,
      400,
      formErrors[0] ?? fieldErrors[0]?.message ?? "Validation failed.",
      {
        formErrors,
        fieldErrors,
      },
    );
  }

  const lowerCaseMessage = err.message.toLowerCase();
  if (
    lowerCaseMessage.includes("smtp") ||
    lowerCaseMessage.includes("nodemailer") ||
    lowerCaseMessage.includes("mail")
  ) {
    console.error(`[${req.requestId ?? "n/a"}] Mail error:`, err);
    return sendError(
      res,
      req,
      502,
      "We could not send the verification email. Please try again.",
    );
  }

  if (
    lowerCaseMessage.includes("s3") ||
    lowerCaseMessage.includes("aws") ||
    lowerCaseMessage.includes("signaturedoesnotmatch")
  ) {
    console.error(`[${req.requestId ?? "n/a"}] Storage error:`, err);
    return sendError(
      res,
      req,
      502,
      "Storage is temporarily unavailable. Please try again.",
    );
  }

  console.error(`[${req.requestId ?? "n/a"}] UNEXPECTED ERROR:`, err);

  return sendError(
    res,
    req,
    500,
    "Something went wrong on our side. Please try again.",
  );
};















/*
1️⃣ What it is
export const globalErrorHandler = (
    err: any,
    req: Request,
    res: Response,
    next: NextFunction
) => { ... }


This is an Express error-handling middleware.

In Express, any middleware that has 4 arguments (err, req, res, next) is treated as a global error handler.

It catches errors from anywhere in your routes or other middleware, including async errors wrapped by asyncHandler.

2️⃣ How it works step by step
a) Check if error is an AppError
if (err instanceof AppError) {
    return res.status(err.statusCode).json({
        success: false,
        message: err.message,
    });
}


AppError is your custom error class (we explained earlier).

These are expected, operational errors, like:

User not found

Invalid input

Unauthorized access

For these, the handler:

Uses the HTTP status code from the error (err.statusCode).

Sends a JSON response with success: false and the message you defined.

✅ Clean, predictable error responses for API clients.

b) Handle unexpected errors
console.error("UNEXPECTED ERROR:", err);

return res.status(500).json({
    success: false,
    message: "Internal server error",
});


If the error is not an AppError, it’s likely a programming bug (e.g., undefined variable, database crash).

Logs the error to the console for debugging.

Returns generic 500 Internal Server Error to the client, so you don’t leak sensitive details.

3️⃣ How it’s used in Express

Typically, you register it last after all your routes:

import express from "express";
import { globalErrorHandler } from "./middlewares/globalErrorHandler";

const app = express();

// ... your routes

// Global error handler
app.use(globalErrorHandler);


Any error thrown in your routes (even async errors) ends up here.

Works perfectly with asyncHandler:

app.get("/users", asyncHandler(async (req, res) => {
    const user = await UserModel.findById("wrong-id"); // could fail
    if (!user) throw new AppError("User not found", 404);
    res.json(user);
}));


If AppError is thrown → handled cleanly with proper status/message.

If some unexpected error occurs → logs it and returns 500.

4️⃣ Why this is important

Centralized error handling → don’t need try/catch in every route.

Predictable API responses → clients always get { success: false, message: "..." }.

Security → prevents accidental leaking of stack traces or internal info.

Debugging → logs unexpected errors to console or monitoring system.

✅ TL;DR
Part	Purpose
err instanceof AppError	Handle expected, operational errors with proper status code
console.error(...)	Log unexpected programming errors
res.status(500).json(...)	Return generic 500 for unexpected errors
4 arguments (err, req, res, next)	Marks this as Express global error middleware

If you want, I can draw a flow diagram showing how asyncHandler, AppError, and globalErrorHandler work together in your restaurant app. This makes the whole request → error → response flow crystal clear.
 */
