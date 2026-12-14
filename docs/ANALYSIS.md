# WasteWise: Phase 1 Analysis

Branch: `rebuild-from-scratch` (from `main` @ `4cdc50d`). Date: 2026-12-15.

Sources read:
- the original repo (`main`, identical to `Smart-Waste-Management-main.zip` and GitHub `35sonu/Smart-Waste-Management`)
- `Projects_DeepDive_Kyndryl_Prep.pdf` §2
- `WasteWise — Interview Speech.pdf`
- branch `rebuild-v2` + `MASTER_PROMPT.md`
- the product spec (§3 of the master prompt)

Every claim below was checked against the code with `git grep` / `git show` on `main`, plus a clean
install, build and type-check of a copy of `main` (see §2.1).

---

## 1. What the original repo claims vs what it does

| Area | README / docs claim | Reality in code (`main`) |
|---|---|---|
| Name and stack | "EcoWaste Manager", React 18, Tailwind 3, Vite 5, ESLint, PostCSS, Service Worker | React 19, Tailwind 4, Vite 6 (`package.json`). No ESLint config, no service worker. |
| AI sorting | "98.5% accuracy computer vision" (`README.md:26`, `app/routes/home-beautiful.tsx:47`) | No model at all. The wired page `app/routes/sort-beautiful.tsx` runs `setTimeout(2000)` and always returns "Plastic Water Bottle, 96%". The backend `POST /api/waste/classify` (`backend/src/routes/waste.ts:69-136`) guesses from the **filename** string, and no image is ever uploaded. |
| Route optimisation | "Reduce emissions by 40% with ML-powered planning", "real-time traffic integration" | `app/routes/route-optimizer.tsx` sorts 3 hard-coded addresses by priority after a fake 2 s delay. No coordinates, no distance, no ML, no traffic. |
| Hub map | "Interactive real-time map, live availability" | `app/components/InteractiveMap.tsx` draws a static SVG. `leaflet` and `react-leaflet` are installed but imported nowhere. Hubs are a hard-coded array. |
| Scheduling | "Smart scheduling, calendar, booking flow" | `app/routes/schedule-beautiful.tsx` is a UI with local state only. Nothing is saved, and there is no API route for pickups (`backend/src/routes/collections.ts` returns "Coming soon"). |
| Rewards | "Points, badges, leaderboards" | `app/routes/rewards-beautiful.tsx` uses hard-coded arrays. There is no reward logic anywhere in the backend. |
| Dashboard / analytics | "Real-time insights" | `app/routes/dashboard-simple.tsx` uses a hard-coded `demoUser` (2450 pts) and `monthlyStats`. `backend/src/routes/analytics.ts` returns "Coming soon". |
| Admin panel | User management, analytics, configuration | `app/routes/admin.tsx` plus `components/admin/*` render mock data. **There is no auth or role guard on `/admin`.** |
| Auth | "Sign in with Google" (Firebase), session persistence | `AuthContext` and `authService` (Firebase) are only used by `app/layouts/main.tsx`, which is **not wired**: `routes.ts` uses `layouts/main-simple.tsx`. In "demo mode" a fake user is created after 1.5 s. A separate backend has phone-OTP + JWT auth that the frontend never calls. |
| Backend API | Hubs, collections, users, analytics | 6 routers. `hubs`, `collections`, `users` and `analytics` are all "Coming soon" stubs (8 handlers). Only `auth` and `waste` have logic. |
| Live URLs | GitHub Pages + Render | `README.md:15` still says `https://YOUR-RENDER-SERVICE.onrender.com`. The Pages workflow was switched to manual-only (`.github/workflows/deploy.yml`). The frontend never calls the backend, so even a deployed API would be unused. |
| Screenshots | 6 screenshots in README | `screenshots/` contains only `README.md`. All 6 image links are broken. |
| Docs consistency | `PROJECT_DOCUMENTATION.md` says routes `home.tsx`, `/recycling-hubs`, layout `main.tsx` | The wired routes are the `*-beautiful` / `*-simple` files at `/hubs`, with layout `main-simple.tsx`. The docs describe a different version of the app. |
| Status | `APPLICATION_STATUS.md`: "FULLY OPERATIONAL", "Zero security vulnerabilities" | Only demo mode works. See §2. |

**Summary:** the original repo is a static, animated UI prototype. No feature reads or writes real data,
there is no ML model, no route algorithm, and frontend and backend are not connected.

---

## 2. Mistakes and problems

### 2.1 Build and type-check (clean copy of `main`, `npm ci`)
| Check | Result |
|---|---|
| `npm ci` (root) | ✅ installs |
| `npm run build` | ✅ exits 0, **but the output has 0 CSS files**. `build/server/index.js` links `app/app-full.css`, which is not in `build/client`, so **the production site is unstyled**. |
| `npm run typecheck` | ❌ **70 errors**. The root `tsconfig.json` also type-checks `backend/` (56 errors from mismatched config), plus 14 frontend errors in `AuthModal.tsx`, `MobileNavigation.tsx`, `authService.ts` and the unwired route files. |
| `backend: npx tsc --noEmit` | ✅ 0 errors with its own tsconfig |
| `npm audit --omit=dev` (today, with the lockfiles as committed) | root: 24 vulnerabilities (6 critical, 8 high). backend: 10 (3 critical, 5 high). `APPLICATION_STATUS.md` says "zero". Some advisories may have been published after the repo was written, but the lockfiles were never updated. |

### 2.2 Repository hygiene
- **`backend/node_modules` is committed: 2,765 files** (e.g. `typescript/lib/typescript.js`, 9 MB). This is why the repo is huge.
- **`backend/dist/` is committed**, and it has drifted from source (`dist/routes/waste.js` has 167 lines, `src/routes/waste.ts` has 195).
- **`backend/.env` is committed** and contains a 40-character `JWT_SECRET`. It's public in history, so treat it as leaked.
- `react-router-0.cpuprofile` (7.8 MB), `lighthouse-homepage-report.html` and `lighthouse-report-final.html` (0.6 MB each), `performance-audit-report.md`, `WORKSPACE_BACKUP_GUIDE.md`, `analyze-bundle.cjs` and `verify-app.cjs` are committed debug artefacts.
- `backend/backend/tsconfig.json`: an accidental nested folder.

### 2.3 Dead code and duplicates
- **4 stylesheets:** `app/app.css`, `app-full.css`, `app-minimal.css`, `app-simple.css`. Only `app-full.css` is used, and it is loaded as a raw `<link href="app/app-full.css">` (`app/root.tsx:15`) instead of being imported. Vite therefore does not bundle it, so the production build ships without its styles. See §2.1.
- **Unwired route files (7):** `home.tsx`, `home-simple.tsx`, `dashboard.tsx`, `schedule.tsx`, `sort.tsx` (819 lines), `rewards.tsx`, `recycling-hubs.tsx`.
- **Unused components and layouts:** `TopBar-modern`, `TopBar-simple`, `MobileNavigation-modern`, `MobileNavigation-simple`, `LoadingSpinner`, `layouts/main.tsx` (and with it `AuthModal`, `AuthContext`, `authService`, `lib/firebase.ts`, `Toast`), `welcome/`.
- **Unused dependencies:** `@google-cloud/firestore` (a server SDK in a frontend), `chart.js`, `react-chartjs-2`, `leaflet`, `react-leaflet`, `react-hook-form`, `zustand`, and effectively `firebase`, which is only reachable from the unwired layout. In the backend, `multer` and `nodemailer` are installed but never imported.

### 2.4 Mock data
Every page has hard-coded data: `demoUser`, `recentActivity`, `monthlyStats`, `recentSorts`, `mockPickupPoints`, hub arrays, rewards and leaderboard arrays, and admin analytics. The backend's `GET /api/waste/history` returns hard-coded `plastic_bottle.jpg` / `fruit_peels.jpg` records. The marketing numbers "98.5%", "40%" and "99.9% uptime" are invented.

### 2.5 Security
- JWT fallback secret `'fallback-secret'` (`backend/src/middleware/auth.ts:21`, `models/User.ts:96`). A missing env var silently makes every token forgeable.
- OTP auth (`backend/src/controllers/auth.ts`):
  - 4-digit codes from `Math.random()`
  - no attempt limit or rate limit, so the code space can be brute-forced
  - codes logged to the console
  - codes returned in the response in development
  - codes stored in an in-process `Map`, so they are lost on restart and don't work across instances
- `/admin` is open to anyone. There are no role checks anywhere in the UI.
- There is no rate limiting, and no input validation library (manual `if (!x)` checks).
- The leaked `JWT_SECRET` (§2.2).

### 2.6 Missing error handling and quality
- No tests at all (no `*.test.*` / `*.spec.*` outside `node_modules`). There is no lint config, though CI runs `npm run lint --if-present` (a no-op).
- The backend calls `process.exit(1)` if MongoDB is unreachable, and the frontend has no API error states (it has no API calls).
- The CI workflow builds on Node 18 and 20 and deploys `build/client` to Pages. But the app is SSR (`react-router.config.ts` has `ssr: true`), so a static Pages deploy has no server and the routes 404 on refresh.
- `render.yaml` sets `FRONTEND_URL` to the Pages URL even though the comment says the frontend moved to Render.

---

## 3. Gap table (original `main` vs the two specs)

Legend: ✅ exists · 🟡 partly · ❌ missing · ⛔ contradicts the spec. The last column says what `rebuild-v2` already has that can be reused.

### 3.1 Architecture (Kyndryl PDF §2 + Interview Speech)
| Item | Original | Notes | Reusable from `rebuild-v2` |
|---|---|---|---|
| MobileNetV2 classifier | ❌ | fake `setTimeout` / filename guess | preprocessing + ImageNet→category map (ONNX; needs porting to TF/TFLite) |
| Transfer learning / fine-tuning | ❌ | | `train.py` logic (PyTorch, to be rewritten in Keras) |
| TensorFlow | ❌ | | ❌ (v2 used ONNX Runtime) |
| 6 categories | ⛔ | UI has 3 (Recyclable / Organic / General) | ✅ 6 categories + tips |
| Route optimisation service | ⛔ | priority sort of 3 fixed addresses | NN + 2-opt + haversine in TS (needs porting to Python, adding VRP/capacity) |
| "25% more efficient" | ⛔ | README says 40%, invented | v2 computes savings vs baseline (to extend with fuel/CO₂) |
| 3 Docker microservices | ⛔ | one frontend Dockerfile, backend has none | v2 has 3, but route logic sits in the API instead of its own service |
| API / orchestration layer | 🟡 | Express API exists, mostly stubs, never called | v2 API (Mongo; spec now wants Postgres) |
| Docker Compose, one command | ❌ | | ✅ compose + nginx pattern |

### 3.2 Product spec (§3)
| Feature | Original | Gap |
|---|---|---|
| 3.1 Roles: household / collector / admin, JWT, guards | 🟡 | Backend JWT with role field. No guards anywhere, UI auth not wired. |
| 3.2 Booking a pickup (date, slot, address, types, notes) | 🟡 | UI only, nothing persisted |
| 3.2 Saved addresses | ❌ | |
| 3.2 Recurring schedules (weekly / bi-weekly / monthly) | ❌ | |
| 3.2 Status flow scheduled→assigned→en_route→completed/missed/cancelled | ❌ | |
| 3.2 Reschedule / cancel with 2 h cut-off | ❌ | |
| 3.2 Slot capacity per area/day | ❌ | |
| 3.2 Reminders (in-app + email, day before, en route) | ❌ | |
| 3.3 Upload + live camera capture | 🟡 | UI buttons, no real upload |
| 3.3 6 categories + 3 groups, confidence bars | ⛔ | 3 groups only, fake confidence |
| 3.3 Tips, bin, nearest accepting hub | 🟡 | static tips; no hub link |
| 3.3 Points per scan with daily cap; collector-verified bonus | ❌ | |
| 3.3 Scan history with filters | ⛔ | hard-coded list |
| 3.3 Low-confidence confirm/correct, stored for retraining | ❌ | |
| 3.4 Leaflet map, user location, clusters | ⛔ | static SVG |
| 3.4 Filter by material, search, open-now | 🟡 | material filter on a static list |
| 3.4 Distance (haversine), hours, contact | 🟡 | static strings |
| 3.4 Get Directions | ❌ | |
| 3.4 Check-in (≤100 m or QR), one per hub per day | ❌ | |
| 3.4 Admin hub CRUD | ❌ | API stub |
| 3.5 Date + area → day's pickups → ordered stops per vehicle | ❌ | |
| 3.5 Waste-stream grouping, vehicle capacity, depot | ❌ | |
| 3.5 Distance, time, fuel, CO₂ + baseline / savings % | ⛔ | invented "40%" |
| 3.5 Route on map; collector marks stops completed/missed | ❌ | |
| 3.6 Points for on-time pickups, verified sorting, hub visits | ❌ | |
| 3.6 Levels and badges in DB, admin-editable | ⛔ | hard-coded |
| 3.6 Rewards catalog (stock, expiry), coupons | ⛔ | hard-coded |
| 3.6 Donations to community projects with live goal | ❌ | |
| 3.6 `reward_rules` triggers (pickup, sorting, hub, referral, dumping report, drives, challenges) | ❌ | |
| 3.6 Progress bar, streaks | 🟡 | static UI |
| 3.6 Leaderboards weekly / monthly / all-time / by area | ⛔ | hard-coded |
| 3.6 Impact: CO₂ and kg diverted with documented factors | ⛔ | hard-coded numbers |
| 3.6 Wallet + append-only ledger | ❌ | |
| 3.6 Atomic redemption + coupon code | ❌ | |
| 3.6 Digital certificates with verification ID | ❌ | |
| 3.6 Tiered benefits per level | ❌ | |
| 3.6 Social sharing (Web Share API, OG image) | ❌ | |
| 3.6 Community challenges with participants and progress | ⛔ | hard-coded |
| 3.6 Anti-abuse: idempotency keys, caps, geo-checks, review queue | ❌ | |
| 3.7 User dashboard (profile, activity charts, wallet, impact, rank, challenges) | ⛔ | hard-coded `demoUser` |
| 3.8 Admin: collection overview by category / area / period | ⛔ | mock |
| 3.8 Admin: route insights + pickup-density heatmap | ❌ | |
| 3.8 Admin: engagement, environmental impact | ⛔ | mock |
| 3.8 Admin: rule-based alerts and recommendations | ❌ | |
| 3.8 Admin management screens (users, hubs, catalog, rules, challenges, reports, vehicles) | ⛔ | mock user table only |
| 3.8 CSV export | ❌ | |
| 3.9 Notifications table + bell + SSE/WebSocket | ❌ | |
| 3.9 Email + scheduled jobs (reminders, streaks, challenge rollover) | ❌ | `nodemailer` installed, unused |
| Dark / light mode | ✅ | `ThemeContext` works (keep the idea) |
| Tests, lint, CI | ❌ | |

---

## 4. Where the README and the PDFs disagree (the rebuild follows the PDFs + §3)
| Topic | README / original | PDFs | Rebuild |
|---|---|---|---|
| Classification | "98.5% accuracy", 3 groups | MobileNetV2, transfer learning, TensorFlow, 6 categories | Keras MobileNetV2 fine-tuned, 6 categories (+3 groups in the UI), **real measured accuracy** in `metrics.json` |
| Efficiency | "40% fewer emissions" | "25% more efficient pickups" | Computed per route vs baseline. We report whatever the seed data and the algorithm actually produce. If it isn't ~25%, `INTERVIEW_NOTES.md` will say so. |
| Architecture | One React Router SSR app (+ unused Express API) | 3 independent Docker microservices: classifier, route optimiser, API/orchestration | Exactly those 3 + Postgres + web |
| Database | MongoDB (backend), Firebase (frontend) | not specified | PostgreSQL (§4.3 of the prompt) |
| Name | "EcoWaste Manager" | "WasteWise" | WasteWise |
| Auth | Google sign-in (Firebase) / phone OTP | not specified | Email + password, JWT, 3 roles (§3.1) |

---

## 5. Proposed architecture

```
 Browser (React + TS + Vite + Tailwind, React Query, Leaflet, Recharts)
        │  REST  +  SSE (/api/notifications/stream)
        ▼
 ┌────────────────────────────── services/gateway (Node 22 + TS, Express) ─────────────────────────────┐
 │ auth/roles · pickups & schedules · hubs · scans · rewards engine · wallet · dashboards · cron jobs  │
 │ zod · helmet · rate-limit · pino logs · OpenAPI · timeouts+retries to downstream · image storage     │
 └───────────┬────────────────────────────────┬───────────────────────────────────┬────────────────────┘
             │ POST /predict                  │ POST /optimize                    │ SQL (Drizzle)
             ▼                                ▼                                   ▼
  services/classifier                 services/route-optimizer              PostgreSQL 16
  FastAPI + TFLite runtime            FastAPI + OR-Tools CVRP                (Render / Supabase)
  (model trained with TF/Keras)       (fallback: NN + 2-opt)
```

Notes:
- **Classifier:** train with `tensorflow` (Keras MobileNetV2) in `train/`, export `model.keras` + `model.tflite`, and serve with the TFLite runtime (`ai-edge-litert`) so the container fits the 512 MB free tier. With no trained model it falls back to the ImageNet MobileNetV2 (`model_version: "imagenet-fallback"`).
- **Route optimiser:** OR-Tools capacitated VRP with time windows, with NN + 2-opt as a fast fallback. Baseline = stops in booking order per vehicle. Returns km, minutes, fuel L and CO₂ kg using factors from the request, plus savings %.
- **Gateway:** the only service the browser talks to. It owns the DB and calls the other two over the internal network.
- **Web:** static build served by nginx in Docker, or a static host in production.

### 5.1 Folder layout
```
wastewise/
  services/
    classifier/        app/ (main.py, model.py, categories.py)  train/ (train.py, prepare_dataset.py)  tests/  Dockerfile
    route-optimizer/   app/ (main.py, vrp.py, heuristics.py, geo.py)  tests/  Dockerfile
    gateway/           src/ (routes/, services/rewards.ts, jobs/, db/schema.ts, db/migrations/, seed/)  test/  Dockerfile
  web/                 src/ (pages/, components/, features/*, lib/api.ts, hooks/)  e2e/ (Playwright)  Dockerfile
  docs/                ANALYSIS.md  ARCHITECTURE.md  API.md  DEPLOY.md  INTERVIEW_NOTES.md
  docker-compose.yml   render.yaml   .github/workflows/ci.yml   README.md
```
The original `app/`, `backend/`, debug artefacts and committed `node_modules` will be removed in one
Phase 2 commit. They stay recoverable from git history and `main`.

### 5.2 Database schema (PostgreSQL)
Main columns only. All tables have `id` (uuid) and `created_at`.

| Table | Key columns |
|---|---|
| `areas` | name, city, polygon or centre (lat, lng), daily_capacity (pickups/day) |
| `users` | name, email (unique), password_hash, role (`household`/`collector`/`admin`), area_id, referral_code (unique), referred_by, level_id, streak_days, last_active_date |
| `addresses` | user_id, label, line1, lat, lng, area_id, is_default |
| `pickup_schedules` | user_id, address_id, categories[], slot, frequency (`weekly`/`biweekly`/`monthly`), start_date, end_date, active |
| `pickups` | user_id, address_id, area_id, schedule_id?, date, slot, categories[], est_weight_kg, actual_weight_kg, notes, status (scheduled/assigned/en_route/completed/missed/cancelled), route_id?, completed_at; unique(schedule_id, date) |
| `vehicles` | code, capacity_kg, allowed_categories[], depot_lat, depot_lng, area_id, active |
| `routes` | date, area_id, vehicle_id, collector_id, distance_km, duration_min, fuel_l, co2_kg, baseline_distance_km, baseline_fuel_l, savings_pct, status |
| `route_stops` | route_id, pickup_id, seq, eta, status (pending/completed/missed), completed_at |
| `scans` | user_id, image_url, category, group, confidence, scores jsonb, model_version, corrected_category?, verified_by?, verified_at, points_awarded |
| `hubs` | name, area_id, address, lat, lng, phone, hours jsonb (per weekday), qr_secret, active |
| `hub_materials` | hub_id, category (PK both) |
| `hub_visits` | user_id, hub_id, visit_date, method (`geo`/`qr`), distance_m; unique(user_id, hub_id, visit_date) |
| `reward_rules` | trigger (unique: `pickup_on_time`, `scan`, `scan_verified`, `hub_visit`, `referral`, `dumping_report_verified`, `drive_joined`, `challenge_completed`), points, daily_cap, active |
| `points_ledger` | user_id, delta, trigger, source_type, source_id, idempotency_key (unique), balance_after, note. **Append-only.** |
| `levels` | name, min_points, benefits jsonb |
| `badges` / `user_badges` | code, name, description, criteria jsonb / user_id, badge_id, awarded_at (unique pair) |
| `challenges` / `challenge_participants` | title, period (`weekly`/`monthly`), metric, target, starts_at, ends_at, points / challenge_id, user_id, progress, completed_at |
| `rewards_catalog` / `redemptions` | title, partner, cost_points, stock, expires_at, active / user_id, reward_id, cost_points, coupon_code (unique), status |
| `community_projects` / `donations` | title, goal_points, raised_points / project_id, user_id, points |
| `referrals` | referrer_id, referee_id (unique), rewarded_at |
| `dumping_reports` | user_id, photo_url, lat, lng, description, status (`pending`/`verified`/`rejected`), reviewed_by |
| `drives` / `drive_participants` | title, area_id, date, lat, lng / drive_id, user_id, attended |
| `notifications` | user_id, type, title, body, link, read_at |
| `certificates` | user_id, kind (level/milestone), title, verification_id (unique), issued_at |
| `settings` | key, value (impact factors such as kg CO₂ per kg recycled, fuel L/km, CO₂ kg/L, scan daily cap) |

The rewards engine is one function: `awardPoints(userId, trigger, sourceId)`. It reads `reward_rules`,
checks the daily cap, and inserts into `points_ledger` with `idempotency_key = trigger:sourceId`
(`ON CONFLICT DO NOTHING`). Then it re-evaluates the level and badges and emits notifications. All of
this happens in one transaction.

---

## 6. Open questions for you (my recommendation in **bold**)
1. **Database host:** **Supabase** (free, does not expire, includes Storage for images) or Render Postgres (free instance expires after 30 days).
2. **ORM:** **Drizzle** (SQL-first, light, plain SQL migrations) or Prisma (more widely known, heavier client).
3. **Training data and compute:** fine-tuning needs a dataset and ideally a GPU. **Kaggle "Garbage Classification" (12 classes → your 6)** trained on Google Colab (free GPU), then the model files are committed via a download script. Do you have a Kaggle account? Otherwise I'll use TrashNet from its public GitHub release and train on CPU, which takes longer and gives a smaller dataset.
4. **Image storage in production:** **Supabase Storage** (same account as the DB) or Cloudinary.
5. **Email reminders:** **in-app only for now**, with email behind an env flag (Resend needs an account and a verified domain). OK?
6. **Seed city:** **New Delhi** (as in `rebuild-v2`) or your own city?
7. **Branch base:** I based `rebuild-from-scratch` on `main`'s history so a later PR merges normally, and the old files get deleted in a commit. Or would you prefer an orphan branch with no old history?
8. **"25% efficiency":** the rebuild reports the **measured** savings. If the measured number differs from 25%, should `INTERVIEW_NOTES.md` recommend changing your speech to the real figure? **(Recommended: yes.)**
9. **Deployment target (later, Phase 11):** **Render** (3 Docker services + static web) **+ Supabase**, or Railway / Fly.io?
10. **Scope check:** Phase 8 (the full rewards system) is large. Should everything in §3.6 ship before deploying, or deploy after Phase 7 and add rewards iteratively? **(Recommended: deploy after Phase 9, with all features.)**
