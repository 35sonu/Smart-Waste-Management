# Deploying WasteWise (Render + Supabase)

The live setup:

| Piece | Where | Plan |
|---|---|---|
| Web app (static React build) | Render static site `wastewise-web` | free |
| Gateway (API, Service 3) | Render web service `wastewise-gateway` (Docker) | free |
| Classifier (Service 1) | Render web service `wastewise-classifier` (Docker) | free |
| Route optimizer (Service 2) | Render web service `wastewise-route-optimizer` (Docker) | free |
| PostgreSQL | Supabase project | free |
| Scan and report photos | Supabase Storage, private bucket `scans` | free |

Everything is described in [`render.yaml`](../render.yaml) (a Render Blueprint). Region: Singapore for Render, and choose **Mumbai (ap-south-1)** for Supabase; both are the closest to Delhi.

**Free-tier limits.**
- **Sleep:** free Render services sleep after 15 minutes without traffic, so the first request after that takes about a minute. The gateway waits up to 90 s for the other two services (`DOWNSTREAM_TIMEOUT_MS`).
- **Supabase pausing:** free Supabase projects pause after a week without activity. Open the dashboard to resume one.
- **Memory:** on 512 MB instances, measured locally the classifier uses about 61 MB, the optimizer 42 MB and the gateway 41 MB.

## 1. Supabase

1. Create a project at supabase.com (region Mumbai). Save the database password in your password manager.
2. **Database URL:** Project Settings → Database → Connection string → **Session pooler** (IPv4). It looks like
   `postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`.
   Use the session pooler: the direct connection is IPv6-only, which Render can't reach.
3. **Storage:** Storage → New bucket → name `scans`, **Private** (the gateway hands out short-lived signed URLs).
4. **Keys:** Project Settings → API → copy the **Project URL** and the **service_role** key. The service-role key bypasses row-level security, so it goes only into the gateway's environment, never into the web app or git.

The gateway creates all tables itself on start (`MIGRATE_ON_START=true`), and also creates the reference data: levels, badges, point rules, settings and areas.

## 2. Render

1. Push the branch to GitHub (`rebuild-from-scratch`, or `main` after merging).
2. In Render: **New → Blueprint**, pick the repository and branch. Render reads `render.yaml` and asks for each `sync: false` value. For a first deploy, fill in what you know and leave the URLs for step 3:

| Service | Variable | Value |
|---|---|---|
| gateway | `DATABASE_URL` | the Supabase session-pooler string from step 1.2 |
| gateway | `SUPABASE_URL` | `https://<ref>.supabase.co` |
| gateway | `SUPABASE_SERVICE_ROLE_KEY` | the service-role key |
| gateway | `CLASSIFIER_URL` | `https://wastewise-classifier.onrender.com` |
| gateway | `ROUTE_OPTIMIZER_URL` | `https://wastewise-route-optimizer.onrender.com` |
| gateway | `CORS_ORIGINS`, `PUBLIC_WEB_URL` | `https://wastewise-web.onrender.com` |
| web | `VITE_API_URL` | `https://wastewise-gateway.onrender.com` |

   Render generates `JWT_SECRET` and the shared `SERVICE_TOKEN` (env group `wastewise-internal`), and no one needs to see them.
3. **Check the real URLs.** If a name was taken, Render adds a suffix (for example `wastewise-gateway-x1y2.onrender.com`). Open each service, copy its URL, and fix the variables above where they differ. Then:
   - **gateway:** Manual Deploy → "Restart service".
   - **web:** Manual Deploy → "Clear build cache & deploy". `VITE_API_URL` is compiled into the build.
4. **Deploy order** (Blueprints start all services at once, and this is the order things settle in): classifier and optimizer, then gateway (migrates the database), then web.

## 3. Demo data (optional)

The demo data is labelled as seed in the database and the UI. Free Render services have no shell, so run the seed from your own machine against Supabase. Keep the local route optimizer running (`docker compose up -d route-optimizer`) so route history is planned by the real optimizer:

```powershell
cd services/gateway
$env:DATABASE_URL = "<Supabase session-pooler URL>"
$env:DATABASE_SSL = "true"
$env:SEED_DEMO_PASSWORD = "<a new password for the demo logins>"
$env:ROUTE_OPTIMIZER_URL = "http://localhost:8002"
$env:JWT_SECRET = "seed-only-not-used-for-tokens-0123456789abcdef"
npm run db:seed
```

- **Duration:** about 3–5 minutes over the network. It refuses to run if users already exist. Never use `--reset` against production; it's refused when `NODE_ENV=production`.
- **Photos:** seeded scans and reports have no image files.
- **After seeding:** the demo logins are `admin@wastewise.demo`, `collector@wastewise.demo` and `household@wastewise.demo` with your password. Change it, or remove the accounts, if the link will be public for long.

Without demo data, register through the web app. New accounts are households; to create the first admin, open the Supabase SQL editor and run:
`update users set role = 'admin' where email = '<your email>';`

## 4. Verify

```powershell
curl https://wastewise-gateway.onrender.com/health
curl https://wastewise-classifier.onrender.com/health
curl https://wastewise-route-optimizer.onrender.com/health
```

- **Gateway health:** must show `"status":"ok"`, `"db":"ok"`, and both services `"ok"`.
- **Without the token:** `curl -X POST https://wastewise-route-optimizer.onrender.com/optimize` must return **401**. That's the service token at work.
- **In the browser,** sign in at the web URL and check:
  - a scan, which stores its photo in the `scans` bucket
  - booking a pickup
  - admin → Route planning for tomorrow
  - the hub map
- **End-to-end tests:** they can run against the live site. They create test users, hubs and rewards, then hide the hubs and rewards (the test users stay), so prefer a staging copy:
  ```powershell
  $env:E2E_WEB_URL="https://wastewise-web-hkr9.onrender.com"; $env:E2E_API_URL="https://wastewise-gateway.onrender.com"; $env:E2E_DEMO_PASSWORD="<seed password>"; npm test
  ```
  Production has the normal sign-in limit (20 per 15 minutes per IP), which a full run exceeds. Run a single file, or wait between runs.

## 5. Using a trained classifier

Model files are git-ignored by default, and without one the service runs the ImageNet fallback and says so in the UI. After training (`services/classifier/train/README.md`):

```powershell
git add -f services/classifier/models/model.tflite services/classifier/models/classes.json services/classifier/models/metrics.json
git commit -m "classifier: trained model (test accuracy XX%)"
```

Push, then deploy the classifier. `GET /model-info` then reports the held-out test accuracy, and the Sorting Assistant shows it.

## Environment variables

| Service | Variable | Required | Notes |
|---|---|---|---|
| gateway | `JWT_SECRET` | yes | ≥ 32 random characters; the gateway refuses to start without it |
| gateway | `DATABASE_URL`, `DATABASE_SSL` | yes | `DATABASE_SSL=true` for Supabase |
| gateway | `CLASSIFIER_URL`, `ROUTE_OPTIMIZER_URL` | yes | full https URLs |
| gateway | `SERVICE_TOKEN` | when services are public | same value on all three services |
| gateway | `CORS_ORIGINS` | yes | comma-separated web origins |
| gateway | `PUBLIC_WEB_URL` | yes | hub QR posters link here; reprint posters if it changes |
| gateway | `STORAGE_DRIVER` | yes | `supabase` in production, `local` in Docker |
| gateway | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` | with `supabase` storage | service-role key is a secret |
| gateway | `APP_TIMEZONE` | no | default `Asia/Kolkata`; day boundaries for slots, caps, streaks |
| gateway | `MIGRATE_ON_START` | no | default `true` |
| gateway | `DOWNSTREAM_TIMEOUT_MS` | no | 90000 on the free plan |
| gateway | `AUTH_RATE_LIMIT` | no | sign-ins per 15 min per IP, default 20; raised only in `docker-compose.e2e.yml` |
| gateway | `EMAIL_ENABLED` | no | `false`; reminders are in-app |
| classifier, optimizer | `SERVICE_TOKEN` | when public | from the `wastewise-internal` group |
| classifier, optimizer | `PORT` | no | Render sets it |
| web (build) | `VITE_API_URL` | yes on Render | the gateway URL; empty in Docker (nginx proxies `/api`) |

## Rolling back

Every service has `autoDeploy: false`, so nothing ships without a click. To roll back, open the service's **Events** in Render and choose **Rollback** on an earlier deploy. Database migrations only add things, so an older gateway still runs against a newer schema.
