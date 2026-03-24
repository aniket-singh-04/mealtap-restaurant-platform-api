# Restaurant Ordering Platform Backend

Express + TypeScript backend for the restaurant ordering platform. It provides authentication, restaurant and branch management, QR table management, menu delivery, order processing, payments, analytics, and shared real-time events through Socket.IO.

## Stack

- Express 4
- TypeScript
- MongoDB with Mongoose
- Zod validation
- JWT authentication
- Socket.IO
- Nodemailer
- AWS S3 presigned uploads

## Scripts

```bash
npm install
npm run dev
npm run typecheck
npm run build
```

## API Areas

- Auth and session flows
- User and account management
- Restaurant and branch management
- Menu CRUD and public menu reads
- Table QR generation, listing, edit, and delete
- Order creation and order status updates
- Payment initiation and verification
- Analytics reporting

The API is mounted under `/api/v1`.

## Current `src` Structure

```text
src/
  config/
    db.ts
    env.ts
  controllers/
  middlewares/
  model/
  routes/
  services/
  types/
  utils/
  validators/
```

## Important Notes

- `server.ts` is the application entrypoint and Socket.IO bootstrap.
- `src/middlewares/error.middleware.ts` centralizes API error handling and normalizes auth, validation, mail, and storage failures.
- `src/middlewares/auth.middleware.ts` protects routes and forwards auth failures as handled responses.
- `src/services/auth-core.service.ts` owns token signing and verification behavior.
- `src/services/table.service.ts` powers QR table create, update, delete, and list operations.
- `src/routes/menu.routes.ts` serves both protected admin menu APIs and public QR/customer menu reads.

## Verification

- `npm run typecheck`
- `npm run build`
