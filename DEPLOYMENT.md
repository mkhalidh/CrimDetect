# Deploying CrimDetect

The app is split across three free services:

| Layer    | Host              | Why |
|----------|-------------------|-----|
| Frontend | Vercel            | Static Vite/React build |
| Backend  | Render            | Long-running Node process — needed for `worker_threads` face matching and disk-based image uploads, which Vercel serverless can't support |
| Database | TiDB Serverless (or Aiven) | Free MySQL-compatible cloud DB |

CI (lint/build/test) runs on every push and PR via `.github/workflows/ci.yml`.
CD to Vercel runs via `.github/workflows/deploy.yml` on every push to `main`.
Render redeploys itself automatically on push to `main` once connected — no GitHub Action needed for that side.

Do the steps below in order — each one feeds an env var into the next.

## 1. Database (TiDB Serverless)

1. Sign up at https://tidbcloud.com and create a free **Serverless** cluster.
2. In the cluster's "Connect" panel, get the host, port, user, and password (TiDB generates a password for you — save it).
3. Using the TiDB SQL editor (or any MySQL client with those credentials), run the schema files in order:
   - `server/extras/schema.sql`
   - `server/extras/complaints_schema.sql`
   - `server/extras/Notification.sql`
4. Keep the host/user/password/database name handy for step 2.

(Aiven's free MySQL tier works the same way if you'd rather use that.)

## 2. Backend (Render)

1. Sign up at https://render.com and connect your GitHub account.
2. Render's "New + Blueprint" flow (which reads `render.yaml` automatically)
   isn't always offered as an option depending on your account state — if you
   don't see it, click **New Web Service** instead and configure by hand:
   Root Directory `server`, Build Command `npm install`, Start Command
   `npm start`, Instance Type Free, Health Check Path `/api/health`.
3. Add these environment variables (see `server/.env.example` for the full
   list): `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` from step 1;
   `DB_SSL=true`; `JWT_SECRET` (any long random string); `CORS_ORIGIN` (leave
   as a placeholder for now, update after step 3); `MAX_FILE_SIZE=5242880`.
4. Render will likely ask for a card before enabling the free Web Service tier
   — this is a standard identity-verification hold (a temporary ~$1
   authorization, not a real charge) and stays free as long as Instance Type
   is Free.
5. Deploy. Once live: `curl https://<your-service>.onrender.com/api/health`
   should return `{"success":true,...}`.

Note: Render's free tier spins the instance down after 15 minutes idle (first
request after that takes ~30-50s to wake up) and its disk is ephemeral —
uploaded images won't survive a redeploy/restart. Fine for a resume demo;
worth knowing if you show it live.

## 3. Frontend (Vercel)

1. Sign up at https://vercel.com and connect GitHub.
2. **Add New** → **Project**, import `CrimDetect`, set **Root Directory** to `client`. Vercel auto-detects Vite.
   - Alternatively, deploy via the CLI without touching the dashboard at all
     (what was actually done for this project) — see "Redeploying the
     frontend" below.
3. Before the first deploy, add an environment variable in the project settings:
   - `VITE_API_URL` = your Render URL from step 2 (no trailing slash)
   - **If adding it via the CLI**, use `vercel env add VITE_API_URL production --no-sensitive` —
     see the gotcha under "Known issues" below.
4. Deploy. Note the resulting URL.
5. Go back to Render → your service → Environment, set `CORS_ORIGIN` to that Vercel URL, and save (triggers a redeploy).

## 4. Wire up GitHub Actions for the CD workflow

The `deploy.yml` workflow builds and deploys `client/` on every push to `main` using the Vercel CLI, so pushes go out even without touching the Vercel dashboard.

1. Generate a token at https://vercel.com/account/tokens.
2. In the `client` directory locally, run `npx vercel link` and follow the prompts to link to the project you created in step 3. This creates `client/.vercel/project.json` containing `orgId` and `projectId` — open it to read those values (don't commit this file; it's already covered by `.gitignore`-style conventions but double check).
3. In the GitHub repo, go to **Settings → Secrets and variables → Actions** and add:
   - `VERCEL_TOKEN` — the token from step 1
   - `VERCEL_ORG_ID` — `orgId` from `.vercel/project.json`
   - `VERCEL_PROJECT_ID` — `projectId` from `.vercel/project.json`
4. Push to `main` — the `CI` and `Deploy Frontend to Vercel` workflows should both run and go green.

## Local development

Unchanged — `VITE_API_URL` is unset locally, so the client falls back to `http://localhost:5000` / the Vite dev proxy, exactly as before. `DB_SSL` defaults to unset (no TLS) for a local MySQL install.

---

## Redeploying (once everything above is already set up)

### Backend changed

Just `git push origin main` — Render is connected to this repo and redeploys automatically. Confirm with `curl https://<your-service>.onrender.com/api/health`.

### Frontend changed

If the `VERCEL_TOKEN`/`VERCEL_ORG_ID`/`VERCEL_PROJECT_ID` GitHub secrets are set, `git push origin main` is enough — `deploy.yml` handles it. Otherwise, deploy directly from `client/`:

```bash
npx vercel pull --yes --environment=production --token=<VERCEL_TOKEN>
npx vercel build --prod --token=<VERCEL_TOKEN>
npx vercel deploy --prebuilt --prod --token=<VERCEL_TOKEN>
```

This deploys to the already-linked project and aliases to the existing stable production URL — it doesn't mint a new URL each time.

### Changing env vars later

- **Backend**: Render dashboard → service → Environment tab.
- **Frontend**: only `VITE_API_URL` matters. Set via the Vercel dashboard, or:
  ```bash
  npx vercel env add VITE_API_URL production --no-sensitive --value "https://<render-url>" --yes --token=<VERCEL_TOKEN>
  ```
  Must include `--no-sensitive` — see below.

### Resetting/reseeding the database

Run the three files in `server/extras/` (`schema.sql`, `complaints_schema.sql`, `Notification.sql`) in order, against your DB host. If using TiDB Cloud's web SQL Editor, see the gotcha below before pasting multi-statement scripts.

## Known issues hit during first deploy (avoid repeating these)

- **Vercel CLI env vars default to "sensitive."** `vercel env add` without
  `--no-sensitive` encrypts the value so it's *not* available to a local
  `vercel build` — only to Vercel's own remote build infrastructure. This
  silently baked a relative (wrong) API base URL into the first deploy.
  Symptom: API calls 405 on POST, because they land on the Vercel domain
  itself and get caught by the SPA rewrite in `client/vercel.json`, not on
  the actual backend. Always use `--no-sensitive` for `VITE_API_URL`.
- **`mysql2`'s `pool.execute()` rejects `?` placeholders inside
  `LIMIT`/`OFFSET`** under MySQL/TiDB's binary prepared-statement protocol.
  Symptom: 500s with `"Incorrect arguments to LIMIT"` on every paginated
  endpoint (dashboard, notifications, criminals list, etc.). Fixed by using
  `pool.query()` (text protocol) in `server/src/config/db.js` instead — don't
  revert this.
- **The seeded admin password hash in `server/extras/schema.sql`** must
  actually be `bcrypt.hashSync('admin123', 10)`. An earlier commit had a
  placeholder-looking hash that silently made login fail with no useful
  server error (just "Invalid email or password").
- **TiDB Cloud's web SQL Editor only runs the statement your cursor is on**,
  not the whole pasted script — a `USE database;` line inside a multi-statement
  paste doesn't reliably carry over to later statements either. Create the
  database first as its own statement, confirm it in the sidebar, select it as
  the active schema in the editor UI, *then* select-all (Ctrl+A) before
  running the rest of a multi-statement block.
