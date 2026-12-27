import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";

export const validate =
  (schema: ZodType<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse({
      body: req.body,
      params: req.params,
      query: req.query,
    });

    if (!result.success) {
      const fieldErrors = result.error.issues
        .filter((issue) => issue.path.length > 0)
        .map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        }));

      const formErrors = result.error.issues
        .filter((issue) => issue.path.length === 0)
        .map((issue) => issue.message);

      return res.status(400).json({
        success: false,
        requestId: req.requestId,
        message:
          formErrors[0] ??
          fieldErrors[0]?.message ??
          "Validation failed.",
        details: {
          formErrors,
          fieldErrors,
        },
      });
    }

    const parsedRequest = result.data as {
      body?: unknown;
      params?: unknown;
      query?: unknown;
    };

    if (parsedRequest.body !== undefined) {
      req.body = parsedRequest.body as typeof req.body;
    }

    if (parsedRequest.params !== undefined) {
      req.params = parsedRequest.params as typeof req.params;
    }

    if (parsedRequest.query !== undefined) {
      req.query = parsedRequest.query as typeof req.query;
    }

    next();
  };





/*1️⃣ What this code is
export const validate =
  (schema: ZodType<unknown>) =>
  (req: Request, _res: Response, next: NextFunction) => {
    schema.parse({
      body: req.body,
      params: req.params,
      query: req.query,
    });

    next();
  };


This is a higher-order function (a function that returns another function).

Purpose: validate incoming request data against a Zod schema before reaching your route handler.

2️⃣ How it works step by step
a) Outer function:
(schema: ZodType<unknown>)


Accepts a Zod schema as input.

Example:

import { z } from "zod";

const createUserSchema = z.object({
  body: z.object({
    name: z.string().min(1),
    email: z.string().email(),
    password: z.string().min(6),
  }),
  params: z.object({}),
  query: z.object({}),
});


This defines what shape the request should have.

b) Inner function:
(req: Request, _res: Response, next: NextFunction)


This is the actual Express middleware.

_res is unused here, so it’s prefixed with _ to avoid TypeScript warnings.

next() is called to move to the next middleware or route handler.

c) Validation:
schema.parse({
  body: req.body,
  params: req.params,
  query: req.query,
});


Combines all parts of the request (body, params, query) into one object.

Zod.parse() will throw an error if validation fails.

If validation succeeds, the code continues to next().

Important: If an error is thrown here, it should be caught by your asyncHandler / error middleware.

d) Move to the next middleware
next();


If validation passes, the request continues to your route handler.

Otherwise, the error bubbles up to your global error handler.

3️⃣ Example usage
import { createUserSchema } from "../schemas/user.schema";
import { validate } from "../middlewares/validate";

app.post("/register", validate(createUserSchema), asyncHandler(registerController));


Incoming request goes through Zod validation first.

If data is invalid, it stops immediately and sends an error.

If data is valid, it goes to registerController.

4️⃣ Why it’s useful

Type-safe validation → ensures request matches your interface (IUser etc.).

Centralized → no repeated validation in every controller.

Early error catching → prevents invalid data from hitting your database or services.

Integrates with TypeScript → Zod can infer types for the validated object.

✅ TL;DR
Part	Purpose
schema: ZodType	The rules for validating request
schema.parse(...)	Throws if request data is invalid
next()	Moves to the next middleware if valid
validate(schema)	Returns Express middleware for route */
