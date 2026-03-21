import jwt, { JwtPayload } from "jsonwebtoken";
import { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/AppError";
import { ENV } from "../config/env";
import { UserModel } from "../model/user.model";

export const protect = async (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer")) {
    throw new AppError("Unauthorized", 401);
  }

  const token = authHeader.split(" ")[1];

  // ✅ CRITICAL GUARD (THIS FIXES THE ERROR)
  if (!token) {
    throw new AppError("Unauthorized", 401);
  }

  const decoded = jwt.verify(token, ENV.JWT_SECRET);

  // ✅ TYPE NARROWING (THIS IS THE KEY)
  if (
    typeof decoded !== "object" ||
    decoded === null ||
    !("id" in decoded)
  ) {
    throw new AppError("Invalid token payload", 401);
  }

//admin eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjY5NWQ1NWVhYzQwNmQ2MWRiMGJhNTVhMiIsImlhdCI6MTc2NzcyNDUyMiwiZXhwIjoxNzY4MzI5MzIyfQ.UwAvZQxKrKBgBym7MI7bN1LJDiUxbCcWIM9UhYRAyvI


  const payload = decoded as JwtPayload & { id: string };

  const user = await UserModel.findById(payload.id);
  if (!user) {
    throw new AppError("User no longer exists", 401);
  }

  req.user = {
    _id: user._id,
    role: user.role,
    ...(user.restroId ? { restroId: user.restroId } : {}),
    ...(user.branchIds ? { branchIds: user.branchIds } : {}),
  };

  next();
};




/*1️⃣ Purpose
export const protect = async (req, _res, next) => { ... }


This is an Express middleware for protecting routes.

Any route using protect will require a valid JWT token.

Example:

app.get("/orders", protect, asyncHandler(getOrders));


Only logged-in users can access /orders.

2️⃣ Step-by-step breakdown
a) Get Authorization header
const authHeader = req.headers.authorization;

if (!authHeader || !authHeader.startsWith("Bearer ")) {
  throw new AppError("Unauthorized", 401);
}


Reads the Authorization header from the request.

JWTs are usually sent like this:

Authorization: Bearer <token>


If the header is missing or doesn’t start with Bearer → throw 401 Unauthorized.

b) Extract the token
const token = authHeader.split(" ")[1];
if (!token) {
  throw new AppError("Unauthorized", 401);
}


Splits "Bearer <token>" → gets just the <token>.

Extra guard to make sure token exists.

c) Verify the JWT
const decoded = jwt.verify(token, ENV.JWT_SECRET);


jwt.verify checks:

The token is signed with the correct secret.

The token is not expired.

Returns the decoded payload if valid. Otherwise, it throws a JWT error.

d) Type narrowing
if (typeof decoded !== "object" || decoded === null || !("id" in decoded)) {
  throw new AppError("Invalid token payload", 401);
}


Ensures that the decoded JWT payload is an object containing id.

This prevents runtime errors if the token is malformed.

e) Cast payload
const payload = decoded as JwtPayload & { id: string };


TypeScript now knows payload.id exists and is a string.

JwtPayload comes from jsonwebtoken type definitions.

f) Fetch the user from database
const user = await UserModel.findById(payload.id);
if (!user) {
  throw new AppError("User no longer exists", 401);
}


Checks if the user still exists in the database.

Prevents using a token of a deleted or deactivated user.

g) Attach user to req
req.user = {
  _id: user._id,
  role: user.role,
  restroId: user.restroId,
  branchId: user.branchId,
};


Adds the user info to the request so downstream middleware or route handlers can use it.

Example: your authorize middleware can now check:

authorize(UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER)


No need to query the DB again.

h) Call next()
next();


If everything is valid, the request moves to the next middleware or route handler.

Otherwise, an AppError was thrown and goes to your global error handler.

3️⃣ Why it’s important

Secures your routes → only users with valid tokens can access.

Prevents unauthorized access → handles missing or invalid tokens gracefully.

Adds req.user → makes it easy to implement role-based authorization.

Checks user existence → prevents tokens for deleted accounts from working.

4️⃣ TL;DR Flow
Step	What happens
1	Check Authorization header exists & starts with Bearer
2	Extract token
3	Verify JWT using secret
4	Ensure payload is valid (id exists)
5	Fetch user from DB
6	Attach user info to req.user
7	Call next() to continue to route

This middleware is essential for your multi-role restaurant app, because it ensures CUSTOMER, RESTRO_OWNER, BRANCH_OWNER, STAFF all have proper authentication before hitting your APIs */
