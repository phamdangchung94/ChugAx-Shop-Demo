# Deploy to Railway

## 1) Required variables

Set these in Railway service variables:

- `NODE_ENV=production`
- `PORT=3001`
- `ADMIN_USERNAME=<your-admin-user>`
- `ADMIN_PASSWORD=<strong-password>`
- `SESSION_SECRET=<long-random-secret>`
- `DATA_DIR=/data`

## 2) Persistent volume

Attach a volume to the service and mount to `/data`.

Without this step, SQLite data will be lost on redeploy/restart.

## 3) Local pre-check

Run before deploy:

```bash
npm ci
npm run check
npm audit --omit=dev
```

## 4) Deploy commands

```bash
railway login --browserless
railway link
railway up
```

## 5) Verify

```bash
railway logs
curl https://<your-service-domain>/health
```
