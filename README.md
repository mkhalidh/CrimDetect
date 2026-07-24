# CrimDetect — Criminal Face Detection & Monitoring System

Full-stack system for face-recognition-based criminal identification, complaint
tracking, and area-based crime analytics. Built as a portfolio/demo project.

**Live demo:** https://client-seven-delta-36.vercel.app
Login: `admin@system.com` / `admin123` (seeded admin account)

## Tech stack

| Layer | Stack |
|---|---|
| Frontend | React 18 + Vite, Tailwind CSS, Radix UI, face-api.js (in-browser face detection), Leaflet (crime maps), Recharts |
| Backend | Node.js + Express, `worker_threads` for parallel face-matching, multer for image uploads, JWT auth |
| Database | MySQL-compatible (TiDB Serverless in production) |

## Where it's deployed (and why)

| Piece | Host | Why here |
|---|---|---|
| `client/` | **Vercel** | Static Vite build, trivial to host, free Hobby tier |
| `server/` | **Render** (free Web Service) | Needs a persistent Node process — `worker_threads` and multer's disk-based uploads don't work on Vercel's serverless functions (ephemeral filesystem, no long-lived processes) |
| Database | **TiDB Serverless** | Free forever, MySQL wire-compatible, so `mysql2`/existing SQL needed zero rewriting |

Repo layout: `client/` (frontend), `server/` (backend), `server/extras/*.sql`
(schema), `.github/workflows/` (CI/CD), `render.yaml` (Render blueprint),
`DEPLOYMENT.md` (first-time setup walkthrough with account creation steps).

## Local development

```bash
# Backend
cd server
npm install
cp .env.example .env   # fill in local MySQL creds
npm run dev             # http://localhost:5000

# Frontend (separate terminal)
cd client
npm install
npm run dev              # http://localhost:5173, proxies /api to :5000
```

Requires a local MySQL 8+ database named `criminal_detection_db` — run the
three files in `server/extras/` (`schema.sql`, `complaints_schema.sql`,
`Notification.sql`) against it first. Face-api.js model weights are already
committed under `client/public/models/`.

## CI/CD

- **`.github/workflows/ci.yml`** — runs on every push/PR to `main`: lints +
  builds `client/`, runs `server/`'s Jest suite (all mocked, no live DB
  needed).
- **`.github/workflows/deploy.yml`** — on push to `main`, builds and deploys
  `client/` to Vercel via the CLI. Requires repo secrets `VERCEL_TOKEN`,
  `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` (Settings → Secrets and variables →
  Actions). **Check whether these are actually set** — if not, this workflow
  will fail and deploys need to go out manually via the CLI steps below.
- **Backend** redeploys automatically on push to `main` via Render's native
  GitHub integration — no Action needed for that side.

---

## Redeploying — instructions for whoever (human or AI) picks this up next

### If you just changed backend code (`server/`)

Nothing special — `git push origin main`. Render is connected to this repo
and redeploys `server/` automatically. Confirm it worked:

```bash
curl https://crimdetect.onrender.com/api/health
# expect: {"success":true,"message":"Server is running",...}
```

Render's free tier spins the instance down after ~15 min idle; the first
request after that takes 30-60s to wake up. That's expected, not broken.

### If you just changed frontend code (`client/`)

1. If the `VERCEL_TOKEN`/`VERCEL_ORG_ID`/`VERCEL_PROJECT_ID` GitHub secrets are
   set: just `git push origin main` — `deploy.yml` handles the rest.
2. If not (or you need to deploy right now without waiting on Actions), run
   this from `client/`:
   ```bash
   npx vercel pull --yes --environment=production --token=<VERCEL_TOKEN>
   npx vercel build --prod --token=<VERCEL_TOKEN>
   npx vercel deploy --prebuilt --prod --token=<VERCEL_TOKEN>
   ```
   This deploys to the existing linked project (`khalids-projects-fe7159e3/client`,
   project ID `prj_DHWSLfSqOuMMG7Nr6Dzu3ngh8Vkd`) and aliases it to the stable
   production URL above — it does not create a new URL each time.

### If you need to change backend environment variables

Render dashboard → the web service → **Environment** tab. Current required
vars: `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSL=true`,
`JWT_SECRET`, `CORS_ORIGIN` (must exactly match the live Vercel URL above, or
the browser will get CORS errors), `MAX_FILE_SIZE`. Full reference in
`server/.env.example`.

### If you need to change frontend environment variables

Only one: `VITE_API_URL` (points at the Render backend). Set it via:

```bash
npx vercel env add VITE_API_URL production --no-sensitive --value "https://crimdetect.onrender.com" --yes --token=<VERCEL_TOKEN>
```

**Must use `--no-sensitive`.** Vercel's default for CLI-added env vars is
"sensitive" type, which is encrypted and **not exposed to local `vercel
build`** — only to Vercel's own remote build infra. Adding it sensitive was
the exact bug that caused a silent `/api` (relative, wrong) baseURL to get
baked into the bundle the first time this was deployed. If you ever see API
calls going to the Vercel domain instead of Render (usually shows up as a 405
on POST requests, since the SPA rewrite in `vercel.json` catches the
misrouted request), this is the first thing to check — re-add the var with
`--no-sensitive` and rebuild.

### If you need to reset/reseed the database

Connect using the credentials in Render's env vars (TiDB Serverless, SSL
required). Fastest way if you have Node + `mysql2` locally (e.g. from
`server/`):

```js
const mysql = require('mysql2/promise');
const conn = await mysql.createConnection({
  host: '<DB_HOST>', port: 4000, user: '<DB_USER>', password: '<DB_PASSWORD>',
  database: '<DB_NAME>', ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true }
});
```

Run the three files in `server/extras/` in order: `schema.sql`,
`complaints_schema.sql`, `Notification.sql`.

**If instead using TiDB Cloud's web SQL Editor**: it only executes the single
statement your cursor is on, not the whole pasted script, and a `USE`
statement inside the pasted SQL doesn't reliably persist across statements —
run `CREATE DATABASE IF NOT EXISTS ...` alone first, confirm it via the
sidebar's database list, select it as the active schema in the editor's UI,
*then* select-all (Ctrl+A) before running the rest so every statement in the
block actually executes, not just the last one.

### Known non-obvious bugs already fixed (don't reintroduce these)

- **`server/src/config/db.js`** uses `pool.query()`, not `pool.execute()`.
  MySQL/TiDB reject `?` placeholders inside `LIMIT`/`OFFSET` clauses under the
  binary prepared-statement protocol (`execute()`), which most paginated list
  endpoints rely on — this surfaced as 500s with `"Incorrect arguments to
  LIMIT"` on `/api/admin/dashboard`, `/api/notifications`, etc. `query()` uses
  the text protocol instead, which handles this fine.
- **`server/extras/schema.sql`**'s seeded admin password hash must actually be
  `bcrypt.hashSync('admin123', 10)` — a placeholder/fake-looking hash was
  committed originally and silently made login impossible with no server
  error (just "Invalid email or password").
- `client/vercel.json` has a catch-all SPA rewrite (`/(.*) → /index.html`) for
  React Router. If API calls ever end up hitting the Vercel domain instead of
  Render (see the `VITE_API_URL` note above), they get caught by this rewrite
  and fail with a 405 on any non-GET method — that symptom means "wrong API
  base URL," not "rewrite is broken."
