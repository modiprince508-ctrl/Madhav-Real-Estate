# Railway Staging Deployment & Rollback Guide

## 1. Service Configuration
- **Provider:** Railway (Hobby plan)
- **Region:** `asia-southeast1` (Singapore — closest to Neon `aws-ap-southeast-1`)
- **Root Directory:** `server`
- **Build Command:** `npm run build` (`prisma generate && tsc`)
- **Start Command:** `npm start` (`node dist/server.js`, binds `0.0.0.0:$PORT`)
- **Healthcheck Path:** `GET /api/v1/health` (returns `200` when Neon is reachable, `503` on DB failure)

## 2. Required Railway Staging Environment Variables
*(Set in Railway Service → Variables; never commit values to Git.)*

| Variable | Format / Value |
| :--- | :--- |
| `NODE_ENV` | `production` (for Railway runtime) |
| `PORT` | Injected automatically by Railway (or `3001` fallback) |
| `DATABASE_URL` | Neon `staging` (`br-spring-hill-bsy8gf18`) **pooled** (`-pooler`) URL with `?sslmode=require` |
| `DIRECT_URL` | Neon `staging` (`br-spring-hill-bsy8gf18`) **direct** URL with `?sslmode=require` |
| `JWT_ACCESS_SECRET` | 64-char random hex (independent of proxy secret) |
| `PROXY_SHARED_SECRET` | 64-char random hex (must match Cloudflare Pages Function `PROXY_SHARED_SECRET`) |
| `ALLOWED_ORIGINS` | Staging/preview Pages origin(s), e.g. `https://<preview>.madhav-real-estate.pages.dev` |
| `R2_ENABLED` | `false` (paused; image uploads return `503` gracefully) |

## 3. Deployment Procedure (Staging Only)
1. Confirm `0001_init` is already applied on Neon `staging` (`br-spring-hill-bsy8gf18`).
2. Create a dedicated Railway **staging** service pointing to branch `feat/phase-e-frontend-api` with Root Directory `server`.
3. Configure the variables above and deploy.
4. Verify `GET https://<railway-staging>.up.railway.app/api/v1/health` returns `200 { ok: true, db: "connected" }`.
5. Verify `POST https://<railway-staging>.up.railway.app/api/v1/auth/login` without `X-Proxy-Secret` returns `403`.

## 4. Rollback Procedure
- **Railway:** In Railway Dashboard → **Deployments**, click **Rollback** on the previous healthy deployment (or pause/remove the staging service without affecting live production).
- **Database:** Staging-only (`br-spring-hill-bsy8gf18`); production Neon, production Supabase, and live Cloudflare Pages remain untouched.
