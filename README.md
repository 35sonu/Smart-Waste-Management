# WasteWise: smart waste management for urban areas

Photograph an item and an AI model tells you which of six categories it is and which bin it goes in. Book a pickup, drop off at a recycling hub, and earn points. Behind it, the city plans each day's truck routes with a vehicle-routing optimiser, and collectors follow them on their phones. Built for New Delhi.

```
Waste image → Image processing → MobileNetV2 → Waste category → Collection planning → Smarter route
```

**Live:** https://wastewise-web-hkr9.onrender.com · API: https://wastewise-gateway.onrender.com ([health](https://wastewise-gateway.onrender.com/health))

Hosted on Render's free plan with Supabase (Postgres + Storage). Services sleep after 15 minutes without visitors, so the first visit can take about a minute. How it's deployed: [docs/DEPLOY.md](docs/DEPLOY.md).

| | |
|---|---|
| ![Household dashboard](docs/screenshots/household-dashboard.png) | ![Sorting Assistant](docs/screenshots/sorting-assistant.png) |
| ![Route planning](docs/screenshots/route-planning.png) | ![Admin analytics](docs/screenshots/admin-analytics.png) |
| ![Hub locator](docs/screenshots/hubs.png) | ![Collector route, dark mode](docs/screenshots/collector-route-dark.png) |

## Architecture

```
Web app (React, TS, Vite, Tailwind, React Query, Leaflet, Recharts)
   │ REST + JWT
   ▼
Service 3: gateway (Node.js, TS, Express, Drizzle)  ──►  PostgreSQL (Supabase) + image storage
   ├──►  Service 1: classifier       (Python, FastAPI, MobileNetV2 via TFLite)
   └──►  Service 2: route optimizer  (Python, FastAPI, OR-Tools VRP)
```

Three independent Docker services plus the web app; `docker compose up` runs all of it. Why they are split, how the model is trained, how route savings are measured, and how the system scales: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

| Service | Path | Stack |
|---|---|---|
| Classifier | `services/classifier` | Python, FastAPI, TensorFlow/Keras MobileNetV2 (training), TFLite (serving) |
| Route optimizer | `services/route-optimizer` | Python, FastAPI, OR-Tools vehicle routing with capacity, time windows, waste types |
| Gateway (API, orchestration) | `services/gateway` | Node.js, TypeScript, Express 5, Drizzle, PostgreSQL, zod |
| Web | `web` | React 19, TypeScript, Vite, Tailwind 4, React Query, Leaflet, Recharts |

## Features

- **Households:**
  - **Sorting Assistant:** a photo gives the category, the Delhi bin, how to prepare the item and the nearest hubs that take it. When the model is unsure, it asks the user.
  - **Pickups:** one-off and recurring, with capacity per slot and a cut-off.
  - **Hub map:** filters, opening hours, directions, and check-in by GPS or QR code.
  - **Rewards:** wallet, levels, badges, challenges, leaderboard, a rewards marketplace, donations to community projects, referrals, dumping reports and clean-up drives.
  - **Dashboard:** the household's own activity and sorting accuracy.
- **Collectors:** today's route on a map with ETAs, and for each stop: collected or missed, weight, and whether it was sorted correctly. Plus a 30-day summary.
- **Admins:**
  - **Route planning:** the optimiser plans each day, with the saving shown against a baseline.
  - **Analytics:** KPIs compared with the previous period, charts (each with a table view), a pickup-density heatmap, alerts with recommendations, and CSV exports.
  - **Management:** hubs (with QR posters), the rewards catalog, point rules, challenges, report review and users.
- **Everywhere:** light and dark mode, responsive layout, WCAG 2.1 AA checked, in-app notifications.

Every number comes from the database or a computation over it. Demo rows come only from the seed script and are labelled "demo".

## Measured results

| | |
|---|---|
| Route saving vs a nearest-stop driver (same trucks, same stops) | **8.1%** shorter overall; **9–13%** on busy days. 140 area-days and 2,232 pickups planned by the real optimiser on simulated data |
| Classifier inference | ~15 ms per image on a CPU, ~61 MB of memory |
| Classifier accuracy | **Not measured yet:** the model hasn't been trained, so the app runs the ImageNet fallback and says so. Train it with `services/classifier/train/colab_train.ipynb`; the held-out test accuracy then appears in the app and in `GET /model-info` |

## Run locally

```bash
cp services/gateway/.env.example services/gateway/.env   # then set JWT_SECRET (see below)
docker compose up --build                                 # web → http://localhost:8080
docker compose exec -e SEED_DEMO_PASSWORD=<choose one> gateway npm run db:seed:prod   # labelled New Delhi demo data
```
Generate a JWT secret: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`

The seed plans 4 weeks of route history with the optimiser (about 3 minutes).

**Demo logins** (password: the `SEED_DEMO_PASSWORD` you chose; if it was empty, the seed prints a random one once):

| Role | Email |
|---|---|
| Household | `household@wastewise.demo` |
| Collector | `collector@wastewise.demo` |
| Admin | `admin@wastewise.demo` |

## Docs

| | |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | services, model, routing, rewards engine, data, security, scaling |
| [docs/API.md](docs/API.md) · [docs/openapi.json](docs/openapi.json) | all 98 endpoints with who may call them (generated from code) |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Render + Supabase, step by step, with every environment variable |
| [docs/INTERVIEW_NOTES.md](docs/INTERVIEW_NOTES.md) | 60-second walkthrough, answers with real numbers, what the code doesn't do |
| [docs/ANALYSIS.md](docs/ANALYSIS.md) | what the original project claimed vs what it did, and the rebuild plan |
| [services/classifier/train/README.md](services/classifier/train/README.md) | dataset, split, training and metrics |

## Tests

| Suite | Where | Run |
|---|---|---|
| Gateway (API, database rules) | `services/gateway` | `npm test` (needs the Postgres container); `npm run docs:api` regenerates the API docs |
| Web (pages, components) | `web` | `npm test` |
| Classifier, route optimizer | `services/classifier`, `services/route-optimizer` | `pytest -q` |
| End-to-end, accessibility | `e2e` | see below |

End-to-end tests drive the real app in Chromium against the Docker stack. They cover sign-up, booking, the Sorting Assistant, QR hub check-in, rewards, the full book → plan → collect → reward loop across three roles, admin analytics and CSV export, report review and role checks. They also audit key pages in light and dark mode with axe (WCAG 2.1 AA, failing on serious or critical problems).

```bash
docker compose -f docker-compose.yml -f docker-compose.e2e.yml up -d --build   # raises the sign-in rate limit for tests only
docker compose exec -e NODE_ENV=development -e SEED_DEMO_PASSWORD=<choose one> gateway node dist/seed/index.js --reset
cd e2e && npm ci && npx playwright install chromium
E2E_DEMO_PASSWORD=<same password> npm test
```

Each test creates its own household. The cross-role test books a day 15–29 days ahead and starts collection on it, so after about 15 runs re-seed the database.

README screenshots are taken from the seeded demo by `SCREENSHOTS=1 npx playwright test screenshots` in `e2e/`.
