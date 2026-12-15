# WasteWise: Smart Waste Management for urban areas

> 🚧 Rebuild in progress on branch `rebuild-from-scratch`. See `docs/ANALYSIS.md` for the plan.
> The full README (architecture, screenshots, live links, measured numbers) arrives in Phase 11.

```
Waste Image → Image Processing → MobileNetV2 → Waste Category → Collection Planning → Smarter Route
```

| Service | Path | Stack |
|---|---|---|
| Classifier | `services/classifier` | Python, FastAPI, TensorFlow/Keras MobileNetV2 (served with TFLite) |
| Route optimizer | `services/route-optimizer` | Python, FastAPI, OR-Tools VRP / 2-opt |
| Gateway (API + orchestration) | `services/gateway` | Node.js, TypeScript, Express, Drizzle, PostgreSQL |
| Web | `web` | React, TypeScript, Vite, Tailwind, React Query, Leaflet |

## Run locally
```bash
cp services/gateway/.env.example services/gateway/.env   # then set JWT_SECRET (see below)
docker compose up --build                                 # web → http://localhost:8080
docker compose exec gateway npm run db:seed:prod          # sample New Delhi data (labelled seed)
```
Generate a JWT secret: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`

## Tests

| Suite | Where | Run |
|---|---|---|
| Gateway (API, database rules) | `services/gateway` | `npm test` (needs the Postgres container) |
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
