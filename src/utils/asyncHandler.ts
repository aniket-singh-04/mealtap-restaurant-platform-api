import { Request, Response, NextFunction, RequestHandler } from "express";

export const asyncHandler =
  <
    P = import("express-serve-static-core").ParamsDictionary,
    ResBody = unknown,
    ReqBody = unknown,
    ReqQuery = import("express-serve-static-core").Query,
  >(
    fn: (
      req: Request<P, ResBody, ReqBody, ReqQuery>,
      res: Response,
      next: NextFunction,
    ) => Promise<unknown>,
  ): RequestHandler<P, ResBody, ReqBody, ReqQuery> =>
  (req, res, next) => {
    Promise.resolve(fn(req as Request<P, ResBody, ReqBody, ReqQuery>, res, next)).catch(next);
  };


// new
// import { Request, Response, NextFunction } from "express";

// /**
//  * Wraps async route handlers and forwards errors
//  * to global error middleware.
//  */
// export const asyncHandler =
//   (fn: Function) =>
//   (req: Request, res: Response, next: NextFunction) =>
//     Promise.resolve(fn(req, res, next)).catch(next);








/* What this is
This is an asyncHandler function, also called async wrapper or middleware wrapper.

Its purpose:
Automatically catch errors in async route handlers and pass them to Express error-handling middleware.
Problem it solves

In Express, if you write an async route like this:

app.get("/users", async (req, res) => {
  const users = await UserModel.find(); // async operation
  res.json(users);
});


If UserModel.find() throws an error (like database connection fails), Express will NOT catch it automatically.

The error will crash your server OR hang the request.

You have to manually write:

app.get("/users", async (req, res, next) => {
  try {
    const users = await UserModel.find();
    res.json(users);
  } catch (err) {
    next(err);
  }
});


✅ asyncHandler solves this automatically, so you don’t need try/catch in every route.

Step 1: Generic types
<
  P = any,      // request params type
  ResBody = any,// response body type
  ReqBody = any,// request body type
  ReqQuery = any// request query type
>


These are TypeScript generics to ensure type safety for Express requests.

If you use Request<{ orderId: string }, …> or custom body/query types, TypeScript will understand them.

Step 2: The wrapper function
fn: (
  req: Request<P, ResBody, ReqBody, ReqQuery>,
  res: Response,
  next: NextFunction
) => Promise<any>


fn is the async route handler you pass in.

It returns a Promise (because it’s async).

req, res, next → standard Express objects.

Step 3: Return a normal Express handler
(req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req as any, res, next)).catch(next);
};


This is the actual Express middleware function that Express calls.

It wraps your async function in a Promise.resolve() and automatically catches errors:

Promise.resolve(fn(...))
  .catch(next); // send errors to Express error middleware


next(err) → Express will pass this to your centralized error handler, so you don’t crash the server.

✅ How to use it
// Without asyncHandler (manual try/catch)
app.get("/users", async (req, res, next) => {
  try {
    const users = await UserModel.find();
    res.json(users);
  } catch (err) {
    next(err);
  }
});

// With asyncHandler
app.get("/users", asyncHandler(async (req, res) => {
  const users = await UserModel.find();
  res.json(users);
}));


Notice how much cleaner it is.

Summary

asyncHandler is a helper function to wrap async route handlers.

It automatically catches errors from async functions.

It forwards errors to Express error middleware using next(err).

Works with TypeScript generics for full type safety.

Production benefit: reduces boilerplate, prevents crashes, centralizes error handling.
*/
