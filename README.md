# UpVital

UpVital is an iOS gym tracker for planning, logging, and reviewing workouts. It can also connect
to Apple Health for health trends, daily scores, and an opt-in AI coach.

Website: [upvital.app](https://upvital.app). iOS app, App Store release in preparation.

## Features

- Workout templates and a Today plan, with live or manual logging, rest timers, and offline saves
- Training history, exercise progress, personal records, and manual weigh-ins
- Start as a guest and back up workouts with email/password or Sign in with Apple
- Optional Apple Health sync, daily scores and trends, biological age, caffeine, and air quality
- Opt-in daily AI insights and Coach, iOS widgets, and an Apple Watch app with complications
- Data export and account deletion

## Tech stack

Mobile: Expo SDK 57, React Native 0.86, TypeScript, expo-router, Skia, `@kingstinct/react-native-healthkit`.
Backend: Node, Express, TypeScript, node-postgres.
Data and auth: Supabase (Postgres and Auth, row-level security).
AI: Anthropic Claude (Haiku), opt-in only.
Infrastructure: Railway (API), Cloudflare (DNS and Pages), Resend (email).

## Repository layout

| Path | Purpose |
| --- | --- |
| `mobile/app/` | Expo Router routes, including Today, Train, Health, Coach, Profile, and account flows |
| `mobile/components/` | Feature components and shared UI |
| `mobile/lib/` | Typed API clients, feature logic, shared hooks, and tests next to the code |
| `mobile/ios/` and `mobile/modules/` | Native app, Watch, widgets, and the Expo widget bridge |
| `backend/src/routes/` | Express API routes |
| `backend/src/lib/` | Backend logic, including the `training/` and `account/` modules |
| `backend/db/` | PostgreSQL schema and Supabase SQL hooks |
| `backend/scripts/` and `backend/email-templates/` | Operator scripts and Supabase Auth email templates |
| `web/` | Static Cloudflare Pages site and its deployed assets |
| `.github/workflows/ci.yml` | Backend and mobile checks |

## Getting started

```bash
# Prerequisites: Node.js 22, a Supabase project, and (to build the app) macOS with Xcode 27.

# Backend API
cd backend
npm install
cp .env.example .env     # fill in DATABASE_URL, SUPABASE_URL, SUPABASE_SECRET_KEY and any optional keys
npm run dev              # health check at http://localhost:3000/health

# iOS app (the backend must be reachable from the phone)
cd ../mobile
npm install
cp .env.example .env     # fill in the EXPO_PUBLIC_* values
npx expo run:ios --device
```

Do not run `expo prebuild --clean`: the native project carries hand-written files it would drop.

## Scripts

Run from the repository root:

| Command | Description |
| --- | --- |
| `npm test` | Backend and mobile unit tests plus the dependency-audit gate |
| `npm run lint` | ESLint across backend and mobile |
| `npm run format` | Format the TypeScript sources with Prettier |
| `npm run format:check` | Verify formatting without writing |

## License and author

All rights reserved. This source is published for portfolio and reference purposes and is not licensed
for reuse or redistribution.

Shkelqim Surkishi - [GitHub](https://github.com/shkelqimi138) - [Portfolio](https://www.shkelqim.me) - [LinkedIn](https://www.linkedin.com/in/shkelqimsurkishi)
