# Rydo — Smart Hostel & Campus Bus Operations Platform

**Rydo** is a full-stack campus operations web application built for students, hostel staff, bus drivers, coordinators, wardens, and administrators. It brings together real-time shuttle tracking with road-aware ETAs, multi-device Web Push notifications, mess menu & voting management, meal demand forecasting, anonymous complaint tracking, and AI-assisted feedback summarization inside a single role-based platform.

---

## Key Features

### Live Campus Bus Tracking & ETA
- **Single-route, two-direction tracking** between College and Hostel with Admin map-picker setup and explicit coordinate confirmation (no hardcoded coordinates).
- **Driver console** (`Heading to College` / `Heading to Hostel`) with 5–10s live GPS updates, network/GPS status indicators, single-active-trip-per-bus enforcement, and an **End Trip** prompt within **100 m** of the destination.
- **Server-cached road ETAs** powered by **OpenRouteService** via a Supabase Edge Function (`compute-bus-eta`), calculated **once per bus** on a 40s cache TTL so students never call the routing API directly.
- **Resilient fallbacks:** if OpenRouteService is unavailable or rate-limited, the backend falls back to a clearly labelled rough estimate adjusted with historical same-hour (`Asia/Kolkata`) trip durations; if GPS updates pause for **60 seconds**, the UI flags **Location delayed** and stops showing the ETA as live.
- **Student live map** built with **Leaflet** displaying the bus marker, road polyline, direction, remaining distance/time, expected arrival time (`Asia/Kolkata`), per-stop ETA, and the **I'm coming** boarding counter.
- **Dual notifications:** instant in-app alerts via **Supabase Realtime** across student pages, plus **Web Push** alerts (Service Worker + VAPID + `push_subscriptions` supporting multiple devices per student, automatic expired-subscription cleanup, once-per-trip delivery, and removal on logout).
- **Mobile-ready driver tracking:** includes `capacitor.config.ts` prepared for Capacitor Android background geolocation.

### Mess Management, Voting & Demand Prediction
- **Weekly mess menu** published live via Supabase Realtime.
- **Daily dish voting** aligned to `Asia/Kolkata` (IST) dates via `get_current_vote_date()` and PostgreSQL RLS enforcement.
- **Student meal RSVP** (`Eating` / `Not eating`) with database-enforced IST cutoff times via `is_meal_rsvp_open()`.
- **Staff demand forecasting dashboard** combining RSVP totals (aggregated safely via `get_meal_demand_totals()` so staff never see individual student responses), historical reply-gap rates, walk-ins, safety buffers, sold-out uplift, per-dish portion calculations, and actual vs. predicted tracking.

### Complaints & Feedback
- **Anonymous complaint submission** with cryptographically generated tracking codes (`SH-XXXX-XXXX-XXXX`) and **public status tracking** without exposing reporter identity.
- **Role-scoped complaint boards & reply threads** for Mess Staff, Bus Coordinator, Warden, and Admin.
- **Anonymous feedback submission** and staff **feedback summarization** powered by Gemini through the `summarize-feedback` Edge Function.

### Role-Based Portals (RBAC)
| Role | Capabilities |
| --- | --- |
| **Student** | Home dashboard, live bus map & push alerts, boarding confirmation, weekly mess menu, daily dish voting, meal RSVP, anonymous complaints & tracking, anonymous feedback |
| **Driver** | Start/end trips (`Heading to College` / `Heading to Hostel`), live GPS sharing, GPS/network status, student boarding count per stop |
| **Mess Staff** | Home overview, dishes catalog, menu publishing, voting results, meal demand prediction & post-meal actuals, mess complaints & replies, feedback & AI summaries |
| **Bus Coordinator** | Dashboard, bus complaint queue & replies, bus feedback & AI summaries |
| **Warden** | Dashboard, hostel complaint queue & replies, hostel feedback & AI summaries |
| **Admin** | Dashboard with live stats, user creation/role editing/deactivation, bus route & stop management with College/Hostel map picker & confirmation |

---

## Architecture

```mermaid
flowchart LR
  U[Browser / Mobile Web<br/>React 19 + Vite + TypeScript] -->|Auth, Queries, RPCs| SB[(Supabase PostgreSQL<br/>26 Tables + RLS + 6 RPCs)]
  U <-->|Live Updates| RT[Supabase Realtime<br/>Live Postgres Subscriptions]
  U -->|Service Worker| SW[Web Push<br/>public/sw.js]
  U -->|JWT / Anon Calls| EF[Supabase Edge Functions<br/>7 Deno Functions]

  EF -->|Driving Directions<br/>40s Per-Bus Cache| ORS[OpenRouteService API<br/>api.heigit.org]
  EF -->|VAPID Web Push| PUSH[Browser Push Services]
  EF -->|Feedback Summaries| GEM[Google Gemini API]
  EF -->|Service Role Writes| SB
```

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons
- **Maps & Geolocation:** Leaflet (`@types/leaflet`), Browser Geolocation API, Capacitor Background Geolocation config
- **Backend & Database:** Supabase (PostgreSQL, Row Level Security, Realtime, Auth, Deno Edge Functions)
- **External Integrations:** OpenRouteService (`api.heigit.org`), Web Push (`web-push` with VAPID), Gemini API (`@google/genai`)
- **Testing & Tooling:** Node.js test runner via `tsx --test`, TypeScript (`tsc --noEmit`), Vite production bundler
- **Deployment:** Vercel (SPA routing via `vercel.json`) + Supabase Cloud

---

## Security & Engineering Highlights

- **Strict Row Level Security (RLS)** on all database tables, revoking anonymous access on sensitive tracking, RSVP, and staff tables.
- **Role & active-account enforcement:** `deactivated_users` checks run in both client auth flow and PostgreSQL helper functions / Edge Functions so deactivated accounts cannot view live locations, cast votes, or trigger notifications.
- **Driver-only trip control:** only the assigned, active driver can start, update GPS for, or end a trip on their bus.
- **Privacy-preserving RPCs:** staff access aggregated meal demand and bus stop counts via `SECURITY DEFINER` RPCs without exposing individual student IDs, names, or RSVP choices.
- **Secret isolation:** `ORS_API_KEY`, `VAPID_PRIVATE_KEY`, `GEMINI_API_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` live exclusively in Supabase Edge Function secrets — never in client bundles or `VITE_*` variables.
- **Server-side verification:** anonymous complaint/feedback submission and tracking run through dedicated Edge Functions with server-side validation and hashed tracking-code lookup.
- **Timezone correctness:** meal RSVP cutoffs, vote dates, trip start-hour buckets, and ETA display are consistently aligned to `Asia/Kolkata` (IST).

---

## Project Structure

```text
├── public/
│   ├── icon.png                     # App icon
│   └── sw.js                        # Service Worker for Web Push alerts
├── src/
│   ├── components/                  # Navbar, Layout, ProtectedRoute, BusMap, FeedbackSummaryPanel, etc.
│   ├── context/
│   │   └── AuthContext.tsx          # Session, profile, deactivation check & push cleanup on logout
│   ├── hooks/                       # useAuth, useBusLocation, useRideCount
│   ├── lib/
│   │   ├── busEta.ts                # Haversine, 100 m arrival check, 60s delay rule, rough ETA fallback
│   │   ├── busRealtime.ts           # Broadcast event types & coordinate validators
│   │   ├── complaints.ts            # Error helpers & complaint utilities
│   │   ├── demand.ts                # Mess demand forecasting formulas & confidence scoring
│   │   ├── location.ts              # Geolocation helpers
│   │   ├── mess.ts                  # IST date & weekday helpers
│   │   ├── nativeLocation.ts        # Capacitor background location abstraction
│   │   ├── push.ts                  # Web Push subscription lifecycle & key-rotation handling
│   │   ├── supabase.ts              # Typed Supabase client initialization
│   │   └── __tests__/               # Unit tests (busEta.test.ts, demand.test.ts)
│   ├── pages/
│   │   ├── admin/                   # Dashboard, Users, BusRoutes
│   │   ├── common/                  # Login, ForgotPassword, ResetPassword, Profile, ComplaintBoard, NotFound
│   │   ├── coordinator/             # Dashboard, Complaints, ComplaintDetails, Feedback
│   │   ├── driver/                  # Trip, StudentCount
│   │   ├── mess/                    # Home, Demand, Dishes, PublishMenu, Results, Complaints, Feedback
│   │   ├── student/                 # Home, LiveBus, MessMenu, Voting, Feedback, RaiseComplaint, TrackComplaint
│   │   └── warden/                  # Dashboard, Complaints, ComplaintDetails, Feedback
│   ├── services/                    # Typed service helpers (bus, complaints, feedback, mess, users)
│   ├── types/                       # Shared TypeScript interfaces
│   ├── App.tsx                      # Root app shell
│   └── routes.tsx                   # Role-based routing & redirects
├── supabase/
│   ├── functions/                   # 7 Deno Edge Functions
│   └── migrations/                  # 16 sequential SQL migrations (001–016)
├── capacitor.config.ts              # Capacitor Android configuration for Rydo Driver
├── vercel.json                      # SPA rewrite rules for deployment
└── .env.example                     # Safe environment variable template
```

---

## Database & Migrations

Migrations in `supabase/migrations/` (`001`–`016`) provision the schema, RLS policies, triggers, RPCs, and Realtime publication entries:

- **Tables (26):** `profiles` *(pre-existing Supabase auth profile table)*, `deactivated_users`, `bus_routes`, `bus_stops`, `bus_locations`, `bus_trips`, `bus_eta_cache`, `boarding_requests`, `trip_notifications`, `push_subscriptions`, `complaints`, `complaint_replies`, `feedback`, `feedback_summaries`, `dishes`, `mess_menu`, `voting_polls`, `dish_votes`, `dish_portions`, `meal_responses`, `meal_predictions`, `meal_dish_predictions`, `meal_actuals`, `meal_dish_actuals`, `mess_demand_settings`, `mess_demand_slot_overrides`.
- **RPC Functions (6):** `get_bus_stop_counts`, `get_current_vote_date`, `get_dish_vote_totals`, `get_historical_trip_avg_seconds`, `get_meal_demand_totals`, `is_meal_rsvp_open`.
- **Realtime Subscribed Tables (14):** `bus_eta_cache`, `bus_locations`, `bus_routes`, `bus_stops`, `bus_trips`, `complaint_replies`, `complaints`, `dishes`, `feedback`, `feedback_summaries`, `mess_menu`, `profiles`, `trip_notifications`, `voting_polls` *(additional tables published in migrations include `boarding_requests`, `deactivated_users`, `dish_votes`, `mess_demand_settings`, `mess_demand_slot_overrides`, `dish_portions`, `meal_predictions`, `meal_actuals`, and `meal_dish_actuals`).*

---

## Supabase Edge Functions

| Function | JWT Verification | Purpose |
| --- | --- | --- |
| `compute-bus-eta` | **ON** | Calls OpenRouteService (`api.heigit.org`), caches ETA & polyline per bus (40s TTL), falls back to labelled rough estimate with historical trip speeds |
| `send-trip-push` | **ON** | Sends once-per-trip Web Push alerts to all active students' subscribed devices, prunes expired endpoints; also serves the public VAPID key over authenticated `GET` |
| `create-user` | **ON** | Admin-only user creation and profile provisioning |
| `summarize-feedback` | **ON** | Generates structured staff summaries of recent feedback using Gemini |
| `submit-complaint` | **OFF** | Anonymous complaint intake returning a secret tracking code |
| `track-complaint` | **OFF** | Anonymous complaint lookup by secret tracking code |
| `submit-feedback` | **OFF** | Anonymous feedback submission |

### Deploy Commands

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

### Required Server Secrets (Supabase → Edge Functions → Secrets)

- `ORS_API_KEY` — OpenRouteService API key
- `VAPID_PUBLIC_KEY` — Web Push public key
- `VAPID_PRIVATE_KEY` — Web Push private key
- `VAPID_SUBJECT` — Developer contact (e.g., `mailto:you@example.com`)
- `GEMINI_API_KEY` — Google Gemini API key (for `summarize-feedback`)
- `GEMINI_MODEL` — Gemini model ID

*(Supabase automatically injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`.)*

---

## Local Setup

### Prerequisites
- Node.js 20+ and npm
- A Supabase project with migrations `001`–`016` applied and Edge Functions deployed

### 1. Clone & Install

```bash
git clone <your-repo-url>
cd <repo-folder>
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your **public** frontend values only:

```env
VITE_SUPABASE_URL="https://<your-project-ref>.supabase.co"
VITE_SUPABASE_ANON_KEY="<your-supabase-anon-key>"
VITE_VAPID_PUBLIC_KEY="<your-vapid-public-key>" # Optional if served by send-trip-push
```

> Never place `VAPID_PRIVATE_KEY`, `ORS_API_KEY`, `GEMINI_API_KEY`, or `SUPABASE_SERVICE_ROLE_KEY` in `.env` or any `VITE_*` variable.

### 3. Run Development Server

```bash
npm run dev
```

App starts on `http://localhost:3000`.

### 4. Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server on port 3000 |
| `npm run build` | Build production bundle into `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run lint` | Run TypeScript type checking (`tsc --noEmit`) |
| `npx tsx --test src/lib/__tests__/*.test.ts` | Run unit tests (ETA math, delay/arrival thresholds, demand forecasting) |
| `npm run clean` | Remove build artifacts |

---

## Verification & Testing

Current automated checks cover core bus ETA and mess demand logic:

- `src/lib/__tests__/busEta.test.ts` — endpoint integrity, Haversine distance, 100 m arrival detection, 60s delayed-location threshold, rough ETA estimation, `Asia/Kolkata` formatting.
- `src/lib/__tests__/demand.test.ts` — extra diner clamping, reply-gap rate, walk-ins, expected diner & dish quantity formulas, sold-out portion adjustment, confidence thresholds, and error metrics.

Run all checks before pushing:

```bash
npm run lint && npm run build && npx tsx --test src/lib/__tests__/*.test.ts
```

---

## Capacitor Android Driver App (Optional)

The web app includes `capacitor.config.ts` configured for `edu.pcet.rydo.driver` (`Rydo Driver`). To generate the Android project locally so GPS tracking continues when the driver's phone is locked:

```bash
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor-community/background-geolocation
npm run build
npx cap add android
npx cap sync android
npx cap open android
```

Configure Android foreground/background location permissions in Android Studio before building the signed APK.

---

## Roadmap

- [ ] Build and sign the Capacitor Android driver APK for locked-screen background GPS sharing
- [ ] Add automated Playwright end-to-end tests across all role portals
- [ ] Expand historical time-of-day ETA calibration analytics in the Admin dashboard
- [ ] Add PWA manifest & offline shell caching for faster mobile installs

---

## License

Specify your chosen license (e.g., MIT) in a `LICENSE` file before publishing.

## Author

Built by **Shrushti Angadi** — [Email](mailto:shrushtiangadi06@gmail.com) *(add your GitHub / LinkedIn / Live Demo links here)*
