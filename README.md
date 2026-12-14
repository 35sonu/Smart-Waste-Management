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
docker compose exec gateway npm run db:seed               # sample New Delhi data (labelled seed)
```
Generate a JWT secret: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
