# FarmConnect

A full-stack farm management application featuring a Node.js/Express REST API backed by Neon PostgreSQL, a Flutter mobile/web client, and a Vite/React web workspace.

## Live Deployments

- **Backend API:** https://farmconnectbackend.vercel.app
- **Web App:** https://farmconnect-web.vercel.app

## Project Structure

```text
farmconnect/
├── app/                   # Flutter mobile & web application
├── backend/               # Node.js / Express API + PostgreSQL migrations
│   ├── database/
│   │   ├── schema.sql
│   │   ├── 002_photos_and_shapes.sql
│   │   ├── migrate.js
│   │   └── seedDemo.js
│   ├── server.js
│   └── storage.js
├── web/                   # Vite + React web frontend (starter template)
├── docs/                  # Project documentation
└── postman/               # API collection for testing
```

## Tech Stack

- **Backend:** Node.js, Express, `pg` (PostgreSQL driver)
- **Database:** Neon PostgreSQL
- **Mobile / Web Client:** Flutter
- **Web Workspace:** React + Vite
- **Hosting:** Vercel

## Demo Credentials

- **Email:** `admin@farmconnect.com`
- **Password:** `FarmAdmin@123`

---

## Backend Setup & Database Migrations

```powershell
cd backend
npm install
```

Set your environment variables (in `.env` locally, or in **Vercel Dashboard → Settings → Environment Variables** for production):

```env
DATABASE_URL=postgresql://<user>:<password>@<host>/<db>?sslmode=require
NODE_ENV=production
ALLOW_DEMO_SEED=true
```

### Run Migrations & Seed

> **Note:** `schema.sql` must be applied **before** `002_photos_and_shapes.sql` (alphabetical sorting runs `002_photos_and_shapes.sql` first and fails because `farmers` does not exist yet).

```powershell
# Run in order: schema.sql first, then subsequent .sql migrations
@'
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

(async () => {
  const dir = path.join(process.cwd(), 'database');
  const p = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  const files = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort((a, b) => {
    if (a === 'schema.sql') return -1;
    if (b === 'schema.sql') return 1;
    return a.localeCompare(b);
  });

  for (const f of files) {
    await p.query(fs.readFileSync(path.join(dir, f), 'utf8'));
    console.log('applied', f);
  }
  await p.end();
})().catch(e => { console.error(e); process.exit(1); });
'@ | node -

# Seed the demo admin account and sample data
npm run seed
```

### Deploy Backend to Vercel

```powershell
cd backend
npx vercel --prod
```

---

## Flutter App (Android & Web)

### Build Release APK (Android)

```powershell
cd app
flutter build apk --release --dart-define=API_BASE_URL=[https://farmconnectbackend.vercel.app](https://farmconnectbackend.vercel.app)
```

The APK will be generated at:
`app/build/app/outputs/flutter-apk/app-release.apk`

### Build & Deploy Flutter Web to Vercel

```powershell
cd app
flutter build web --release --dart-define=API_BASE_URL=[https://farmconnectbackend.vercel.app](https://farmconnectbackend.vercel.app)

cd build/web
npx vercel --prod --yes
```

> Select the `farmconnect-web` project when prompted. To prevent future Git pushes from overwriting the Flutter web build with the default Vite template in `web/`, disconnect the Git integration in **Vercel Dashboard → `farmconnect-web` → Settings → Git**.

### SPA Routing (`vercel.json`)

If refreshing sub-routes on the web app returns a 404, add `vercel.json` inside `app/build/web/`:

```json
{
  "rewrites": [
    { "source": "/(.*)", "destination": "/index.html" }
  ]
}
```

---

## Troubleshooting

- **`relation "users" does not exist` on login:** The production Neon database has not been migrated yet, or `002_photos_and_shapes.sql` ran before `schema.sql`. Re-run the ordered migration script above against your production `DATABASE_URL`.
- **Vite starter page appears on `farmconnect-web.vercel.app`:** The `farmconnect-web` Vercel project is serving the default template in `web/`. Redeploy from `app/build/web` with `npx vercel --prod --yes` and hard-refresh (`Ctrl + Shift + R`).
