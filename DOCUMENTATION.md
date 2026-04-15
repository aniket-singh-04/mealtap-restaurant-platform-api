# Restaurant Ordering Platform - Backend Documentation

## 1. Project Overview & Architecture
The Backend operates as the central source of truth for the Restaurant Ordering Platform ecosystem. It adheres rigorously to clean architecture principles by effectively abstracting the underlying HTTP transport layers (Controllers) away from robust, repeatable business rules (Services), persisting data directly to the repository layers (Mongoose models).

This ensures complex domain tasks—such as Razorpay orchestration, transactional inventory modifications, and comprehensive role-based access verification—remain scalable, isolated, and highly resilient.

## 2. Tech Stack
- **Language:** [TypeScript](https://www.typescriptlang.org/) (Running on Node LTS v20+)
- **HTTP Framework:** [Express.js](https://expressjs.com/)
- **Infrastructure / Deploy Model:** [Serverless Framework](https://www.serverless.com/) (AWS Lambda abstractions mapping to HTTP Gateways)
- **Database:** MongoDB mapped via [Mongoose](https://mongoosejs.com/)
- **Payments:** [Razorpay](https://razorpay.com/docs/) (with cryptographically verified Webhooks)
- **Authentication/Security:** JSON Web Tokens (`jsonwebtoken`), BcryptJS, Cookie handling, Helmet, Express-Rate-Limit
- **Storage:** Amazon S3 SDK for pre-signed image exchanges.
- **Reporting/I-O:** ExcelJS (for extracting administrative datasets)

## 3. Folder Structure Overview
The primary logic is housed deep within the `src/` directory.

```text
src/
├── app.ts                # Master Express application bootstrap, middleware aggregation setup.
├── server.ts             # Traditional Node HTTP server runtime (for local dev / direct VPS).
├── lambda.ts             # Serverless-HTTP handler wrapper linking App to AWS Lambda events.
├── jobs.ts               # Background queue logic or cron execution processors.
├── config/               # Database handlers, environment validators, S3 credentials.
├── constants/            # String enums, global numeric parameters.
├── controllers/          # Protocol mappers: translates HTTP Request objects into DTOs and delegates routing.
├── features/             # Modularized code domains spanning isolated services.
├── middlewares/          # JWT verifiers, Role-Based Access Controls (RBAC), Global Try-Catch Wrappers, error mapping.
├── model/                # Mongoose Document Definitions (Table, User, Order, Payment).
├── repositories/         # Query layer abstractions wrapping Mongoose execution paths.
├── routes/               # Express `Router` definitions mapping URIs to Controllers.
├── services/             # Core Business Logic encapsulations (Transactions, Rules).
├── types/                # Global generic interfaces, typed configurations.
├── utils/                # Date math, password salt generation, async catch execution.
└── validators/           # Zod schema definitions providing runtime input validation protection.
```

## 4. API Architecture & Design Principles
- **DTO validation via Zod:** Input JSON requests are inherently untrusted. Zod validators inspect and purify the payload at the router level.
- **Service Layer Delegation:** Controllers simply capture `req` inputs and invoke `OrdersService.create()` or `AuthService.login()`.
- **Stateless Operation:** Outside of database connections, the application holds no critical state, enabling aggressive scaling through Serverless Lambda invocations or Docker horizontal spinning.

## 5. Authentication & Authorization Structure
- **JWT & HTTPOnly Cookies:** Sessions are secured through signed access tokens primarily stored and delivered via rigid `httpOnly` secure cookies.
- **RBAC Policy Enforcement:** Middleware (e.g., `roleGuard(Role.ADMIN)`) encapsulates authorization logic. We utilize specific domain scopes (e.g., a Staff token belongs exclusively to a target Branch). If the incoming JWT payload lacks required permissions for the endpoint, it intercepts via a `403 Forbidden` response.

## 6. Database Schema & Models
Mongoose maps directly to core restaurant functions:
- **`User`**: Tracks profiles, handles bcrypt hashed passwords, and resolves system scopes (Customer vs. Owner vs. Admin).
- **`Restaurant` & `Branch`**: The top-level hierarchical entities. Branches bind users, operational hours, and menu categories.
- **`Menu`**: Item listings incorporating specific `.isVeg`, `.priceDeltaMinor`, and `S3Key` strings instead of public URLs.
- **`Order`**: A highly granular entity incorporating `statusHistory`, state versions, and nested `payment` milestones holding values accurately in *minor* currency denominations (paise).
- **`PaymentAttempt`**: Serves as the critical anti-double-payment logging repository mapping Idempotency Keys against live Razorpay requests.
- **`Table`**: QR-scannable definitions directly attached to branch identities.

## 7. API Endpoints (Core Examples)
*Request/response schemas apply strict `CamelCase` configurations over standard JSON envelopes.*

- **POST `/api/v1/auth/login`**
  - **Req:** `{ "email": "admin@example.org", "password": "secure" }`
  - **Res:** Embeds HTTP cookie. Returns basic `{ "user": {...} }`.

- **GET `/api/v1/restaurants/:restaurantId/menu`**
  - **Type:** Public/Auth 
  - **Res:** Yields categorized arrays of available menu items specific to that branch, fetching pre-signed S3 Image URLs natively.

- **POST `/api/v1/orders/payments/advance/initiate`**
  - **Headers:** `Idempotency-Key`
  - **Action:** Provisions the `PaymentAttempt` and calls the Razorpay API to structure a valid checkout Order string.

- **POST `/api/v1/payments/webhooks/razorpay`**
  - **Action:** Accepts the native webhook. The `utils` payload verifier matches cryptographic signatures avoiding spoofed payment fulfillment.

## 8. Middleware & Error Handling
An Express error intercepter handles localized application crashes:
- **`catchAsync` Wrapper:** Eliminates pervasive `try...catch` blocks across Controllers.
- Invalid requests generate standard localized Error formats detailing `statusCode`, `message`, and the granular `zod` parameter breakdown.

## 9. Environment Variables
Mandatory `.env` variables required to operate effectively:
- `PORT`
- `MONGO_URI`
- `JWT_SECRET`, `JWT_EXPIRES_IN`
- `RAZORPAY_KEY`, `RAZORPAY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- AWS configurations if manipulating S3 uploads natively.

## 10. Installation & Setup Instructions
1. Navigate into the `Restaurant-Ordering-Platform-Backend`.
2. Ensure Node.js 20 is configured.
3. Execute dependency installation via: `npm install`.
4. Run `npm run dev` to invoke `tsx` observing dynamic module changes bound specifically against the `src/server.ts` path.

## 11. Deployment Process
Deployments are primarily targeted at AWS via Serverless Framework.
- Initialize Serverless CLI profile.
- Execute `npm run deploy:dev` (targeting a staging stack) or `npm run deploy:prod` to provision Lambda resources, API Gateways, and relevant permission bindings structurally built around the `serverless.yml` mapping.

## 12. Security Practices
- Rate-limiting middleware isolates specific DOS-oriented vectors immediately.
- `helmet` bindings enforce stringent content-security-policies blocking malicious frame-embedding.
- Password strings strictly adhere to `.bcrypt` algorithms with large salt complexities natively on-save hook structures.
- Idempotency Keys guarantee duplicate internet network calls requesting payment initialization do not mutate database rows arbitrarily.

## 13. Known Issues & Limitations
- WebSockets, currently disabled inside Serverless Gateway implementations without extended polling API configuration constraints. If Socket.io must function optimally, deployment to dedicated containerized ECS clusters or persistent EC2s is recommended over pure AWS Lambda.
