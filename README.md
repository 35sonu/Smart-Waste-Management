# 🌱 WasteWise — Smart Waste Management System

[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-Express_5-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://expressjs.com/)
[![Python](https://img.shields.io/badge/Python-FastAPI-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://fastapi.tiangolo.com/)
[![TensorFlow](https://img.shields.io/badge/MobileNetV2-TFLite-FF6F00?style=for-the-badge&logo=tensorflow&logoColor=white)](https://www.tensorflow.org/lite)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Supabase-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://supabase.com/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://docs.docker.com/compose/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=for-the-badge&logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)

> AI waste sorting, optimised collection routes and gamified recycling — built for New Delhi.

Photograph an item and an AI model tells you which of six categories it is and which bin it goes in. Book a pickup, drop off at a recycling hub, and earn points. Behind it, the city plans each day's truck routes with a vehicle-routing optimiser, and collectors follow them on their phones.

```
Waste image → Image processing → MobileNetV2 → Waste category → Collection planning → Smarter route
```

## 🚀 Live URLs

- **Web app:** https://wastewise-web-hkr9.onrender.com
- **API (gateway):** https://wastewise-gateway.onrender.com — [health check](https://wastewise-gateway.onrender.com/health)
- **Repository:** https://github.com/35sonu/Smart-Waste-Management

> Hosted on Render's free plan with Supabase. Services sleep after 15 minutes without visitors, so the first visit can take about a minute to wake up.

### 🔑 Demo logins

| Role | Email | What you can try |
|---|---|---|
| 🏠 Household | `household@wastewise.demo` | scan an item, book a pickup, check in at a hub, redeem rewards |
| 🚛 Collector | `collector@wastewise.demo` | follow today's route, mark stops collected |
| 🛠️ Admin | `admin@wastewise.demo` | plan routes, analytics, manage hubs and rewards |

The password is set when the demo data is seeded; ask the author for it.

## ✨ Features

### 🔥 **Core Functionality**
- **AI Sorting Assistant** - A photo gives the category, the Delhi bin (green / blue / black), how to prepare the item and the nearest hubs that take it. When the model is unsure, it asks you instead of guessing.
- **Smart Route Optimisation** - Google OR-Tools plans each day's truck routes with capacity, time slots and waste types, and shows the saving against a nearest-stop driver.
- **Pickup Scheduling** - One-off and recurring pickups, with capacity per slot and a booking cut-off.
- **Recycling Hub Finder** - Map with filters, opening hours, directions, and check-in by GPS or QR code.
- **Gamified Rewards** - Wallet, levels, badges, streaks, challenges, a leaderboard, a rewards marketplace and donations to community projects.

### 👥 **One App, Three Roles**
- **Households** - Personal dashboard with points, kg recycled, CO₂e avoided and sorting accuracy.
- **Collectors** - Today's route on a map with ETAs; record each stop as collected or missed, with weight and sorting quality.
- **Admins** - Route planning, analytics with period comparisons, a pickup heatmap, alerts, CSV exports, and management of hubs, rewards, rules and dumping reports.

### 🎨 **User Experience**
- **Light / Dark Mode** - Every page, checked for contrast in both.
- **Responsive Design** - Works on phones, tablets and desktops.
- **Accessible** - WCAG 2.1 AA checked automatically with axe; every chart has a table view.
- **100% Dynamic** - Every number comes from the database or a real computation. Demo rows come only from the seed script and are labelled "demo".

## 📸 Screenshots

### 🏠 Household Dashboard
![Household dashboard](docs/screenshots/household-dashboard.png)
*Points, recycling impact, rank, activity charts, next pickups and challenges*

### 🎯 AI Sorting Assistant
![Sorting Assistant](docs/screenshots/sorting-assistant.png)
*Upload or snap a photo — category, confidence, Delhi bin and where to drop it*

### 🚛 Route Planning
![Route planning](docs/screenshots/route-planning.png)
*Optimised truck routes on the map, with distance, time and fuel saved*

### 📊 Admin Analytics
![Admin analytics](docs/screenshots/admin-analytics.png)
*KPIs vs the previous period, charts, alerts and CSV exports*

### 🗺️ Recycling Hubs Map
![Hub locator](docs/screenshots/hubs.png)
*Hubs with open/closed status, accepted materials and check-in*

### 🏆 Rewards & Community
![Rewards](docs/screenshots/rewards.png)
*Levels, badges, challenges, marketplace and community projects*

### 📱 Collector Route (Dark Mode)
![Collector route](docs/screenshots/collector-route-dark.png)
*Stop-by-stop route for collectors, with ETAs*

## 📈 Measured Results

Real numbers from this code — no invented statistics.

| Metric | Result |
|---|---|
| 🚛 Route distance vs a nearest-stop driver | **8.1% shorter** overall, **9–13%** on busy days (140 area-days, 2,232 pickups planned by the real optimiser on simulated data) |
| ⚡ Classifier speed | **~15 ms** per image on a CPU, ~61 MB of memory |
| 🎯 Classifier accuracy | **Not measured yet** — the model hasn't been trained on waste photos, so the app runs the ImageNet fallback and says so. Train it with [`colab_train.ipynb`](services/classifier/train/colab_train.ipynb) to get the held-out test accuracy. |

## 🛠️ Tech Stack

### Frontend
- **React 19 + TypeScript** - Type-safe UI
- **Vite** - Fast dev server and builds
- **Tailwind CSS 4** - Utility-first styling with dark mode
- **React Query** - Server state and caching
- **Leaflet + OpenStreetMap** - Maps, routes and heatmap
- **Recharts** - Charts with accessible table views

### Backend (API Gateway)
- **Node.js + Express 5 + TypeScript** - REST API, auth and business rules
- **Drizzle ORM + PostgreSQL** - 30 tables, migrations, seed script
- **JWT + bcrypt** - Authentication with roles (household, collector, admin)
- **zod** - Validation of every request and of the config

### AI & Optimisation Services
- **Python + FastAPI** - Two independent microservices
- **TensorFlow / Keras MobileNetV2** - Transfer learning on the Kaggle Garbage Classification dataset
- **TFLite** - Small, fast model serving
- **Google OR-Tools** - Vehicle routing with capacity and time windows

### Infrastructure
- **Docker Compose** - Whole stack locally with one command
- **Render + Supabase** - Hosting, Postgres and photo storage
- **GitHub Actions** - Lint, type checks, unit tests, Docker builds and end-to-end tests on every push
- **Playwright + axe** - End-to-end and accessibility tests

## 🏗️ Architecture

```
Web app (React, TS, Vite, Tailwind, React Query, Leaflet, Recharts)
   │ REST + JWT
   ▼
Gateway (Node.js, TS, Express, Drizzle)  ──►  PostgreSQL (Supabase) + image storage
   ├──►  Classifier       (Python, FastAPI, MobileNetV2 via TFLite)
   └──►  Route optimizer  (Python, FastAPI, OR-Tools VRP)
```

Why it's split this way, how the model is trained, how route savings are measured and how it scales: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## 🚀 Getting Started

### Prerequisites
- **Docker Desktop**
- **Node.js** 22+ (only for running tests or the seed outside Docker)

### Installation

1. Clone the repository
```bash
git clone https://github.com/35sonu/Smart-Waste-Management.git
cd Smart-Waste-Management
```

2. Create the gateway config and set a JWT secret
```bash
cp services/gateway/.env.example services/gateway/.env
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # paste into JWT_SECRET
```

3. Start everything
```bash
docker compose up --build
```

4. Load the labelled New Delhi demo data (about 3 minutes)
```bash
docker compose exec -e SEED_DEMO_PASSWORD=<choose one> gateway npm run db:seed:prod
```

5. Open your browser at http://localhost:8080 and sign in with a demo login above and your password.

## 📁 Project Structure

```
Smart-Waste-Management/
├── web/                      # React app (pages, components, charts, maps)
├── services/
│   ├── gateway/              # Node.js API: auth, scheduling, rewards, analytics
│   ├── classifier/           # Python: MobileNetV2 waste classifier + training
│   └── route-optimizer/      # Python: OR-Tools vehicle routing
├── e2e/                      # Playwright end-to-end + accessibility tests
├── docs/                     # Architecture, API, deploy guide, interview notes
├── .github/workflows/ci.yml  # CI on every push
├── docker-compose.yml        # Whole stack locally
└── render.yaml               # Render Blueprint for deployment
```

## 🧪 Tests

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

## 📚 Documentation

| Doc | What's inside |
|---|---|
| 🏗️ [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Services, model, routing, rewards engine, data, security, scaling |
| 🔌 [API.md](docs/API.md) · [openapi.json](docs/openapi.json) | All 98 endpoints and who may call them (generated from code) |
| 🚀 [DEPLOY.md](docs/DEPLOY.md) | Render + Supabase step by step, with every environment variable |
| 🎤 [INTERVIEW_NOTES.md](docs/INTERVIEW_NOTES.md) | 60-second walkthrough, answers with real numbers, known limits |
| 🔍 [ANALYSIS.md](docs/ANALYSIS.md) | What the first version claimed vs what it did, and the rebuild plan |
| 🧠 [Training README](services/classifier/train/README.md) | Dataset, split, training and metrics |

## 🌍 Environmental Impact

- **♻️ Better Sorting** - Clear, Delhi-specific bin guidance at the moment of disposal
- **🚛 Fewer Kilometres** - Optimised routes cut distance, fuel and CO₂ (measured, not claimed)
- **🎮 Behaviour Change** - Points, streaks and challenges reward recycling habits
- **📊 Honest Tracking** - kg recycled and CO₂e avoided shown as estimates, with their assumptions

## 🔒 Security

- **🔐 No Secrets in Git** - `.env` files are ignored; each service has a `.env.example`
- **🛡️ Roles Enforced on the Server** - Every endpoint checks household / collector / admin
- **🔑 Service Token** - The Python services refuse requests without the gateway's secret token
- **✅ Validation Everywhere** - zod on every request; rate-limited sign-in; bcrypt passwords
- **🖼️ Private Photo Storage** - Scans go to a private Supabase bucket

## 🤝 Contributing

1. **Fork the repository**
2. **Create a feature branch** (`git checkout -b feature/amazing-feature`)
3. **Commit your changes** (`git commit -m 'Add amazing feature'`)
4. **Push to the branch** (`git push origin feature/amazing-feature`)
5. **Open a Pull Request** — CI must pass

## 📞 Contact & Support

- Issues: https://github.com/35sonu/Smart-Waste-Management/issues
- Email: work.sonukumar03@gmail.com

---

<div align="center">

**Made with ❤️ for the environment**

⭐ **Star this repo if you found it helpful!** ⭐

[🚀 Live Demo](https://wastewise-web-hkr9.onrender.com) • [🐛 Report Bug](https://github.com/35sonu/Smart-Waste-Management/issues) • [✨ Request Feature](https://github.com/35sonu/Smart-Waste-Management/issues)

</div>
