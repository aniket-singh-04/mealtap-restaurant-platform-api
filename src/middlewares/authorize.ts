import { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/AppError";
import { ROLE_LEVEL, UserRole } from "../types/userType";

export const authorize =
  (...roles: UserRole[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw new AppError("Unauthorized", 401);
    }

    const currentLevel = ROLE_LEVEL[req.user.role];
    const allowed = roles.some((role) => currentLevel >= ROLE_LEVEL[role]);

    if (!allowed) {
      throw new AppError("Forbidden", 403);
    }

    next();
  };






/*
  1️⃣ What it is
export const authorize =
  (...roles: UserRole[]) =>
  (req: Request, _res: Response, next: NextFunction) => { ... }


This is a higher-order middleware → a function that returns another middleware.

Its purpose: check if the logged-in user has permission to access a route based on their role.

It works with Express, after you have set req.user (usually from JWT verification).

2️⃣ Parameters
(...roles: ("admin" | "staff" | "customer")[])


...roles is rest syntax → allows you to pass any number of allowed roles:

authorize("admin")             // only admin can access
authorize("admin", "staff")    // admin OR staff can access


The middleware will check if the logged-in user's role is in this list.

3️⃣ Inside the middleware
const userRole = (req as any).user?.role;


Assumes that you have already attached the user object to req.user (usually in JWT auth middleware).

Example:

req.user = { id: "123", role: "staff" };


?.role → optional chaining, so it doesn’t crash if user is undefined.

a) Role check
if (!roles.includes(userRole)) {
  throw new AppError("Forbidden", 403);
}


If the user's role is not in the allowed roles, it throws an AppError with HTTP 403 Forbidden.

This prevents unauthorized access to the route.

b) Proceed if authorized
next();


If the role matches, it calls next() → Express continues to the actual route handler.

4️⃣ How to use it in a route
import { authorize } from "../middlewares/authorize";

app.get("/admin/dashboard", authorize("admin"), asyncHandler(adminDashboard));
app.get("/branch/orders", authorize("admin", "staff"), asyncHandler(viewOrders));
app.get("/profile", authorize("admin", "staff", "customer"), asyncHandler(getProfile));


Only users with the specified role(s) can access each route.

If a user with the wrong role tries to access → they get 403 Forbidden.

5️⃣ How it works with JWT / authentication

User logs in → receives a JWT token.

JWT is sent with every request (Authorization header).

Auth middleware verifies JWT and sets:

req.user = { id: userId, role: userRole };


authorize(...) middleware runs → checks if req.user.role is allowed.

6️⃣ Why this is useful

Implements role-based access control (RBAC).

Clean, reusable middleware for multiple routes.

Works well with AppError and your global error handler.

Reduces repetitive code like:

if (req.user.role !== "admin") {
  return res.status(403).json({ message: "Forbidden" });
}

✅ TL;DR
Part	Purpose
(...roles)	List of allowed roles for this route
req.user?.role	Gets role of logged-in user from request
!roles.includes(userRole)	If role not allowed → throw 403
next()	If role allowed → proceed to route

If you want, I can update this authorize middleware to work with your full UserRole enum (ADMIN, RESTRO_OWNER, BRANCH_OWNER, STAFF, CUSTOMER) so it fits your restaurant app perfectly.



*/
