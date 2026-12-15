# WasteWise gateway API

Generated from the route files by `services/gateway/scripts/api-docs.mjs` (do not edit by hand; CI fails if it is out of date).
Machine-readable version: [openapi.json](openapi.json). 98 endpoints.

- Base URL: `http://localhost:4000` locally (or `/api` through the web app's proxy), the gateway's Render URL in production.
- Auth: `Authorization: Bearer <token>` from `POST /api/auth/login` or `/register`. "Who" is the role required; "signed in" means any role.
- Errors: `{ "error": "message", "code"?: "machine_code" }`; validation errors (400) add `issues: [{ path, message }]`.
- Limits: 300 requests a minute per IP on `/api`; sign-in and registration 20 per 15 minutes per IP. Uploads up to 5 MB (JPEG, PNG, WebP).
- Images stored on local disk (development) are served by `GET /api/files/{key}?exp=&sig=`: short-lived signed links that the API returns. In production they are Supabase Storage signed URLs.
- The classifier (`POST /predict`, `GET /model-info`) and route optimizer (`POST /optimize`) are internal services called only by the gateway, with the `X-Service-Token` header when `SERVICE_TOKEN` is set; see docs/ARCHITECTURE.md.

## Health

Source: `services/gateway/src/routes/health.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/health` | public | Status of the gateway, the database and both downstream services (503 if the database is down). |

## Auth

Source: `services/gateway/src/routes/auth.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| POST | `/api/auth/register` | public | POST /api/auth/register: always creates a household account. Staff roles are granted by an admin. |
| POST | `/api/auth/login` | public | Sign in with email and password; returns a JWT and the user. |
| GET | `/api/auth/me` | signed in | The signed-in user, with points balance and level. |

## Users and profile

Source: `services/gateway/src/routes/users.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| PATCH | `/api/users/me` | signed in | Update your own name, area or notification settings. |
| POST | `/api/users/me/password` | signed in | Changing the password revokes every other session (token_version bump) and returns a fresh token. |
| GET | `/api/users` | admin | Admin: list and search users by role, area or text. |
| PATCH | `/api/users/:id` | admin | Role, area and activation changes. Deactivating or changing the role revokes the user's sessions. |

## Areas

Source: `services/gateway/src/routes/areas.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/areas` | public | The city's collection areas (public; used on sign-up). |

## Sorting Assistant (scans)

Source: `services/gateway/src/routes/scans.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/scans/guide` | public | Sorting guide (bin, tips, examples per category). Public: it's general advice. |
| GET | `/api/scans/model` | public | Which model is serving and how accurate it measured; shown on the page for honesty. |
| POST | `/api/scans` | signed in | POST /api/scans (multipart: image, optional lat/lng) Normalise image -> classify -> store image -> save scan + award points (one transaction). |
| GET | `/api/scans` | signed in | The signed-in user's scan history with filters. |
| POST | `/api/scans/:id/feedback` | signed in | Confirm or correct a result. Stored for retraining; doesn't change points. |
| GET | `/api/scans/corrections.csv` | admin | Admin: corrections as CSV, to build a retraining set (signed image links valid 7 days). |

## Addresses

Source: `services/gateway/src/routes/addresses.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/addresses` | signed in | Your saved addresses. |
| POST | `/api/addresses` | signed in | Add an address with a map pin; the collection area is assigned from the pin. |
| PATCH | `/api/addresses/:id` | signed in | Edit an address; moving the pin re-assigns the area of its scheduled pickups. |
| DELETE | `/api/addresses/:id` | signed in | Only unused addresses can be deleted; pickups keep a reference to where they happened. |

## Pickups and recurring schedules

Source: `services/gateway/src/routes/pickups.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/pickups/slots` | signed in | Open places per date and slot for an address's area, from today through the booking window. |
| POST | `/api/pickups` | signed in | Book a one-off pickup. |
| GET | `/api/pickups` | signed in | The household's pickups: upcoming (soonest first) or past (latest first). |
| POST | `/api/pickups/:id/cancel` | signed in | Cancel your pickup (before the slot's cut-off). |
| POST | `/api/pickups/:id/reschedule` | signed in | Move your pickup to another open slot (before the cut-off). |
| GET | `/api/pickups/schedules` | signed in | Your recurring pickups. |
| POST | `/api/pickups/schedules` | signed in | Create a recurring pickup; occurrences for the next few weeks are booked right away. |
| DELETE | `/api/pickups/schedules/:id` | signed in | Stop a recurring pickup and cancel its upcoming occurrences that can still be cancelled. |
| GET | `/api/pickups/day` | admin, collector | Staff: a day's pickups with map coordinates. |

## Routes (planning and collection)

Source: `services/gateway/src/routes/routes.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/routes` | admin | Admin: a day's routes for an area, plus pickups that aren't on a route. |
| POST | `/api/routes/plan` | admin | Plan (or re-plan) a day's routes for an area. Replaces routes still in "planned" state; refuses once a route of that day has started. Runs in one transaction under an advisory lock, so two admins planning the same day can't create duplicate routes. |
| PATCH | `/api/routes/:id` | admin | Admin: re-assign a route's collector or truck. |
| GET | `/api/routes/collectors` | admin | Active collectors (for the assign dropdown). |
| GET | `/api/routes/mine` | collector | Collector: your routes for a date. |
| POST | `/api/routes/:id/start` | collector, admin | Collector: start a route; its pickups become en route. |
| POST | `/api/routes/:id/stops/:stopId` | collector, admin | Record a stop: collected (with weight and whether sorting was right) or missed. Collected pickups earn the household points; a correctly sorted pickup earns a bonus, and a referred household's first collected pickup rewards whoever referred them. The last stop completes the route. |

## Vehicles

Source: `services/gateway/src/routes/vehicles.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/vehicles` | admin | Admin: trucks with capacity, area, accepted waste types and shift. |
| POST | `/api/vehicles` | admin | Admin: add a truck. |
| PATCH | `/api/vehicles/:id` | admin | Admin: edit or deactivate a truck. |

## Recycling hubs

Source: `services/gateway/src/routes/hubs.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/hubs` | public | GET /api/hubs: active hubs, filtered by material, search text and open-now, nearest first when a location is given. |
| GET | `/api/hubs/visits/today` | signed in | Hubs the signed-in user already checked in at today. |
| POST | `/api/hubs/:id/check-in` | household | POST /api/hubs/:id/check-in with either the phone's location (must be within 100 m, and precise enough) or the code from the hub's QR poster. One check-in per hub per day; the hub must be open. Points follow the hub_visit rule (15 points, max 3 per day by default). |
| GET | `/api/hubs/admin/all` | admin | Admin: all hubs, including inactive ones, with check-ins in the last 30 days. |
| POST | `/api/hubs` | admin | Admin: add a hub (materials, weekly hours, map pin). |
| PATCH | `/api/hubs/:id` | admin | Admin: edit a hub. |
| GET | `/api/hubs/:id/qr` | admin | The hub's QR poster: an SVG linking to the web app's check-in page. |
| POST | `/api/hubs/:id/qr/rotate` | admin | New QR secret, e.g. if a photo of the poster was shared online. Old posters stop working. |

## Rewards, wallet, leaderboard, challenges

Source: `services/gateway/src/routes/rewards.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/rewards/me` | signed in | Everything the rewards page needs in one call. |
| GET | `/api/rewards/ledger` | signed in | Your points history (every entry with its balance after). |
| GET | `/api/rewards/leaderboard` | signed in | Earned points (spending excluded) by households in the period; top 20 plus the caller's own rank. |
| GET | `/api/rewards/catalog` | signed in | Rewards you can redeem, with whether you can afford them and why not. |
| POST | `/api/rewards/catalog/:id/redeem` | household | Atomic redemption: locks the catalog row, checks active/expiry/level/stock, decrements stock, spends points and issues a coupon, all in one transaction. A client-generated requestId makes double-clicks safe. |
| GET | `/api/rewards/redemptions` | signed in | Your coupons. |
| GET | `/api/rewards/projects` | signed in | Community projects you can donate points to. |
| POST | `/api/rewards/projects/:id/donate` | household | Donate points to a project. Capped at what the project still needs; the goal counter updates in the same transaction. |
| GET | `/api/rewards/challenges` | signed in | Running challenges with your progress (settles completed ones). |
| POST | `/api/rewards/challenges/:id/join` | household | Join a challenge. |
| GET | `/api/rewards/referrals` | signed in | Your referral code and the people who joined with it. |
| GET | `/api/rewards/certificates` | signed in | Your certificates (badges and levels). |
| GET | `/api/rewards/certificates/verify/:verificationId` | public | Public: anyone can check a certificate by its verification ID. Shows only what's printed on it. |

## Rewards administration

Source: `services/gateway/src/routes/adminRewards.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/admin/rewards/rules` | admin | Point rules: points per action and daily limits. |
| PATCH | `/api/admin/rewards/rules/:trigger` | admin | Change a point rule. |
| GET | `/api/admin/rewards/levels` | admin | Levels and their thresholds. |
| POST | `/api/admin/rewards/levels` | admin | Add a level. |
| PATCH | `/api/admin/rewards/levels/:id` | admin | Edit a level. |
| GET | `/api/admin/rewards/badges` | admin | Badges and their criteria. |
| POST | `/api/admin/rewards/badges` | admin | Add a badge. |
| PATCH | `/api/admin/rewards/badges/:id` | admin | Edit a badge. |
| GET | `/api/admin/rewards/catalog` | admin | The rewards catalog, including hidden items. |
| POST | `/api/admin/rewards/catalog` | admin | Add a reward. |
| PATCH | `/api/admin/rewards/catalog/:id` | admin | Edit a reward's cost, stock or visibility. |
| GET | `/api/admin/rewards/redemptions` | admin | All redemptions, filterable by status. |
| PATCH | `/api/admin/rewards/redemptions/:id` | admin | Mark a coupon used, or cancel it with a points refund. |
| GET | `/api/admin/rewards/projects` | admin | Community projects. |
| POST | `/api/admin/rewards/projects` | admin | Add a community project. |
| PATCH | `/api/admin/rewards/projects/:id` | admin | Edit a project. |
| GET | `/api/admin/rewards/challenges` | admin | Challenges. |
| POST | `/api/admin/rewards/challenges` | admin | Add a challenge. |
| PATCH | `/api/admin/rewards/challenges/:id` | admin | Edit a challenge. |
| POST | `/api/admin/rewards/points/adjust` | admin | Adjust a user's points with a reason (recorded in the ledger). |

## Community: dumping reports and drives

Source: `services/gateway/src/routes/community.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| POST | `/api/community/reports` | household | Report illegal dumping: location, description, optional photo. Points come only after an admin verifies it. |
| GET | `/api/community/reports/mine` | signed in | Your dumping reports and their review status. |
| GET | `/api/community/reports` | admin | Admin: dumping reports, filterable by status. |
| POST | `/api/community/reports/:id/review` | admin | Review queue: verifying awards the reporter (dumping_report_verified); either decision notifies them. |
| GET | `/api/community/drives` | signed in | Upcoming and past clean-up drives, with whether you joined. |
| POST | `/api/community/drives/:id/join` | household | Sign up for a drive. |
| DELETE | `/api/community/drives/:id/join` | household | Leave a drive. |
| POST | `/api/community/drives` | admin | Admin: plan a drive. |
| GET | `/api/community/drives/:id/participants` | admin | Admin: who signed up for a drive. |
| POST | `/api/community/drives/:id/attendance` | admin | After the drive: mark who came. Each attendee gets the drive_joined reward once. |

## Notifications

Source: `services/gateway/src/routes/notifications.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/notifications` | signed in | Your notifications, newest first, with the unread count. |
| POST | `/api/notifications/read-all` | signed in | Mark all your notifications read. |
| POST | `/api/notifications/:id/read` | signed in | Mark one notification read. |

## Dashboards

Source: `services/gateway/src/routes/dashboard.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/dashboard/me` | household | Household: 12 weeks of activity, upcoming pickups, sorting accuracy, this month's rank. |
| GET | `/api/dashboard/collector` | collector | Collector: today's work and the last 30 days. |

## Analytics (admin)

Source: `services/gateway/src/routes/analytics.ts`

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/api/analytics/overview` | admin | KPIs (with the previous period), daily series, per-area table, route and scan quality for a date range and area. |
| GET | `/api/analytics/heatmap` | admin | Pickup density on a grid, all or missed only. |
| GET | `/api/analytics/alerts` | admin | Things that need attention, with a recommendation and link. |
| GET | `/api/analytics/export/:dataset` | admin | CSV export: pickups, routes, scans, hub-visits or points (IDs only). |
