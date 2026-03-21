<<<<<<< HEAD


# Restaurant Ordering Platform — Monorepo

A lightweight restaurant ordering platform with separate Frontend and Backend projects.

- Frontend: React + TypeScript (Vite/CRA style)
  - Path: `Restaurant-Ordering-Platform-Frontend/`
  - Key files: [src/main.tsx](Restaurant-Ordering-Platform-Frontend/src/main.tsx), [src/App.tsx](Restaurant-Ordering-Platform-Frontend/src/App.tsx), [src/components/Header/Header.tsx](Restaurant-Ordering-Platform-Frontend/src/components/Header/Header.tsx)

- Backend: Express + TypeScript (REST API)
  - Path: `Restaurant-Ordering-Platform-Backend/`
  - Entry: [server.ts](Restaurant-Ordering-Platform-Backend/server.ts)
  - Config: [src/config/db.ts](Restaurant-Ordering-Platform-Backend/src/config/db.ts) (`connectDB`) and [src/config/env.ts](Restaurant-Ordering-Platform-Backend/src/config/env.ts)
  - Routes: `auth`, `restaurants`, `branches`, `menu`, `orders`, `payments` (see `src/routes/`)


---

## Backend — Useful notes

- Server entry: [server.ts](Restaurant-Ordering-Platform-Backend/server.ts). Registered routes:
  - `/auth` -> [src/routes/auth.routes.ts](Restaurant-Ordering-Platform-Backend/src/routes/auth.routes.ts)
  - `/restaurants` -> [src/routes/restaurant.routes.ts](Restaurant-Ordering-Platform-Backend/src/routes/restaurant.routes.ts)
  - `/branches` -> [src/routes/branch.routes.ts](Restaurant-Ordering-Platform-Backend/src/routes/branch.routes.ts)
  - `/menu` -> [src/routes/menu.routes.ts](Restaurant-Ordering-Platform-Backend/src/routes/menu.routes.ts)
  - `/orders` -> [src/routes/order.routes.ts](Restaurant-Ordering-Platform-Backend/src/routes/order.routes.ts)
  - `/payments` -> [src/routes/payment.routes.ts](Restaurant-Ordering-Platform-Backend/src/routes/payment.routes.ts)

- Middlewares: authentication, validation and global error handler are in `src/middlewares/` (see [src/middlewares/error.middleware.ts](Restaurant-Ordering-Platform-Backend/src/middlewares/error.middleware.ts)).

- Models live in `src/model/` (restaurant, branch, menu, order, payment, user).

---

## Frontend — Useful notes

- App entry: [src/main.tsx](Restaurant-Ordering-Platform-Frontend/src/main.tsx)
- Main layout and pages in `src/layouts/` and `src/pages/`.
- Reusable UI components in `src/components/` (Header, MenuCard, CategoryPills, Footer, Food3DViewer).
- Global styles: `src/styles/globals.css` and `src/index.css`.

If converting Tailwind to plain CSS: create component-level `.css` files and import them from components (examples available for Header and RestaurantSelector).

---

## Common Commands

From each project folder:

- Install deps
  - npm install
- Dev server
  - npm run dev
- Build
  - npm run build
- Type check
  - npx tsc --noEmit

---

## Health check & quick test

Check backend health:
```powershell
curl http://localhost:3000/health
# expected: {"status":"OK"}
```

---

## Troubleshooting

- Server not starting:
  - Ensure `.env` values are set and DB is reachable.
  - Run TypeScript compile to see errors: `npx tsc --noEmit`
- Missing imports after refactor:
  - Update barrel index files or adjust relative imports.
- CSS not applied:
  - Confirm component imports its `.css` and bundler supports CSS imports.

---

## Recommendations

- Add `.env.example` listing required env vars (copy from `src/config/env.ts`).
- Add CI: linting (ESLint), formatting (Prettier), and type-check step.
- Add tests (Vitest/Jest) for critical backend controllers and frontend components.
- Create barrel `index.ts` files for cleaner imports under `src/components/` and `src/routes/`.

---

## Where to edit

- Server entry: [Restaurant-Ordering-Platform-Backend/server.ts](Restaurant-Ordering-Platform-Backend/server.ts)
- DB connector: [Restaurant-Ordering-Platform-Backend/src/config/db.ts](Restaurant-Ordering-Platform-Backend/src/config/db.ts)
- Environment: [Restaurant-Ordering-Platform-Backend/src/config/env.ts](Restaurant-Ordering-Platform-Backend/src/config/env.ts)
- Frontend root: [Restaurant-Ordering-Platform-Frontend/src/](Restaurant-Ordering-Platform-Frontend/src/)

---

If you want, I can:
- generate a `.env.example` from your `src/config/env.ts`,
- produce barrel `index.ts` files for each component folder,
- or create a README specifically











## Implemented MenuList View 
Get http://localhost:2300/menu?restaurantId=66a111111111111111111111&branchId=66b111111111111111111111  
It take query restaurantId and branchId and then serch   
=======
# Restaurant-Ordering-Platform-Backend
>>>>>>> da058f4c9982fceb7144d7adf0ed8b377e0bdfdc
