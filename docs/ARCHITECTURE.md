# WasteWise architecture

## The flow

```
Waste image → Image processing → MobileNetV2 → Waste category → Collection planning → Smarter route
```

In the running system:

```
                    ┌─────────────────────────── Web app (React, TS, Vite, Tailwind, React Query, Leaflet, Recharts)
                    │  REST + JSON, JWT bearer
                    ▼
┌───────────────────────────────────────────────┐
│ Service 3: gateway (Node.js, TS, Express 5)  │  auth and roles, validation (zod), business rules:
│  orchestration layer                          │  pickups, hubs, rewards engine, dashboards, analytics
└───────┬──────────────────────┬────────────────┘
        │ POST /predict        │ POST /optimize          ← X-Service-Token, timeouts, retries
        ▼                      ▼
┌──────────────────┐   ┌──────────────────────────┐
│ Service 1:       │   │ Service 2:               │
│ classifier       │   │ route optimizer          │
│ FastAPI + TFLite │   │ FastAPI + OR-Tools VRP   │
│ MobileNetV2      │   │ + nearest-stop baseline  │
└──────────────────┘   └──────────────────────────┘
        │                      
        ▼ (gateway only)
PostgreSQL (Supabase)   ·   Image storage (Supabase Storage; a Docker volume locally)
```

1. **Image to category.** A resident photographs an item in the Sorting Assistant. The gateway:
   - normalises the image: EXIF rotation, resize, strips location metadata
   - sends it to the classifier, which returns one of six categories (plastic, paper, glass, metal, organic, other) with scores and a confidence
   - stores the photo and the result
   - awards points
   - shows which Delhi bin the item goes in (green wet, blue dry, black hazardous) and the nearest hubs that accept it.
2. **Category to collection.** Each pickup records the waste types the household is handing over. The Sorting Assistant is how residents learn which types those are. Each truck has the waste types it accepts (for example, recycling trucks take no organic waste). When the admin plans a day, the gateway sends the optimizer:
   - every scheduled pickup, with its location, types, weight and time window
   - the area's fleet, with capacity, accepted types and shift
3. **Smarter route.** The optimizer:
   - solves a capacitated vehicle-routing problem with time windows
   - also computes a baseline route
   - returns per-truck stop order, ETAs, distance, time, fuel and CO₂, plus the saving against the baseline.

   The collector sees the route on a map. As they record stops, the household is paid points, and the "sorted correctly" check becomes the household's sorting accuracy.

## Why three services

| | Classifier | Route optimizer | Gateway |
|---|---|---|---|
| Language | Python (the ML ecosystem) | Python (OR-Tools) | TypeScript (web API, shared types with the UI) |
| Load profile | CPU per image, bursty | CPU per plan, a few times a day | many small I/O-bound requests |
| State | none | none | owns the database |
| Changes when | a new model is trained | the routing model changes | features change |

- **Independent deploys:** a new model ships as a new classifier image with no gateway deploy, and the same goes the other way.
- **Failures stay contained:** if the classifier is down, scanning returns a clear "unavailable" message while booking, hubs and rewards keep working. `GET /health` reports each service separately.
- **Independent scaling:** the stateless Python services can run as many replicas as needed behind a load balancer, and only the gateway talks to the database.
- **Security:** the Python services hold no secrets and no data. On the free hosting plan they need public URLs, so they require a shared `X-Service-Token` that only the gateway has.

The cost is one network hop per scan (about 20 ms round trip locally) and three deploys. The gateway handles the hop with timeouts and retries: two retries for a scan and one for an optimizer call; retrying is safe because classifying and optimising are pure functions of their input.

## Classifier: MobileNetV2 with transfer learning

- **Why MobileNetV2:**
  - **Size and speed:** 3.5 M parameters, and on a CPU it runs one 224×224 image in about **15 ms** here (median over 20 runs).
  - **Fits free hosting:** the service uses about 61 MB of memory, inside a 512 MB instance.
  - **Accuracy:** good enough for six visually distinct classes. A ResNet-50 would be about 7× larger for a small gain on a dataset this size.
- **Transfer learning:** training is in `services/classifier/train/train.py`, run on Google Colab.
  1. Keras MobileNetV2 with ImageNet weights, base frozen, a new 6-way softmax head trained for up to 10 epochs. Augmentation: horizontal flips, small rotations, zoom, contrast. Early stopping. Balanced class weights, because "other" (clothes, shoes, trash, batteries) dominates the Kaggle data.
  2. Fine-tuning: the top of the base is unfrozen from layer 100 at a 100× lower learning rate, for up to 10 more epochs.
  3. Export to TFLite.
  4. Evaluation on a **15% held-out test split** never seen in training (another 15% is used for validation). The script reports accuracy, per-class precision and recall, and the confusion matrix of the **exact TFLite file the service runs**, written to `metrics.json`.
- **Dataset:** Kaggle "Garbage Classification" (12 classes, mapped onto our six in `app/categories.py`, for example brown, green and white glass → glass; biological → organic).
- **Serving:** the TFLite runtime, not full TensorFlow. The image is about 450 MB instead of about 2 GB, and startup is fast. Preprocessing matches training exactly: EXIF rotate, RGB, 224×224, `mobilenet_v2.preprocess_input`. Unit tests pin it.
- **Honesty when there's no trained model:**
  - The service falls back to stock ImageNet MobileNetV2. A mapping from ImageNet labels to our categories turns its 1,000 classes into our six, and `coverage` measures how much of the probability fell on mapped labels.
  - It reports `model_version: "imagenet-fallback"` with no accuracy number, and the UI says so.
  - Low-confidence results ask the user ("Not sure, what is it?"), and the answers are saved, exportable as `GET /api/scans/corrections.csv` to grow a retraining set.

## Route optimisation and how savings are measured

- **Solver:** Google OR-Tools vehicle routing (`services/route-optimizer/app/solver.py`).
  - **Capacity:** each truck's kg limit against each pickup's estimated weight.
  - **Time windows:** the booked slot: 08–11, 13–16 or 18–21, Delhi time.
  - **Shifts:** each truck's working hours.
  - **Waste types:** a pickup can only go on a truck that accepts all of its types.
  - **Search:** cheapest-arc first solution, then guided local search for up to 5 s per area-day (about 1 s typical).
  - Pickups that can't be placed come back as "unrouted" with the reason.
- **Distances:** straight-line (haversine) distance × **1.3** road factor. There's no road network. 1.3 is a common detour factor for dense city grids and is a parameter, not a measurement. Time is distance at **18 km/h** plus **4 minutes per stop**.
- **Fuel and CO₂:** **0.4 L/km** diesel for a loaded collection truck, and **2.68 kg CO₂ per litre**. All of these are editable settings in the database.
- **The baseline:** the same trucks and the same stops, visited slot by slot, always driving to the **nearest unvisited stop**. That's what a sensible driver does with a list and a map. It's a deliberately fair comparison: against a random or fixed order the saving would look much bigger and mean nothing.
- **Measured result (seed data):** the seed plans 4 weeks of past days with the real optimizer, 140 area-days and 2,232 pickups, every one routed.
  - **Overall:** optimised routes are **8.1% shorter** than the baseline (4,417 km vs 4,808 km).
  - **Per day:** between 0% and 30%, depending on how the stops happen to fall.
  - **Busy days** (23–31 stops per area) gave **9–13%**.
  - The admin Analytics page and each route show the number for the selected period.
- **What isn't optimised:** live traffic and real roads. For both, a routing engine such as OSRM or Valhalla would supply the distance matrix. The solver wouldn't change.

## Rewards engine

One function, `awardPoints(tx, { userId, trigger, sourceType, sourceId })` in `services/gateway/src/services/rewards.ts`, is used by every feature: scans, hub check-ins, completed pickups, correct sorting, referrals, verified dumping reports and drive attendance.

- **Rules from the database:** points per trigger and a daily cap come from `reward_rules`, so an admin can change them without a deploy. Daily caps count in Delhi time.
- **Idempotent:** a unique key on (user, trigger, source) means retries and double-clicks can't pay twice.
- **In the caller's transaction:** points move together with the thing they're for, or not at all.
- **After each award it updates:**
  - the streak
  - challenge progress
  - badges (criteria such as "25 scans" are stored as data)
  - the level, which counts lifetime earned points, so spending never lowers it
- **Notifications and certificates:** each badge or level issues a certificate with a public verification link.
- **Spending:** redemptions and donations use `spendPoints` inside a transaction that locks the reward row. Stock, level and balance are checked together, and a client request ID makes a retried redeem return the same coupon.
- **The balance** is always the sum of the ledger; nothing is cached that could drift.

## Data

PostgreSQL with Drizzle ORM and migrations (`services/gateway/drizzle/`). 30 tables (schema in `services/gateway/src/db/schema.ts`):

| Group | Tables |
|---|---|
| People and places | users, addresses, areas |
| Pickups | pickups, pickup_schedules |
| Collection | vehicles, routes, route_stops |
| Sorting | scans |
| Hubs | hubs, hub_materials, hub_visits |
| Rewards | points_ledger, reward_rules, levels, badges, user_badges, rewards_catalog, redemptions, certificates |
| Community | challenges, challenge_participants, community_projects, donations, referrals, dumping_reports, drives, drive_participants |
| Other | notifications, settings |

- **Seed data:** demo rows are flagged `is_seed`, shown as "demo" in the UI, and created only by the seed script.
- **No fixed numbers:** nothing on screen is hard-coded. Every number comes from these tables or from a computation over them.

## Security

- **Passwords:** bcrypt.
- **Tokens:** JWTs carry a token version, so a password change or deactivation logs out every session.
- **Secrets:** no fallback secrets; the gateway refuses to start without a strong `JWT_SECRET`.
- **Roles:** enforced in the API on every route, and the web app only hides what the API would refuse. The e2e tests check both.
- **Input checks:** zod on every input, helmet, CORS limited to the web origin, rate limits (300/min per IP; sign-in 20 per 15 min).
- **Images:** stripped of EXIF location, stored privately, and served through short-lived signed URLs.
- **CSV exports:** IDs only, with spreadsheet-formula injection neutralised.

## Scaling to a whole city

| Pressure | What to do |
|---|---|
| More scans | Run more classifier replicas behind a load balancer (stateless). For bursts, put scans on a queue (Redis or SQS): the gateway stores the photo, returns "processing", and a worker classifies it and notifies the user. Batch inference on one CPU or GPU worker raises throughput a lot. |
| More API traffic | Run several gateway replicas. Auth is a stateless JWT; move the rate-limit counters to Redis. Add a read replica for analytics queries. |
| Bigger planning days | Plan per area in parallel (areas are independent), raise the solver time limit, and cache the distance matrix. Use a road-network matrix (OSRM) once it matters. |
| Orchestration | The three images already run anywhere. Kubernetes (or Render or ECS autoscaling) can scale the classifier on CPU or queue depth, and the gateway on request rate. |
| Caching | Hub lists, the sorting guide and leaderboards change slowly and can be cached for a minute. Dashboards can use materialised daily aggregates. |
| Notifications | They're polled every 60 s today. At scale, move to server-sent events or WebSockets through a pub/sub channel. |

## Testing

| Suite | Count | Covers |
|---|---|---|
| Gateway (vitest + supertest, real Postgres) | 96 | auth, scheduling rules and cut-offs, concurrent bookings, rewards engine, redemption transaction, routes, hubs, analytics, CSV |
| Web (vitest + Testing Library) | 33 | pages and components with a mocked API |
| Classifier (pytest) | 17 | preprocessing, model loading, API errors, service token |
| Route optimizer (pytest) | 13 | optimised never longer than baseline, capacity, time windows, waste types, API |
| End-to-end (Playwright + axe) | 15 | every role's main flows in a real browser, plus WCAG 2.1 AA checks of 15 pages in light and dark mode |

CI (`.github/workflows/ci.yml`) runs lint, type checks, all suites, Docker builds and the end-to-end suite on every push.
