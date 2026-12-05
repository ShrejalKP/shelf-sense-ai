# ShelfSense AI — AWS EC2 (Ubuntu) Deployment Guide

This guide walks through deploying **ShelfSense AI** on a single **AWS EC2 Ubuntu** instance using Nginx (HTTPS reverse proxy), `systemd` (process supervisor), and a persistent EBS-backed SQLite directory.

---

## 1. Prerequisites & Recommended Software

- **AWS EC2 Instance**: Ubuntu Server **24.04 LTS** (or 22.04 LTS), minimum `t3.small` / `t3.micro` (2+ GB RAM recommended during `npm ci` and `vite build`).
- **EBS Storage**: Attach or provision a persistent EBS root/data volume with automated AWS EBS snapshots enabled.
- **Security Group (Firewall)**:
  - Allow inbound **SSH (`22`)** restricted to your IP.
  - Allow inbound **HTTP (`80`)** from `0.0.0.0/0` (for Let's Encrypt verification and HTTP->HTTPS redirect).
  - Allow inbound **HTTPS (`443`)** from `0.0.0.0/0`.
  - Do **NOT** open port `3000` publicly.
- **Node.js Version**: **Node.js 22 LTS (`>= 22.18.0`, e.g., `22.23+`)**.
  - `npm start` executes `NODE_ENV=production node server.ts`, which uses Node 22's built-in TypeScript type stripping (`>= 22.18.0`). Node 18/20 will not run `.ts` entrypoints directly without `tsx`.
- **Native Build Tools**: `build-essential` (provides `gcc`, `g++`, and `make`) and `python3` (required by `node-gyp` on Ubuntu to compile `better-sqlite3`'s Linux-compatible native addon if a prebuilt Linux binary is unavailable).

---

## 2. Server Preparation & Node.js 22 Installation

Connect to your EC2 instance via SSH and run:

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git unzip sqlite3 build-essential python3 nginx certbot python3-certbot-nginx ufw

# Install Node.js 22 LTS from NodeSource
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# Verify versions (must be v22.18.0 or higher)
node -v
npm -v
```

Enable basic firewall rules (`ufw`):

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
sudo ufw status
```

---

## 3. Create Dedicated Service User & Persistent Directories

Separating application code (`/opt/shelfsense`) from your database (`/var/lib/shelfsense`) ensures code updates or redeployments **never** touch or overwrite `inventory.db`:

```bash
# Create non-login system user for ShelfSense
sudo useradd --system --home /opt/shelfsense --shell /usr/sbin/nologin shelfsense

# Application directory (code, dist/, node_modules)
sudo mkdir -p /opt/shelfsense

# Persistent EBS-backed database directory (SQLite DB + WAL + automatic migration backups)
sudo mkdir -p /var/lib/shelfsense/backups

sudo chown -R shelfsense:shelfsense /opt/shelfsense /var/lib/shelfsense
sudo chmod 750 /var/lib/shelfsense
```

> **Optional Dedicated EBS Volume**: If you attach a second EBS volume (e.g., mounted at `/mnt/shelfsense-data`), mount it in `/etc/fstab` with `nofail` and point `DB_PATH=/mnt/shelfsense-data/inventory.db` (owned by `shelfsense:shelfsense`).

---

## 4. Upload Code (ZIP / SCP), Install Dependencies & Build

Because this project folder is transferred without a `.git` repository, package the project locally as a ZIP archive and copy it to the EC2 instance with `scp`.

- **Exclude from the deployment ZIP**: `node_modules/`, `dist/`, `.env` (and any `.env.*` other than `.env.example`), `data/`, `backups/`, `*.db*`, and any `.pem`/`.key` credentials.
- **Include in the deployment ZIP**: `package.json`, `package-lock.json`, `server.ts`, `server/`, `shared/`, `src/`, `index.html`, `tsconfig.json`, `vite.config.ts`, and `.env.example`.

> **Why `node_modules/` and `dist/` must be excluded**: `npm ci --include=dev` must run directly on the Ubuntu EC2 server—never reuse a Windows `node_modules/` folder. `better-sqlite3` is a native C++ Node.js addon, so it must install or compile its Linux-compatible native module on Ubuntu (using `build-essential` and `python3`), and `npm run build` must generate a fresh `dist/` bundle on the server.

```bash
# On your local machine (example using PowerShell or bash + scp):
scp -i /path/to/your-ec2-key.pem shelfsense_aifinal.zip ubuntu@<EC2_PUBLIC_IP>:/tmp/shelfsense.zip
```

Then extract the archive into `/opt/shelfsense` on the EC2 server, run a reproducible install from `package-lock.json`, and build the frontend:

```bash
# Extract into /opt/shelfsense and remove the temporary archive
sudo unzip -o /tmp/shelfsense.zip -d /opt/shelfsense -x "node_modules/*" "dist/*" ".env" ".env.*" "data/*" "backups/*" "*.db*"
sudo rm -f /tmp/shelfsense.zip

# Ensure package.json, package-lock.json, and server.ts are directly inside /opt/shelfsense
# (If the ZIP extracted into a nested subfolder such as /opt/shelfsense/shelfsense_aifinal, move its contents up to /opt/shelfsense/)
sudo chown -R shelfsense:shelfsense /opt/shelfsense
cd /opt/shelfsense

# Install locked dependencies from package-lock.json on Ubuntu
# (Installs/compiles the Linux-compatible better-sqlite3 native module for Node.js >= 22.18.0)
sudo -u shelfsense npm ci --include=dev

# Build the React/Vite production frontend into /opt/shelfsense/dist
sudo -u shelfsense npm run build
```

*(If deploying an existing store database from backup or local export, copy it to `/var/lib/shelfsense/inventory.db` **before** starting the service and fix ownership: `sudo chown shelfsense:shelfsense /var/lib/shelfsense/inventory.db && sudo chmod 640 /var/lib/shelfsense/inventory.db`.)*

---

## 5. Production Environment Variables (`.env`)

Create `/opt/shelfsense/.env` (readable only by `shelfsense`):

```bash
sudo -u shelfsense cp /opt/shelfsense/.env.example /opt/shelfsense/.env
sudo chmod 600 /opt/shelfsense/.env
```

Generate a persistent 64-character hex `SESSION_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Edit `/opt/shelfsense/.env` (`sudo -u shelfsense nano /opt/shelfsense/.env`) with values tailored to your domain:

```dotenv
NODE_ENV="production"
HOST="127.0.0.1"
PORT=3000

DB_PATH="/var/lib/shelfsense/inventory.db"

# Paste the 64-char random hex string generated above (keep persistent across restarts)
SESSION_SECRET="<PASTE_GENERATED_64_CHAR_HEX_SECRET>"

# Server-side Google Gemini API key
GEMINI_API_KEY="<YOUR_GEMINI_API_KEY>"

# Your HTTPS domain (must match browser origin)
APP_URL="https://shelfsense.yourdomain.com"
CORS_ORIGINS=""

# Set to "true" once HTTPS/TLS is active via Nginx + Certbot
COOKIE_SECURE="true"
ALLOW_PREVIEW_IFRAME="false"

# Leave blank to create the initial store-owner account securely in the browser setup UI
ADMIN_USERNAME=""
ADMIN_PASSWORD=""
```

> **Startup Safety**: When `NODE_ENV=production`, the server intentionally refuses to start if `SESSION_SECRET` is missing, shorter than 32 characters, or left as a placeholder. Never expose `.env` publicly.

---

## 6. Configure `systemd` Service

Create `/etc/systemd/system/shelfsense.service`:

```ini
[Unit]
Description=ShelfSense AI Inventory & Waste Predictor
After=network.target

[Service]
Type=simple
User=shelfsense
Group=shelfsense
WorkingDirectory=/opt/shelfsense
EnvironmentFile=/opt/shelfsense/.env
ExecStart=/usr/bin/node /opt/shelfsense/server.ts
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=15

# Basic process hardening
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/shelfsense

[Install]
WantedBy=multi-user.target
```

Enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable shelfsense
sudo systemctl start shelfsense
sudo systemctl status shelfsense
```

Check logs (never logs passwords, cookies, or API keys):

```bash
sudo journalctl -u shelfsense -n 50 --no-pager
```

---

## 7. Configure Nginx Reverse Proxy & HTTPS (Let's Encrypt)

Create `/etc/nginx/sites-available/shelfsense`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name shelfsense.yourdomain.com;

    # Allow CSV uploads and JSON API payloads matching Express 1 MB limit cleanly
    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;

        proxy_read_timeout 90s;
        proxy_send_timeout 90s;
    }
}
```

Enable the site and reload Nginx:

```bash
sudo ln -sf /etc/nginx/sites-available/shelfsense /etc/nginx/sites-enabled/shelfsense
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

Provision free TLS certificates and automatic HTTP->HTTPS redirects with Certbot (ensure your DNS `A` record points `shelfsense.yourdomain.com` to the EC2 public IP first):

```bash
sudo certbot --nginx -d shelfsense.yourdomain.com
sudo certbot renew --dry-run
```

> **Trust Proxy Alignment**: `server.ts` sets `app.set('trust proxy', 1)`, which trusts the single local Nginx hop so `X-Forwarded-For` drives per-client rate limiting accurately and `X-Forwarded-Proto: https` ensures `Secure; SameSite=Lax; HttpOnly` session cookies work over HTTPS.

---

## 8. Database Backup & Restore Procedure

Because SQLite runs in **WAL mode**, never copy `inventory.db` with plain `cp` while the server is writing unless you use SQLite's online `.backup` API (or stop the service briefly).

### Safe Online Backup (Zero Downtime)

```bash
BACKUP_FILE="/var/lib/shelfsense/backups/manual-$(date +%F-%H%M%S).db"
sudo -u shelfsense sqlite3 /var/lib/shelfsense/inventory.db ".backup '$BACKUP_FILE'"
ls -lh "$BACKUP_FILE"
```

*(Automate nightly backups via `cron` + sync encrypted backups to S3 or enable AWS EBS Snapshots.)*

### Safe Restore Procedure

```bash
# 1. Stop ShelfSense cleanly (checkpoints & closes WAL)
sudo systemctl stop shelfsense

# 2. Preserve current DB before overwriting
sudo cp /var/lib/shelfsense/inventory.db /var/lib/shelfsense/backups/pre-restore-$(date +%F-%H%M%S).db

# 3. Remove stale WAL/SHM sidecar files and restore verified backup
sudo rm -f /var/lib/shelfsense/inventory.db-wal /var/lib/shelfsense/inventory.db-shm
sudo cp /var/lib/shelfsense/backups/<BACKUP_FILE>.db /var/lib/shelfsense/inventory.db
sudo chown shelfsense:shelfsense /var/lib/shelfsense/inventory.db
sudo chmod 640 /var/lib/shelfsense/inventory.db

# 4. Restart and inspect logs
sudo systemctl start shelfsense
sudo journalctl -u shelfsense -n 30 --no-pager
```

---

## 9. Safe Update & Restart Procedure

1. Back up `/var/lib/shelfsense/inventory.db` first:
   ```bash
   sudo -u shelfsense sqlite3 /var/lib/shelfsense/inventory.db ".backup '/var/lib/shelfsense/backups/pre-update-$(date +%F-%H%M%S).db'"
   ```
2. Upload the updated ZIP archive (excluding `.env`, `node_modules/`, `dist/`, `data/`, `backups/`, `*.db*`, and credentials), extract it without overwriting `/opt/shelfsense/.env` or touching `/var/lib/shelfsense/inventory.db`, and rebuild:
   ```bash
   # On your local machine:
   scp -i /path/to/your-ec2-key.pem shelfsense_aifinal.zip ubuntu@<EC2_PUBLIC_IP>:/tmp/shelfsense.zip

   # On the EC2 server:
   sudo unzip -o /tmp/shelfsense.zip -d /opt/shelfsense -x ".env" ".env.*" "data/*" "backups/*" "*.db*" "node_modules/*" "dist/*"
   sudo rm -f /tmp/shelfsense.zip
   sudo chown -R shelfsense:shelfsense /opt/shelfsense

   cd /opt/shelfsense
   sudo -u shelfsense npm ci --include=dev
   sudo -u shelfsense npm run build
   ```
   *(If you later initialize a Git remote for `/opt/shelfsense`, you can replace the `scp`/`unzip` steps above with `sudo -u shelfsense git pull --ff-only`.)*
3. Restart via `systemd` (`SIGTERM` triggers clean HTTP + SQLite WAL checkpoint shutdown):
   ```bash
   sudo systemctl restart shelfsense
   sudo systemctl status shelfsense
   ```

---

## 10. Post-Deployment Smoke Tests

Run these checks right after deployment:

```bash
# 1. Local app health probe
curl -fsS http://127.0.0.1:3000/health
# Expected: {"status":"ok","db":"connected","uptimeSeconds":...,"timestamp":"..."}

# 2. Public HTTPS health & security headers check
curl -fsSI https://shelfsense.yourdomain.com/health
# Verify HTTP/2 200, X-Frame-Options: SAMEORIGIN, Content-Security-Policy (with frame-ancestors 'self'), Strict-Transport-Security

# 3. Verify unauthenticated API access is blocked
curl -i https://shelfsense.yourdomain.com/api/products
# Expected: HTTP 401 {"error":"Authentication required. Please sign in."}

# 4. Verify frontend loads cleanly
curl -fsSI https://shelfsense.yourdomain.com/
# Expected: HTTP 200 text/html
```

Then open `https://shelfsense.yourdomain.com` in your browser, confirm the login (or first-run owner setup) screen loads without console/CSP errors, sign in, verify your products/sales/reports render, and click **Run AI Analysis** to verify server-side Gemini connectivity.
