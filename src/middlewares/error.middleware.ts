import { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/AppError";

export const globalErrorHandler = (
    err: Error,
    req: Request,
    //   _req: Request,
    res: Response,
    next: NextFunction
    //   _next: NextFunction
) => {
    if (err instanceof AppError) {
        return res.status(err.statusCode).json({
            success: false,
            message: err.message,
        });
    }

    console.error("UNEXPECTED ERROR:", err);

    return res.status(500).json({
        success: false,
        message: "Internal server error",
    });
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
