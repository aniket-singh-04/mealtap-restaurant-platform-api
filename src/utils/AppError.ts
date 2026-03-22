/**
 * Base class for all operational errors.
 * These errors are SAFE to send to client.
 */
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly isOperational: boolean;
  public readonly details?: unknown;

  constructor(message: string, statusCode: number, details?: unknown) {
    super(message);

    this.statusCode = statusCode;
    this.isOperational = true;
    this.details = details;

    // Maintains proper stack trace
    Error.captureStackTrace(this, this.constructor);
  }
}










/*
1️⃣ What is AppError?
export class AppError extends Error


AppError extends the built-in Error class in JavaScript.

It’s a custom error type you can use to throw errors with extra information in your app.

Allows you to distinguish operational errors (like validation failures) from programming errors (bugs).

2️⃣ Properties in AppError
a) statusCode: number
public statusCode: number;


This is the HTTP status code associated with the error.

Example:

throw new AppError("User not found", 404);
throw new AppError("Email already exists", 400);


Makes it easier to send proper responses in Express middleware.

b) isOperational: boolean
public isOperational: boolean;


Marks whether this error is "expected" or "handled" (operational) vs. a programming bug.

Operational errors:

Invalid input

Unauthorized access

Resource not found

Programming errors:

Null pointer exceptions

Undefined variables

Logic bugs

In your constructor:

this.isOperational = true;


Means all errors created with AppError are operational by default.

Later, in your global error handler, you can decide to log bugs differently than user-caused errors.

c) Capture stack trace
Error.captureStackTrace(this, this.constructor);


This ensures the stack trace starts from where the error was created.

Makes debugging easier, because the stack doesn’t include the AppError constructor itself.

3️⃣ Constructor parameters
constructor(message: string, statusCode: number)


message: Human-readable error message → sent in response or logs.

statusCode: HTTP status code → used in API responses.

Example usage:

throw new AppError("Order not found", 404);
throw new AppError("Unauthorized access", 401);

4️⃣ How it’s used in your app

Anywhere you want to throw a controlled error:

const order = await OrderModel.findById(orderId);
if (!order) {
  throw new AppError("Order not found", 404);
}


Then in your global error middleware, you can do:

app.use((err, req, res, next) => {
  if (err instanceof AppError && err.isOperational) {
    return res.status(err.statusCode).json({ success: false, message: err.message });
  }

  console.error(err); // programming error
  res.status(500).json({ success: false, message: "Something went wrong" });
});


✅ This keeps your API clean, predictable, and production-ready.

5️⃣ TL;DR
Feature	Purpose
extends Error	Inherits JS error behavior
statusCode	HTTP status code for response
isOperational	Marks error as “expected” vs bug
Error.captureStackTrace	Cleaner stack trace for debugging
Constructor	Allows setting message + status

*/
