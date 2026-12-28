# TAXIPRO — Project Map

**Last verified from source:** 2026-12-28
**Repository branch at verification:** `main`  
**Purpose:** Current implementation map. This document describes the code and deployment configuration, not historical design proposals.

## 1. System at a glance

TAXIPRO is a multi-role taxi dispatch system with three React web applications, a Google Apps Script (GAS) business/API backend, Google Sheets as the operational data store, Firebase for selected realtime projections and messaging, and a Node.js/Express WhatsApp Bridge deployed on Render.

```text
Passenger browser ─┐
Driver browser ────┼─> React/Vite ─> services/*Api.ts ─> services/api.ts
Admin browser ─────┘                                  │
                                                     ├─> GAS Web App ─> Google Sheets
                                                     │              ├─> Firebase projections/queues
                                                     │              └─> Render Bridge ─> Baileys/WhatsApp
                                                     └─> Firebase client services (scoped realtime/messaging)
```

GAS is the business-operation boundary for orders and identity-scoped actions. Firebase supplements selected realtime reads, projections, and messaging; it does not replace the GAS authorization and business flow. The Bridge owns WhatsApp sessions, inbound WhatsApp authentication events, outbound message queues, and delivery to Baileys.

## 2. Repository hierarchy

```text
/
├── apps/                 Role-level React applications and route trees
├── entries/              Vite entry points for passenger, driver, and admin
├── pages/                Route/page implementations for all three roles
├── components/           Shared UI and role/domain-specific components
├── config/               Route names, status, storage, spacing, typography, localization
├── services/             API clients, Firebase, WhatsApp login, location, command queues
├── store/                Redux store and slices
├── hooks/                Shared React hooks
├── utils/                API/data/phone/status/browser utility functions
├── GS/                   GAS source and clasp project root
├── bridge/               Render Node.js/Express WhatsApp Bridge
├── scripts/              Build, audit, and release scripts
├── tests/                Node test suite, including GAS source/order checks
├── public/                Static web assets and PWA assets
├── android/, ios/         Capacitor native wrappers
├── netlify/               Netlify-specific assets/configuration
├── data/                  Static application data
├── src/                   Shared or legacy frontend source; verify imports before cleanup
├── CRYPTO/                Cryptography-related resources; inspect dependencies before changes
├── docs/                  Current source-based project map
├── passenger.html         Passenger Vite/Netlify entry document
├── driver.html            Driver entry document
├── admin.html             Admin entry document
├── index.html, index.tsx  Default/legacy Vite entry pair
├── index.css              Shared design system and application styles
├── render.yaml            Render Bridge deployment declaration
├── netlify.toml           Netlify build/publish/SPA redirect configuration
├── firebase.json          Firebase Hosting and Realtime Database rules paths
├── database.rules.json    Firebase Realtime Database rules
└── package.json           Root scripts and frontend/tooling dependencies
```

### Main code ownership

| Area | Owns |
|---|---|
| `apps/` | App shell, role-specific route tree, authentication guards and theme/localization providers |
| `entries/` | Initializes the selected app, Redux provider, API URL and native notification listeners |
| `pages/` | Screen-level state, forms and user actions |
| `components/` | Shared visual controls, maps, forms, alerts and domain widgets |
| `services/` | HTTP API boundary, role APIs, Firebase, WhatsApp login, GPS and queued driver commands |
| `GS/entrypoints/` | GAS HTTP `doGet`/`doPost`, request routing and top-level authorization |
| `GS/api/` | Action-to-domain handler dispatch |
| `GS/domain/` | Order, driver, customer, pricing, settings and business operations |
| `GS/core/` | Shared schema, state machine, validation, caching, locking, logging, idempotency |
| `GS/integrations/` | Bridge, WhatsApp, Firebase and connectivity integrations |
| `GS/notifications/` | Notification construction, persistence, delivery, invitations and retries |
| `bridge/` | Baileys sessions, WhatsApp inbound listener, API endpoints and send queues |

## 3. Application entry points and routes

Vite mode selects an HTML entry in `vite.config.ts`: `passenger` → `passenger.html`, `driver` → `driver.html`, `admin` → `admin.html`. Each corresponding file in `entries/` initializes its `apps/*App.tsx` component. Root `index.html`/`index.tsx` is also present as the default/legacy entry.

### Passenger (`BrowserRouter`)

Defined in `config/routes.ts`; route tree is in `apps/PassengerApp.tsx`.

| Route | Screen / access |
|---|---|
| `/` | Landing, login and registration entry |
| `/order` | `CustomerOrder`, passenger session required |
| `/order-taxi` | Legacy redirect to `/order` |
| `/track-order` | `OrderStatus`, passenger session required |
| `/profile` | `PassengerProfile`, passenger session required |
| `/ride/:orderId` | Legacy/detail redirect to tracking, passenger session required |
| `/rate-ride` | Rating screen, tokenized rating URL |
| `/privacy-policy`, `/about`, `/services`, `/compare`, `/faq`, `/blog`, `/blog/:slug` | Public information/SEO screens |
| `/smart-preview` | Development-only preview |
| `*` | Not-found page |

Passenger session guard reads local session values and asks GAS to verify the token before rendering protected pages. Passenger localization is provided at the app shell; supported UI choices are Hebrew, English, Russian, French, and Amharic.

### Driver (`HashRouter`)

Defined in `config/routes.ts`; route tree and theme/session bootstrapping are in `apps/DriverApp.tsx`.

| Route | Screen / access |
|---|---|
| `/` and `/driver/login` | Driver login |
| `/driver/portal` | Protected driver portal |
| `/driver` | Legacy redirect to the portal |
| `/register-driver` | Registration |
| `/accept-ride` | Invitation/ride acceptance |
| `/complete-ride` | Active ride status, payment handoff and completion |
| `/ride/:orderId` | Compatibility route to ride details/completion screen |
| `/payment` | Driver payment/commission flow |
| `*` | Redirect to driver home/login |

The driver app initializes the existing Firebase session after login; when Firebase realtime is unavailable, driver actions continue through GAS. Driver light/dark theme is persisted locally.

### Admin (`HashRouter`)

Defined in `config/routes.ts`; route tree and protected layout are in `apps/AdminApp.tsx`.

| Route | Screen / access |
|---|---|
| `/` and `/login` | Admin login |
| `/dashboard` | Protected operations dashboard |
| `/admin` | Legacy redirect to dashboard |
| `/analytics` | Analytics |
| `/settings` | System settings and integration controls |
| `/manual-add-driver` | Driver administration |
| `/marketing` | Marketing dashboard |
| `/publish` | Content publishing |
| `/driver/:driverId` | Driver detail |
| `*` | Redirect to home |

Admin sessions are validated against GAS; the app starts a scoped Firebase session for realtime data when available.

## 4. Main business flows

### 4.1 Passenger identity and order

```text
Landing
  -> choose login or register
  -> Firebase Auth: email/password or Google
  -> client sends Firebase idToken to passengerFirebaseAuth in GAS
  -> GAS validates the identity and links/creates the Customers row
  -> Google account without a saved phone completes contact details
  -> GAS issues the passenger application token
  -> protected route checks the token with verifyPassengerToken
  -> protected order screen
  -> route/address selection -> pickup time -> passenger/trip/payment details
  -> calculatePrice returns the quote -> createOrder sends the booking
  -> GAS validates and recalculates the passenger fare before writing
  -> Google Sheets order is written
  -> post-create notifications are dispatched/queued outside the order lock
  -> success screen polls status; passenger can open tracking/history
```

Passenger authentication does not use the WhatsApp Bridge or OTP; Firebase Auth and the GAS session are the identity boundary. The passenger order form has three existing steps: route (`pickupAddress`, `pickupExactAddress`, destination equivalents), date/time, then passenger/trip/payment details. Price, distance, duration and optional driver incentive are shown from existing calculation/form state. These are form fields and values already defined in `pages/CustomerOrder.tsx` and `types.ts`; this map does not propose new fields.

### 4.2 Driver identity, dispatch and ride

```text
Driver login / new registration / invitation link
  -> Bridge sends a one-time WhatsApp approval link to the driver's number
  -> driver opens the link; the app resumes the pending login, registration or ride flow
  -> GAS claims the verified session and records phone_verified for registrations
  -> new drivers are active by default, or pending when REQUIRE_DRIVER_APPROVAL is enabled
  -> GAS issues a driver session when the driver is eligible
  -> driver portal loads driver profile, stats and recent rides
  -> available ride list is loaded through authenticated GAS action
  -> driver accepts a ride or opens an invitation and confirms identity/terms
  -> GAS locks/validates the order claim and writes driver assignment
  -> driver portal and ride screen reflect assignment/status
  -> GAS applies a saved payment exemption or requires a commission payment
  -> when payment is required, driver reports it and waits for station approval
  -> driver marks arrival -> starts trip -> completes
  -> GAS computes earnings from actual payment + payment exemption
  -> paid commission: show net fare; no commission collected: show full fare
  -> GAS updates order/projections and completion notifications/rating workflow
```

The portal polls available rides and assigned ride data through GAS. GPS and online/offline state are surfaced by the driver UI and sent through driver API actions. Invitation details and assigned-order actions are separate access paths; an invitation token is used for the pre-assignment details path.

`commission_paid` is a separate financial flag from `payment_completed`/`payment_bypassed`. The latter may allow the ride flow to proceed without a real payment; it must not cause a commission deduction or a payment receipt in the driver summary.

### 4.3 Admin operations

```text
Admin login -> GAS authentication/token -> protected dashboard/layout
  -> read order/driver/summary views
  -> manage drivers, settings, dispatch and order operations
  -> inspect integrations, health, Firebase/notification queues
  -> reports, analytics, marketing and publishing
```

GAS remains the authority for privileged mutations. The admin frontend may use Firebase-backed dashboard projections, but admin actions are issued through the admin API client and GAS action handlers.

## 5. Order lifecycle and meaningful branches

The canonical values are in `GS/core/Config.gs`; allowed transitions are in `GS/core/StateMachine.gs`. Business handlers may also perform guarded/idempotent transitions, so consult the relevant handler before changing a particular flow.

```text
pending
  ├─ broadcasted
  ├─ assigned
  ├─ cancelled
  └─ notification_failed
       ├─ pending / broadcasted (retry)
       ├─ assigned
       └─ cancelled

broadcasted
  ├─ assigned
  ├─ cancelled
  └─ notification_failed

assigned
  ├─ arrived
  ├─ waiting_approval
  ├─ in_progress
  └─ cancelled

arrived
  ├─ in_progress
  ├─ waiting_approval
  └─ cancelled

waiting_approval
  ├─ paid
  ├─ assigned
  └─ cancelled

paid
  ├─ in_progress
  ├─ arrived
  ├─ completed
  └─ cancelled

in_progress
  ├─ completed
  ├─ waiting_approval
  └─ cancelled

completed (terminal)
cancelled -> pending / broadcasted (explicitly allowed by state machine)
```

Payment marking updates the order to `paid` when the configured payment flag is true, or `waiting_approval` otherwise. Do not equate every state-machine-allowed path with the default UI sequence; role-specific guards and payment/assignment checks also apply.

## 6. Request and data flow

### Frontend to GAS

1. `services/passengerApi.ts`, `services/driverApi.ts`, or `services/adminApi.ts` selects a named action and assembles role-specific payload/auth options.
2. `services/api.ts:sendToBackend` sends JSON to the configured GAS Web App URL, using POST and the existing request/idempotency conventions.
3. `GS/entrypoints/HttpEntrypoints.gs:doPost` parses the request, handles webhooks/Bridge acknowledgements, validates the requested action, enforces role-scoped authorization and rate limits, then executes through `ActionHandlers`/`IdempotencyService`.
4. `GS/api/ActionHandlers*.gs` dispatches into domain services in `GS/domain/`.

### GAS to Sheets, Firebase and Bridge

```text
GAS domain operation
  ├─ Google Sheets — primary operational rows/settings/history
  ├─ GAS cache / Script Properties — cache, counters, configuration and idempotency support
  ├─ Firebase — selected projections, realtime synchronization and sync queue
  └─ Notification services -> WhatsAppTransport/BridgeActionHelpers -> Render Bridge
```

Firebase write/read failures are handled through the repository's existing sync/queue paths; they should not be assumed to replace a successful Sheets operation. Notification jobs can use the existing asynchronous queue/retry path.

For completed driver rides, GAS returns `commission_paid` together with payment/waiver fields and calculated `driver_profit`. Clients normalize the fields to camelCase. Sheets/GAS remain the authority; realtime projections and cached `driver_profit` values are not a substitute for the actual paid/exemption state.

`GS/operations/SystemMonitor.gs` records pilot measurements in Firebase at `system/pilot_metrics`, every 15 minutes. It stores service availability and response-time samples for Bridge, Sheets and Firebase, GAS heartbeat coverage, notification queue depth, and daily notification failure counters. Samples contain aggregate operational values only, not order IDs, phone numbers, message text, or free-form errors. A daily cleanup removes data outside the 30-day retention window. The admin-only history endpoint aggregates those samples for the **Notification queues** dashboard tab; RTDB rules restrict the path to authenticated admins. Service availability is based on successfully stored samples; heartbeat coverage makes collection gaps visible rather than attributing them to a particular service.

### Render Bridge and WhatsApp

`render.yaml` sets `rootDir: bridge`, starts `node multi-bot.js`, uses `/health` for liveness, and configures CORS origins and environment variables. `bridge/package.json` identifies the Baileys-based Bridge and its tests.

The Bridge owns dispatcher, driver and passenger WhatsApp sessions for messaging; passenger web authentication is handled separately by Firebase Auth and GAS, not the Bridge. It persists Baileys auth via MongoDB when configured, with the local session-storage path as a fallback; accepts protected `/new-order` and `/send-message` requests; validates and queues messages; and sends through the role session. `/whatsapp-auth/start`, `/status`, and `/claim` provide the inbound-auth session lifecycle. Incoming Baileys messages are handled by the `messages.upsert` listener and forwarded through the verification flow. `/health` reports liveness/session queue depths; `/ready` reports readiness separately.

`messageType: url_button` support is a gated outbound-message variant for the rating link. The Render variable `ENABLE_RATING_URL_BUTTON` currently enables the feature; other legacy text messages retain the normal send path.

## 7. GAS source hierarchy

`GS/` is the GAS deployment root and contains 139 `.gs` source files, `.clasp.json`, `.claspignore`, and the Apps Script manifest `appsscript.json`. Run `clasp push` from this directory; `.clasp.json` explicitly orders every `.gs` file for upload.

| GAS area | Scope |
|---|---|
| `entrypoints/` | Web App GET/POST handlers |
| `api/` | Action handlers for authentication, customer, driver, integration, notification, operation, order, reporting and settings |
| `core/` | Config, schema, state machine, repository, idempotency, validation and shared utilities |
| `security/` | Admin, Google, Firebase, OTP compatibility, Bridge and WhatsApp login authentication |
| `domain/orders/` | Creation, assignment, acceptance, queries, updates, payments, completion, notification queue/retry |
| `domain/drivers/` | Registration, authentication, portal, profile, assignment and administration |
| `domain/customers/` | Customer profiles and lookup |
| `domain/pricing/` | Pricing, routing/geocoding, cache and circuit breaker |
| `domain/settings/` | Settings read/write/cache/security/reset |
| `integrations/` | Firebase, WhatsApp, Bridge and connectivity |
| `notifications/` | Notification construction, queue, delivery, invitations and escalation |
| `reporting/` | Dashboards, ratings, statistics, billing, monthly expenses and business health reports |
| `operations/` | Setup, maintenance, system monitoring, triggers, reset and administration |
| `communications/` | News and publishing |

The admin analytics view includes a monthly business health report. It counts only completed, paid rides for fare/commission metrics, calculates cancellations against orders created in the month, and defines a repeat customer as one with at least two completed, paid rides in the selected month. Administrators enter actual monthly expenses by category; the report does not substitute configured marketing budgets or infer missing commission values. The `getBusinessHealthReport` GAS action is admin-only.

The GAS source is intentionally excluded from the root Git worktree in this checkout. There is no intermediate `GS-package` directory or GAS packaging command; use the configured `GS/` project directly with clasp.

## 8. Visual system and typography

### Typography

- Google Fonts are linked by the app HTML entry documents: **Heebo** weights 400–900 and **Inter** weights 400–800.
- Shared CSS token stack in `index.css`: `"Inter", "Heebo", system-ui, sans-serif`.
- Role-specific Hebrew shells may reverse the stack to `"Heebo", "Inter", system-ui, sans-serif`.
- `tailwind.config.js` defines Tailwind `fontFamily.sans` as `Inter`, `Heebo`, `system-ui`, `sans-serif`.
- `config/typography.ts` exports reusable utility-class presets:
  - Body: 14/16px, 16/18px and 18/20px responsive tiers.
  - Headings: 20/24px, 24/30px, 30/36px, 36/48/60px and 48/60/72/96px responsive tiers.
  - Button: 16/18px bold; label 14px; caption 12/14px.
- Shared CSS root text tokens include 12, 13, 14, 15, 16, 18, 20, 24, 28, 32 and 40px. Body defaults to 15px with 1.6 line height.

The presets and tokens describe available conventions; individual pages still contain some local Tailwind font sizing. When updating typography, prefer the existing tokens and check all three role shells.

### Color, spacing and interaction

- Shared design tokens are in `index.css`: dark midnight/navy surfaces, slate text, gold/amber accent, semantic success/warning/danger/info, and a light surface palette.
- Spacing uses a 4px base scale; radii range from 6px to pill/full; standard animation durations are 120/200/300ms.
- Passenger uses a light theme and language/direction provider. Driver (dark default) and admin (light default) support persistent theme toggles.
- Responsive breakpoints are 640, 768, 1024, 1280 and 1536px in the design tokens; Tailwind utilities are also used.
- `index.css` includes focus-visible styling and reduced-motion behavior for passenger UI; driver/admin have their role-specific styles in the same shared stylesheet.
- Design checks for the three sites include narrow mobile widths of 320–390px, clear 44px-or-larger primary touch targets, safe-area-aware fixed navigation, no unintended overlap/horizontal page overflow, and readable contrast in every supported theme. The driver’s completion card distinguishes an actual commission payment from a no-charge ride.

## 9. Build, deployment and validation

### Build commands

| Command | Result |
|---|---|
| `npm run dev:passenger` | Passenger Vite development app |
| `npm run dev:driver` | Driver Vite development app |
| `npm run dev:admin` | Admin Vite development app |
| `npm run build:passenger` | Builds and pre-renders public passenger routes under `dist/passenger`; generates the sitemap |
| `npm run build:driver` | Driver output under `dist/driver` |
| `npm run build:admin` | Admin output under `dist/admin` |
| `npm run build:all` | Runs the repository multi-target build script |
| `npm run build:netlify` | Maps the Netlify site name to its fixed target and publishes that app to `dist`; rejects unknown/conflicting targets |
| `npm run verify:netlify-deploy` | Checks the live Netlify homepage, SPA fallback and assets; passenger checks also cover pre-rendered routes, canonical, sitemap and noindex headers |
| `npm run lint` | TypeScript check (`tsc --noEmit`) |
| `npm test` | Root Node test suite |
| `npm run audit:integration` | Integration audit script |

`scripts/netlify-target.mjs` fixes the site map: `taxi-pro-il` → passenger, `taxipro-il` → driver and `admenachem-il` → admin. `scripts/netlify-build.mjs` rejects unknown or conflicting mappings, builds the target to `dist`, and validates the upload contents. Passenger builds pre-render public content routes and generate `sitemap.xml` from the route list and blog articles; their canonical domain is `https://taxi-pro-il.netlify.app`. Each output contains only its own app; the driver app is published from `dist/driver`. For manual multi-site releases, `npm run build:all` outputs `dist/passenger`, `dist/driver` and `dist/admin`; upload only the matching folder to each Netlify site. Run `npm run verify:netlify-deploy` after publishing to test the live URL and SPA/assets. `netlify.toml` publishes `dist` and provides SPA fallback routing. Render remains a separate deployment of the Bridge from `bridge/` through `render.yaml`. Upload GAS source directly from `GS/` with `clasp push`; a versioned Web App deployment may require its separate deployment update step.

### Current deployment boundaries

- Netlify frontend build/publish and manual upload are separate from Render Bridge deployment.
- Render deploys only the WhatsApp Bridge; a Netlify site mapping never changes the Render service.
- Pilot telemetry lives in Firebase RTDB for 30 days and is shown to admins in the notification-queue view. GAS code and the Firebase rule change must be deployed separately; run managed-trigger setup to start the 15-minute sampling.
- Render environment secrets are configured in the Render dashboard; `render.yaml` marks secret values with `sync: false`.
- GAS source is uploaded directly from `GS/` with clasp; `clasp push` updates the Apps Script project, and versioned Web App deployments may need a separate deployment update.
- Firebase Hosting is configured to publish `dist/passenger`; Firebase Realtime Database rules are in `database.rules.json`.
- Android/iOS wrappers are under `android/` and `ios/` and use Capacitor.

## 10. Tests and safe change boundaries

- Root tests live in `tests/*.test.mjs`; GAS source/order, order assignment/idempotency, Bridge reset/CORS, authentication and notifications have focused coverage.
- Bridge tests are defined in `bridge/package.json`.
- UI-only changes should preserve route names, action payloads, handlers, state transitions and role guards.
- Order/state changes need regression tests for assignment races, payment branches, cancellation and terminal completion.
- Auth/Bridge changes need tests for role, phone, expiry, retry and unauthorized requests.
- Do not delete files solely because they look old. Check import/script/deployment use, tracking status and ownership first. `GS/`, deployment archives and local environment/state data have independent risks.

## 11. Cleanup performed

Cleanup was performed only after explicit user selection of the groups below:

- Removed the historical `docs/archive/` contents and the empty folder.
- Removed the selected overlapping/general guides from `docs/`; `docs/PROJECT_MAP.md` is the current maintained project map.
- Removed the unused CSS recovery copies `index.css.bak` and `index.full.css` after no active application imports were found.
- Removed root `multi-bot.js` and `diagnose.js`; Render is configured to run the independent Bridge under `bridge/`.
- Removed the selected root development log files.
- Removed the saved visual-proof JSON and screenshots under `scratch/` and the empty folder.

`GS.rar` was explicitly retained because its contents and recovery purpose were not inspected. Root `README.md`, `DEPLOYMENT.md`, `DESIGN.MD`, `PERFORMANCE-IMPROVEMENT-PLAN.md`, Bridge documentation, GAS architecture notes, environment files, deployment configuration and all source files were not included in the approved cleanup groups.
