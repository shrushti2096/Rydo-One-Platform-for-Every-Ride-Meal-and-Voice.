<div align="center">

# Rydo

### Smart Hostel & Campus Bus Operations Platform

*Real-time campus shuttle tracking, server-cached road ETAs, multi-device Web Push alerts, IST-aligned mess forecasting, anonymous complaint tracking, and AI-assisted feedback summarization — built with strict role-based security.*

<p>
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-7.0-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="Vite 8" src="https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white" />
  <img alt="Tailwind CSS 4" src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" />
  <img alt="Supabase" src="https://img.shields.io/badge/Supabase-Postgres_&_Edge-3FCF8E?style=flat-square&logo=supabase&logoColor=white" />
  <img alt="Leaflet" src="https://img.shields.io/badge/Leaflet-Live_Maps-199900?style=flat-square&logo=leaflet&logoColor=white" />
  <img alt="Web Push" src="https://img.shields.io/badge/Web_Push-VAPID-4F46E5?style=flat-square&logo=pwa&logoColor=white" />
  <img alt="Capacitor" src="https://img.shields.io/badge/Capacitor-Android_Ready-119EFF?style=flat-square&logo=capacitor&logoColor=white" />
</p>

<p>
  <a href="#at-a-glance">Overview</a> ·
  <a href="#explore-by-role">Roles</a> ·
  <a href="#architecture--flows">Architecture</a> ·
  <a href="#engineering-highlights">Security</a> ·
  <a href="#database--edge-functions">Backend</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#testing--verification">Testing</a>
</p>

</div>

---

## At a Glance

| Roles | PostgreSQL Tables | Secure RPCs | Edge Functions | Realtime Streams | Unit Tests |
| :---: | :---: | :---: | :---: | :---: | :---: |
| **6** | **26** | **6** | **7** | **14** | **13 passing** |

### Why This Project Stands Out

- **Real-world cost & rate-limit engineering:** Road ETAs are calculated **once per bus** on a 40s server cache via OpenRouteService (`api.heigit.org`) — students never hit the routing API directly.
- **Graceful failure handling:** Automatic fallback to a clearly labelled rough estimate adjusted by historical same-hour (`Asia/Kolkata`) trip durations; stale GPS pauses (>60s) immediately switch the UI to **Location delayed**.
- **Privacy by design:** Anonymous complaint tracking uses SHA-256 hashed secret codes (`SH-XXXX-XXXX-XXXX`), and staff only see aggregated meal demand totals via `SECURITY DEFINER` RPCs — never individual student responses.
- **Production-grade Web Push:** Multi-device `push_subscriptions` per student, automatic expired-endpoint pruning, VAPID key-rotation re-subscription, once-per-trip delivery, and cleanup on logout.

---

## Explore by Role

Click any role below to inspect what that portal includes:

<details>
<summary><strong>Student Portal</strong> — Live bus tracking, push alerts, mess menu, voting, RSVP & anonymous complaints</summary>

- **Live Bus Map (`/student/bus`)**: Leaflet map with live bus marker, road polyline, direction (`Heading to College` / `Heading to Hostel`), remaining distance/time, expected arrival time (`Asia/Kolkata`), per-stop ETA, **Location delayed** badge after 60s, **I'm coming** boarding check-in, and **Enable notifications** toggle.
- **Weekly Mess Menu & Home**: Real-time published meals aligned to IST (`Asia/Kolkata`).
- **Daily Dish Voting**: Poll countdown + IST-synced voting enforced by PostgreSQL RLS (`get_current_vote_date()`).
- **Meal RSVP**: `Eating` / `Not eating` submissions locked automatically at IST cutoff times (`is_meal_rsvp_open()`).
- **Complaints & Feedback**: Submit anonymous complaints, track progress via secret code (`SH-XXXX-XXXX-XXXX`), and send anonymous feedback.

</details>

<details>
<summary><strong>Driver Portal</strong> — One-tap trips, live GPS sharing & student boarding counts</summary>

- **Trip Console**: Two large buttons (**Heading to College** / **Heading to Hostel**), 5–10s live GPS updates, GPS & network health indicators, single-active-trip-per-bus enforcement, and an **End Trip** prompt within **100 m** of the destination.
- **Student Count**: Real-time count of students waiting at each stop.
- **Background Tracking Ready**: Includes `capacitor.config.json` prepared for Capacitor Android background geolocation when the driver's phone is locked.

</details>

<details>
<summary><strong>Mess Staff Portal</strong> — Demand prediction, menu publishing, voting & feedback AI summaries</summary>

- **Demand Prediction**: Combines RSVP totals (privacy-preserving RPC), historical reply-gap rates, walk-ins, safety buffers, sold-out uplift, per-dish portion sizing, and actual vs. predicted accuracy metrics.
- **Menu & Dishes**: Manage dish catalog, publish weekly menus live, and monitor dish voting results in real time.
- **Complaints & Feedback**: Role-scoped complaint threads and Gemini-powered feedback summaries.

</details>

<details>
<summary><strong>Bus Coordinator & Warden Portals</strong> — Scoped queues, replies & feedback summaries</summary>

- Dedicated dashboards with live counters for bus and hostel complaints.
- Threaded reply views for updating complaint status without revealing student identity.
- Category-scoped anonymous feedback inbox with one-click AI summarization.

</details>

<details>
<summary><strong>Admin Portal</strong> — Users, roles, deactivation & route coordinate confirmation</summary>

- **Live Dashboard**: Auto-refreshing overview via Supabase Realtime across `profiles`, `bus_routes`, `bus_stops`, and `bus_locations`.
- **User Management**: Create users via the admin-only `create-user` Edge Function, update roles, and deactivate/reactivate accounts via `deactivated_users`.
- **Bus Routes & Map Picker**: Set and explicitly **Confirm** both College and Hostel coordinates plus ordered stops directly on the map (no hardcoded coordinates).

</details>

---

## Architecture & Flows

### System Architecture

```mermaid
flowchart LR
  U[React 19 + TypeScript SPA<br/>Vite 8 · Tailwind CSS 4] -->|Auth · Queries · RPCs| SB[(Supabase PostgreSQL<br/>26 Tables · RLS · 6 RPCs)]
  U <-->|Postgres Changes & Broadcast| RT[Supabase Realtime]
  U -->|Service Worker| SW[Web Push<br/>public/sw.js]
  U -->|JWT / Anon Calls| EF[Supabase Edge Functions<br/>7 Deno Functions]

  EF -->|Driving Directions<br/>40s Per-Bus Cache| ORS[OpenRouteService<br/>api.heigit.org]
  EF -->|VAPID Push Delivery| PUSH[Browser Push Services]
  EF -->|Feedback Summarization| GEM[Google Gemini API]
  EF -->|Service Role Writes| SB
```

### Live Trip → Cached ETA → Web Push Flow

```mermaid
sequenceDiagram
  actor D as Assigned Driver
  participant DB as Supabase Postgres
  participant Push as Edge: send-trip-push
  participant Eta as Edge: compute-bus-eta
  participant ORS as OpenRouteService
  actor S as Active Students

  D->>DB: Start trip ("Heading to College" / "Hostel")
  DB-->>S: Realtime in-app alert (trip_notifications)
  D->>Push: Invoke send-trip-push(tripId)
  Push->>DB: Claim once-per-trip lock & fetch active devices
  Push-->>S: Web Push notification (even when tab is closed)
  Push->>DB: Prune expired push subscriptions

  loop Every 5–10s while trip is active
    D->>DB: Update live GPS coordinates
    D->>Eta: Request ETA (40s per-bus cache TTL)
    alt Cache expired
      Eta->>ORS: POST /v2/directions/driving-car [lng, lat]
      ORS-->>Eta: Road polyline, distance & stop durations
      Eta->>DB: Upsert bus_eta_cache (fallback: rough estimate)
    end
    DB-->>S: Broadcast location + cached ETA (IST)
  end

  D->>DB: End trip (suggested within 100 m of destination)
  DB-->>DB: Trigger stores duration_seconds & start_hour_ist
```

### Anonymous Complaint Lifecycle

```mermaid
flowchart LR
  A[Student submits<br/>complaint anonymously] -->|No JWT| B[Edge: submit-complaint]
  B -->|SHA-256 hash| C[(complaints table)]
  B -->|Returns once| D[Secret Tracking Code<br/>SH-XXXX-XXXX-XXXX]
  D -->|No JWT| E[Edge: track-complaint]
  E -->|Read status & replies| C
  F[Coordinator / Warden / Mess] -->|Authenticated RLS| C
```

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons |
| **Maps & Mobile** | Leaflet, Browser Geolocation API, Capacitor config (`edu.pcet.rydo.driver`) |
| **Backend & Data** | Supabase (PostgreSQL, Auth, Row Level Security, Realtime, Deno Edge Functions) |
| **APIs & AI** | OpenRouteService (`api.heigit.org`), Web Push (`web-push` + VAPID), Google Gemini (`@google/genai`) |
| **Testing & Hosting** | Node.js Test Runner (`tsx --test`), `tsc --noEmit`, Vercel (`vercel.json`), Supabase Cloud |

---

## Engineering Highlights

- **Strict Row Level Security (RLS)** across all tables; anonymous access is explicitly revoked on live tracking, RSVP, and staff tables.
- **Active-user & driver-only checks:** `deactivated_users` is enforced in Auth, PostgreSQL helper functions, and Edge Functions; only the assigned active driver can start, update GPS for, or end a trip.
- **Zero client-side secret exposure:** `ORS_API_KEY`, `VAPID_PRIVATE_KEY`, `GEMINI_API_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` stay strictly inside Supabase Edge Function secrets — never in `VITE_*` variables.
- **Automatic key-rotation safety:** Web Push client checks `applicationServerKey` before reusing an existing browser subscription and seamlessly re-subscribes if keys rotate.
- **IST timezone consistency:** Meal cutoffs, voting dates, trip duration buckets, and arrival times all use `Asia/Kolkata`.
- **Clean state recovery:** Trip-stop broadcasts clear cached ETA immediately; deactivated sessions sign out cleanly with push subscription removal.

---

## Database & Edge Functions

<details>
<summary><strong>Supabase Schema & Migrations (001–016)</strong> — 26 tables, 6 RPCs, Realtime publication</summary>

- **Tables (26):** `profiles` *(pre-existing auth profile table)*, `deactivated_users`, `bus_routes`, `bus_stops`, `bus_locations`, `bus_trips`, `bus_eta_cache`, `boarding_requests`, `trip_notifications`, `push_subscriptions`, `complaints`, `complaint_replies`, `feedback`, `feedback_summaries`, `dishes`, `mess_menu`, `voting_polls`, `dish_votes`, `dish_portions`, `meal_responses`, `meal_predictions`, `meal_dish_predictions`, `meal_actuals`, `meal_dish_actuals`, `mess_demand_settings`, `mess_demand_slot_overrides`.
- **RPC Functions (6):** `get_bus_stop_counts`, `get_current_vote_date`, `get_dish_vote_totals`, `get_historical_trip_avg_seconds`, `get_meal_demand_totals`, `is_meal_rsvp_open`.
- **Realtime Subscribed Tables (14):** `bus_eta_cache`, `bus_locations`, `bus_routes`, `bus_stops`, `bus_trips`, `complaint_replies`, `complaints`, `dishes`, `feedback`, `feedback_summaries`, `mess_menu`, `profiles`, `trip_notifications`, `voting_polls` *(additional tables published in migrations: `boarding_requests`, `deactivated_users`, `dish_votes`, `mess_demand_settings`, `mess_demand_slot_overrides`, `dish_portions`, `meal_predictions`, `meal_actuals`, `meal_dish_actuals`)*.

</details>

<details>
<summary><strong>All 7 Edge Functions & Deploy Commands</strong></summary>

| Function | JWT Verification | Responsibility |
| --- | :---: | --- |
| `compute-bus-eta` | **ON** | OpenRouteService ETA & road polyline with 40s per-bus cache, confirmed-endpoint guard & rough estimate fallback |
| `send-trip-push` | **ON** | Once-per-trip Web Push to all active students' devices + expired cleanup + public VAPID key `GET` |
| `create-user` | **ON** | Admin-only user creation & profile provisioning |
| `summarize-feedback` | **ON** | Structured Gemini feedback summaries for staff |
| `submit-complaint` | **OFF** | Anonymous complaint creation returning secret tracking code |
| `track-complaint` | **OFF** | Anonymous complaint status & reply lookup |
| `submit-feedback` | **OFF** | Anonymous feedback submission |

```bash
# Anonymous endpoints
supabase functions deploy submit-complaint --no-verify-jwt
supabase functions deploy submit-feedback --no-verify-jwt
supabase functions deploy track-complaint --no-verify-jwt

# Authenticated endpoints (JWT verification ON)
supabase functions deploy compute-bus-eta
supabase functions deploy send-trip-push
supabase functions deploy create-user
supabase functions deploy summarize-feedback
```

**Required Server Secrets** (`Supabase → Edge Functions → Secrets`):
`ORS_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:...`), `GEMINI_API_KEY`, `GEMINI_MODEL`.

</details>

<details>
<summary><strong>Project Folder Structure</strong></summary>

```text
├── public/
│   ├── icon.png                     # App icon
│   └── sw.js                        # Service Worker for Web Push alerts
├── src/
│   ├── components/                  # Navbar, Layout, ProtectedRoute, BusMap, FeedbackSummaryPanel, etc.
│   ├── context/AuthContext.tsx      # Session, profile, deactivation check & push cleanup on logout
│   ├── hooks/                       # useAuth, useBusLocation, useRideCount
│   ├── lib/                         # busEta, busRealtime, complaints, demand, mess, nativeLocation, push, supabase
│   │   └── __tests__/               # Unit tests (busEta.test.ts, demand.test.ts)
│   ├── pages/
│   │   ├── admin/                   # Dashboard, Users, BusRoutes
│   │   ├── common/                  # Login, ForgotPassword, ResetPassword, Profile, ComplaintBoard, NotFound
│   │   ├── coordinator/             # Dashboard, Complaints, ComplaintDetails, Feedback
│   │   ├── driver/                  # Trip, StudentCount
│   │   ├── mess/                    # Home, Demand, Dishes, PublishMenu, Results, Complaints, Feedback
│   │   ├── student/                 # Home, LiveBus, MessMenu, Voting, Feedback, RaiseComplaint, TrackComplaint
│   │   └── warden/                  # Dashboard, Complaints, ComplaintDetails, Feedback
│   ├── services/                    # Typed wrappers (bus, complaints, feedback, mess, users)
│   ├── types/                       # Shared TypeScript interfaces
│   ├── App.tsx                      # Root app shell
│   └── routes.tsx                   # Role-based routing & guards
├── supabase/
│   ├── functions/                   # 7 Deno Edge Functions
│   └── migrations/                  # 16 sequential SQL migrations (001–016)
├── capacitor.config.json            # Capacitor Android config for Rydo Driver
├── vercel.json                      # SPA routing rules
└── .env.example                     # Safe frontend env template
```

</details>

---

## Quick Start

<details open>
<summary><strong>Run Locally (3 Steps)</strong></summary>

```bash
# 1. Clone and install
git clone <your-repo-url>
cd <repo-folder>
npm install

# 2. Configure public environment variables in .env
VITE_SUPABASE_URL="https://<your-project-ref>.supabase.co"
VITE_SUPABASE_ANON_KEY="<your-supabase-anon-key>"
VITE_VAPID_PUBLIC_KEY="<your-vapid-public-key>" # Optional if served via send-trip-push

# 3. Start the dev server (http://localhost:3000)
npm run dev
```

> Never put `VAPID_PRIVATE_KEY`, `ORS_API_KEY`, `GEMINI_API_KEY`, or `SUPABASE_SERVICE_ROLE_KEY` in `.env` or any `VITE_*` variable.

</details>

<details>
<summary><strong>Build Capacitor Android Driver App (Optional)</strong></summary>

```bash
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor-community/background-geolocation
npm run build
npx cap add android
npx cap sync android
npx cap open android
```

Then configure Android foreground/background location permissions in Android Studio before building the APK.

</details>

---

## Testing & Verification

```bash
npm run lint && npm run build && npx tsx --test src/lib/__tests__/*.test.ts
```

| Test Suite | Coverage | Status |
| --- | --- | :---: |
| `src/lib/__tests__/busEta.test.ts` | Endpoint rules, Haversine distance, 100 m arrival prompt, 60s delayed check, rough ETA fallback, `Asia/Kolkata` formatting | Passing |
| `src/lib/__tests__/demand.test.ts` | Extra diners, reply-gap rate, walk-ins, expected diner & dish quantity formulas, sold-out uplift, confidence & error metrics | Passing |
| `tsc --noEmit` & `vite build` | Strict type checking & production bundle verification | Passing |

---

## Roadmap

- [x] Real-time bus tracking with server-cached OpenRouteService ETA & fallback
- [x] Multi-device Web Push notifications with automatic expired-token cleanup
- [x] IST-aligned mess voting, meal RSVP & demand forecasting engine
- [x] Anonymous complaint tracking & Gemini-assisted feedback summarization
- [x] Full database audit (`001`–`016`) & 7/7 deployed Edge Functions verified
- [ ] Build & sign the Capacitor Android driver APK for locked-screen GPS sharing
- [ ] Add Playwright end-to-end tests across all 6 role portals
- [ ] Add PWA manifest & offline shell caching for faster mobile installs

---

<div align="center">

### Author

**Shrushti Angadi**

[Email](mailto:shrushtiangadi06@gmail.com) · *Add your GitHub · LinkedIn · Live Demo links here*

<sub>Specify your preferred license (e.g., MIT) in a <code>LICENSE</code> file before publishing.</sub>

</div>
