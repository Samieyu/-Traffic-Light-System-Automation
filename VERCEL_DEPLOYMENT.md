# Vercel deployment

The dashboard is a static HTML/CSS/JavaScript app. There is no frontend framework or root `package.json`. `vercel.json` runs a small Node build script that stages only `index.html`, `app.js`, `style.css`, and a generated `config.js` into `dist/`; firmware and other repository files are not published as static assets.

## Vercel project settings

- **Git repository:** `Samieyu/-Traffic-Light-System-Automation`
- **Production branch:** `Yoka`
- **Framework preset:** Other
- **Root directory:** repository root (`.`)
- **Build command:** `node scripts/build_frontend.js`
- **Output directory:** `dist`
- **Install command:** not required
- **Environment variables:** none required. Optionally set `API_URL` to the Render HTTPS origin (`https://traffic-light-system-automation-1.onrender.com`). Do not put backend or database credentials in Vercel.

The build rejects non-HTTPS API URLs and values containing credentials, a path, query, or fragment.

## Render CORS

After Vercel provides the production domain, configure the Render service's `FRONTEND_URL` to that exact origin, with no trailing slash, for example `https://<your-production-domain>`. The backend also accepts a comma-separated `CORS_ORIGIN` list; use only the exact production origin and needed local origins. Do not configure a wildcard. The current backend defaults already include `http://localhost:3000` and `http://127.0.0.1:3000`.

The backend CORS code change must be deployed to Render, and Render's environment settings must be updated, before the Vercel browser app can make cross-origin API calls. Do not add a preview domain unless you explicitly want that preview origin to access the API.

## Local ESP32 test

The physical ESP32 continues to post heartbeats, retrieve pending commands, and acknowledge commands directly with Render over HTTPS. Local `/status` checks use `http://192.168.43.192/status` only from a local HTTP dashboard on the same Wi-Fi. Browsers block that private HTTP request from the HTTPS Vercel site; this is intentional and is not bypassed.
