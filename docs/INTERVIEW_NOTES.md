# WasteWise: interview notes

Everything here matches the code on branch `rebuild-from-scratch`. Numbers come from the running system and its seed data. Where your PDFs say something the code doesn't support, the last section says so and suggests what to say instead.

## 60-second walkthrough

> WasteWise is a smart waste-management platform for a city. I built it for New Delhi.
>
> It has three roles. **Households** photograph an item, and a MobileNetV2 model tells them which of six categories it is (plastic, paper, glass, metal, organic or other) and which bin it goes in. They book pickups, check in at recycling hubs, and earn points for all of it.
>
> The **admin** plans each day's collection. The pickups, with their waste types, locations and time slots, go to a route-optimisation service. It solves a vehicle-routing problem with truck capacity, time windows and which trucks accept which waste. **Collectors** then follow the route on their phone and record each stop.
>
> It's split into **three Docker services**:
> - a Python classifier: MobileNetV2 with transfer learning, served with TFLite
> - a Python route optimizer, using OR-Tools
> - a Node/TypeScript gateway that owns the PostgreSQL database and orchestrates the other two.
>
> One `docker compose up` runs everything.
>
> Every number on the dashboards is computed from the database. I measure route savings against a fair baseline, a driver who always goes to the nearest stop. Optimised routes came out **about 8% shorter overall** and **9–13% shorter on busy days**.

## How each part of your PDF flow maps to code

| PDF step | Where it is |
|---|---|
| Waste image captured | `web/src/pages/Sort.tsx` (camera or upload) → `POST /api/scans` |
| Image processing | `services/gateway/src/lib/images.ts` (rotate, resize, strip EXIF), then `services/classifier/app/preprocess.py` (224×224, MobileNetV2 preprocessing) |
| MobileNetV2 | `services/classifier/app/model.py` (serving), `services/classifier/train/train.py` (transfer learning) |
| Waste category | 6 categories in `services/classifier/app/categories.py`, mapped to Delhi bins in the gateway's sorting guide |
| Collection planning | `services/gateway/src/routes/routes.ts` `POST /api/routes/plan` builds the request from pickups and the fleet |
| Smarter route | `services/route-optimizer/app/solver.py` (OR-Tools VRP plus a nearest-stop baseline) |
| API / orchestration layer | `services/gateway` (Express): auth, rules, calls to both services with timeouts, retries and a service token |
| 3 Docker microservices | `services/*/Dockerfile`, `docker-compose.yml`, `render.yaml` |

## Real numbers to quote

| What | Number | Source |
|---|---|---|
| Route saving vs nearest-stop baseline, overall | **8.1%** (4,417 km vs 4,808 km) | 140 area-days, 2,232 pickups planned by the real optimizer on seed data |
| Route saving on busy days (23–31 stops per area) | **9–13%** | same |
| Range per area-day | 0–30% | same |
| Classifier inference | **~15 ms** per image (median of 20, CPU) | measured against the running container |
| Classifier memory | ~61 MB | `docker stats` |
| Classifier image | ~450 MB with TFLite (vs ~2 GB with full TensorFlow) | `docker images` |
| Optimizer solve time | ~1 s typical, 5 s limit per area-day | seed run, solver settings |
| Classifier accuracy | **not measured yet.** The model hasn't been trained; see below | `GET /model-info` |
| Tests | 96 gateway, 33 web, 17 classifier, 13 optimizer, 15 end-to-end (plus accessibility checks of 15 pages) | CI |
| API | 98 endpoints, documented in `docs/API.md` and `docs/openapi.json` | generated from code |

**Before an interview, train the model.** Run `services/classifier/train/colab_train.ipynb` on a free Colab T4 GPU (about 20–40 minutes). Then quote the **held-out test accuracy** from `metrics.json`, and know its weakest class from the confusion matrix. Never quote 98.5%: that number came from the original README, not from a model.

## Answers to the PDF's probable questions

**"Walk me through WasteWise end to end."**
Use the 60-second version. If they want depth, follow one photo:
1. The browser uploads it, and the gateway normalises it and strips location data.
2. The classifier returns scores for the six categories.
3. The gateway stores the scan and awards points in one transaction.
4. The UI shows the bin, how to prepare the item, and the nearest hubs that take it.

Then follow one day of collection:
1. The admin clicks "Plan routes".
2. The gateway sends that day's pickups and trucks to the optimizer.
3. The routes come back with ETAs and the saving against the baseline.
4. The collector records each stop, and the household gets points plus a "sorted correctly" check.

**"What is MobileNetV2 and why did you choose it?"**
- A small CNN built from depthwise-separable convolutions and inverted residual blocks: about 3.5 million parameters, designed for phones.
- On a CPU it classifies an image in about 15 ms and the service uses about 60 MB of RAM, so it runs on a free 512 MB cloud instance.
- For six visually distinct classes, a model 7× bigger like ResNet-50 isn't worth the cost.

**"What is transfer learning, and how did you use it?"**
- Start from MobileNetV2 already trained on ImageNet, so it already knows edges, textures and shapes.
- **Stage 1:** freeze it and train only a new six-class head.
- **Stage 2:** unfreeze the top layers and fine-tune them with a 100× smaller learning rate, so the pretrained features adapt without being destroyed.
- Augmentation (flips, rotation, zoom, contrast), early stopping, and class weights because "other" is over-represented.
- I hold out 15% of images as a test set the model never sees. The accuracy I report is from that test set, on the exact TFLite file the service runs.

**"Why three Docker services instead of one app?"**
- Different languages and load: Python for ML and OR-Tools, TypeScript for the web API.
- Different release cycles: a new model is just a new classifier image.
- Failures stay contained: if the classifier is down, scanning shows "unavailable" but booking and rewards still work, and `/health` shows which service is down.
- The two Python services are stateless, so they scale horizontally. Only the gateway touches the database.
- The cost is a network hop of about 20 ms. The gateway handles it with timeouts and retries.

**"How exactly does route optimisation improve efficiency?"** Say it like this, with the real number:
- Each day's pickups are a vehicle-routing problem: trucks have capacity and shifts, each pickup has a 3-hour slot and waste types, and some trucks only take recyclables.
- OR-Tools builds a first solution and improves it with guided local search for up to 5 seconds.
- To measure the gain I compare against a sensible driver: same trucks, same stops, always the nearest next stop.
- That comparison gives **8% shorter routes overall and 9–13% on busy days**, which means less fuel and CO₂. Fuel is estimated at 0.4 L/km and CO₂ at 2.68 kg per litre, and both are settings.
- I deliberately didn't compare against a random order. That would show 40–60% and mean nothing.

**"What challenges did you face with the image classifier?"**
- **Look-alike classes:** paper vs cardboard-coloured plastic, and clear plastic vs glass. Mapping the Kaggle dataset's 12 classes (brown, green and white glass, clothes, shoes, batteries and so on) onto six needed care.
- **Class imbalance:** "other" dominates the data, so I used class weights.
- **Real photos differ from the dataset** in lighting and clutter. So the app shows a confidence, asks the user when it's unsure, and saves their answer as labelled data for retraining.
- **Train/serve consistency:** preprocessing must match exactly. Tests pin it, and evaluation runs on the exported TFLite model, not the Keras one.

**"How would you scale this for a whole city?"**
- **Classifier:** more replicas behind a load balancer. For bursts, put scans on a queue and classify asynchronously with batch inference.
- **Gateway:** stateless JWT auth, so add replicas, move rate-limit counters to Redis, and add a read replica for analytics.
- **Planning:** areas are independent, so plan them in parallel, and swap straight-line distances for a road-network matrix (OSRM).
- **Orchestration:** Kubernetes autoscaling on CPU and queue depth.
- More detail is in `docs/ARCHITECTURE.md`, "Scaling to a whole city".

## Questions they may add, with short answers

- **"How do you stop someone gaming the points?"** Every award goes through one function. It reads limits from the database, caps points per day, and is idempotent: a unique key per user, action and source. Hub check-ins need GPS within 100 m or the hub's QR code (which an admin can replace if a photo of it leaks), once per hub per day. Dumping reports only pay after an admin verifies them.
- **"How do you prevent double-booking a slot?"** The capacity check and the insert run in one transaction with a lock per area, date and slot. A test fires 4 bookings at once for 2 places, and exactly 2 succeed.
- **"How is the data modelled?"** PostgreSQL, 30 tables, Drizzle migrations. Points are an append-only ledger, and the balance is always its sum. Seed rows are flagged `is_seed` and shown as demo.
- **"How do you know it works?"**
  - 159 unit and API tests, plus 15 Playwright tests that click through every role in a real browser.
  - Accessibility checks of 15 pages (WCAG 2.1 AA) in light and dark mode.
  - CI runs all of it on every push.
- **"What would you do next?"** Train and publish the real accuracy, then:
  - road-network distances
  - push notifications instead of polling
  - a queue for scans
  - retraining from user corrections

## Where your PDFs and the code differ (fix the speech, not the code)

| PDF says | Reality | Say instead |
|---|---|---|
| "25% more efficient pickups" | Measured **8.1%** shorter routes overall, **9–13%** on busy days, against a nearest-stop baseline, on simulated data | "About 8–13% shorter routes than a sensible nearest-stop driver in my simulation. The saving depends on how dense the stops are." |
| Model "fine-tuned on a waste dataset" | The training pipeline is built and tested, but **the model hasn't been trained yet**. The live app runs the ImageNet fallback and says so | Train it first (see above), then say "fine-tuned on Kaggle Garbage Classification, X% on a held-out test set". |
| The classification result goes straight into route optimisation | Routes use each pickup's **declared** waste types (truck compatibility). Scans teach residents what those are, and feed analytics and sorting accuracy. A scan doesn't change a route | "Waste type drives which truck can take a pickup; the classifier helps residents get the type right, and collectors confirm it at the stop." |
| "Grouping similar waste types / prioritising high-volume stops" (deep-dive answer) | The solver minimises distance under capacity, time-window and waste-type constraints. It doesn't prioritise volume | Use the VRP description above. |
| TensorFlow | TensorFlow/Keras for **training**. Serving uses the **TFLite** runtime (same model, a smaller image) | "Trained in TensorFlow/Keras, served with TFLite." |
| (README of the original repo) "98.5% accuracy", "40% less emissions", real-time traffic | None of these existed. They were placeholder text | Don't mention them. |

## Things the code does not do (so you're not caught out)

- **No live traffic or real road distances:** distance is straight-line × 1.3.
- **Notifications are in-app and polled every 60 s:** no push, SMS or email (email is behind a flag that's off).
- **The live camera mode is built** but has only been tested in unit tests, not on a real phone.
- **The demo city's data is simulated:** 500 households, 5 areas, 12 hubs, 4 weeks of activity. It's labelled as seed data.
