# AI Smart Inventory Expiry and Waste Predictor (`shelf-sense-ai`)

## 🚀 Live Demo

**Try ShelfSense AI:** http://3.106.194.224

ShelfSense AI is deployed on AWS EC2. Open the live application directly in your browser — no installation required.

### Tech Stack
- React + TypeScript
- Node.js + Express
- SQLite
- Google Gemini API
- AWS EC2 + Nginx
  
A full-stack grocery inventory management and waste-prediction web application built with React, TypeScript, Node.js, Express, SQLite, and the Google Gemini API.

## Architecture

- **Frontend (`/src`)**: React + TypeScript + Tailwind CSS dashboard (`Dashboard`, `Inventory & Expiry`, `CSV Import`, `Sales Management`, `AI Waste Advisor`, `Reports`).
- **Backend (`/server`)**:
  - `db.ts`: SQLite database layer (`better-sqlite3`, WAL mode, parameterized queries, transaction-safe stock updates, automatic one-time demo inventory seeding).
  - `riskEngine.ts`: Deterministic business logic computing days remaining, expected sales before expiry, predicted unsold units, estimated waste value (cost & retail), and waste-risk score (`0–100`).
  - `validation.ts`: Input validation, RFC-4180 CSV parser, row-level validation preview, and sample CSV generator.
  - `geminiService.ts`: Server-side `@google/genai` integration (`gemini-4-hydrogen`) grounded strictly in live SQLite inventory and sales records.
  - `routes.ts`: Express REST endpoints under `/api/*`.
- **Server Entry (`/server.ts`)**: Unified Node.js Express server serving `/api` routes and Vite (dev) or `dist/` (production).

## Deterministic Waste-Risk Calculation

For each product:
- `daysRemaining = expiry_date - today` (calendar days)
- `expectedSalesBeforeExpiry = min(quantity, avg_daily_sales * max(0, daysRemaining))`
- `predictedUnsoldUnits = daysRemaining < 0 ? quantity : max(0, quantity - expectedSalesBeforeExpiry)`
- `estimatedWasteValue = predictedUnsoldUnits * purchase_price`
- `wasteRiskScore (0–100)` combines the predicted unsold ratio and expiry urgency window (`Critical >= 75` or expired, `High 50–74`, `Medium 25–49`, `Low < 25`).

## Local Development Setup

1. **Install dependencies** (requires Node.js `>= 22.18.0`):
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set your server-side `GEMINI_API_KEY`.

3. **Run in development mode** (Express API + Vite frontend on port `3000`):
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

## Deploying on AWS EC2 (Ubuntu 24.04 / 22.04 LTS)

See [DEPLOYMENT_EC2.md](./DEPLOYMENT_EC2.md) for the full step-by-step production guide (`systemd`, Nginx + Let's Encrypt HTTPS, persistent EBS `DB_PATH`, `SESSION_SECRET` generation, online SQLite backups, and smoke tests).

Quick summary:
1. Install **Node.js 22 LTS (`>= 22.18.0`)**, `build-essential`, `python3`, `sqlite3`, and `nginx`.
2. Run `npm install --include=dev && npm run build`.
3. Configure `/opt/shelfsense/.env` with `NODE_ENV=production`, `HOST=127.0.0.1`, `PORT=3000`, `DB_PATH=/var/lib/shelfsense/inventory.db`, a 64-char `SESSION_SECRET`, `APP_URL`, `COOKIE_SECURE=true`, and `GEMINI_API_KEY`.
4. Run via `systemd` (`ExecStart=/usr/bin/node /opt/shelfsense/server.ts`) behind Nginx HTTPS (`proxy_pass http://127.0.0.1:3000`).

