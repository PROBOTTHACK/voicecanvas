# Deploying VoiceCanvas on Oracle Cloud (Always Free)

> Oracle's sign-up asks for a credit card. Free with no card: [`DEPLOY_RENDER.md`](DEPLOY_RENDER.md) (Render + Neon).

One free Arm server runs everything: Caddy (HTTPS), the app (frontend + API), PostgreSQL and
the image storage, with Docker Compose. Budget about an hour the first time.

```
Browser ──HTTPS──▶ Caddy :443 (certificates are automatic)
                    ├─ https://<DOMAIN>          ─▶ app ─▶ db (PostgreSQL), storage, Groq, Google
                    └─ https://storage.<DOMAIN>  ─▶ storage (images, through presigned URLs)
```
Only ports 80 and 443 are open to the internet. The database and storage are reachable only
inside Docker.

**What you need:** an Oracle Cloud account (asks for a card to verify you; Always Free
resources aren't charged), your Groq key, and optionally a domain. Without a domain, the
free `<server-ip>.sslip.io` works (no DNS setup). Microphone access needs HTTPS, which
Caddy provides either way.

---

## 1. Create the account and the server
1. Sign up at https://www.oracle.com/cloud/free/. Choose a **home region** close to you;
   it can't be changed later, and Arm capacity varies by region.
2. Make an SSH key on your Windows PC (PowerShell): `ssh-keygen -t ed25519`
   (press Enter for the defaults). The public key is `C:\Users\<you>\.ssh\id_ed25519.pub`.
3. In the Oracle console: **Compute → Instances → Create instance**.
   - **Image:** Canonical Ubuntu 24.04.
   - **Shape:** Change shape → Ampere → `VM.Standard.A1.Flex`, **2 OCPUs, 12 GB** memory
     (inside the free allowance of 4 OCPUs / 24 GB).
   - **Networking:** keep the default new VCN and "Assign a public IPv4 address".
   - **SSH keys:** "Paste public keys", paste the contents of `id_ed25519.pub`.
   - Create. If it says **"Out of host capacity"**, try another availability domain, or
     retry later (it is common for free Arm servers).
4. Note the **public IP address** on the instance page.

## 2. Open ports 80 and 443
Two firewalls, both closed by default:
1. **Oracle's network (security list):** instance page → the subnet → its security list →
   **Add ingress rules**, twice: source `0.0.0.0/0`, TCP, destination port `80`; then the
   same for `443`.
2. **The server's own firewall:** after step 3 below, on the server:
   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo apt-get install -y iptables-persistent && sudo netfilter-persistent save
   ```

## 3. Install Docker and get the code
From PowerShell on your PC: `ssh ubuntu@<server-ip>`. Then on the server:
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu && exit        # log out so the group applies, then ssh in again
git clone https://github.com/PROBOTTHACK/voicecanvas.git
cd voicecanvas && git checkout feat/voice-agent   # or main once it's merged
```
(A private repository needs a GitHub personal access token as the password, or a deploy key.)

## 4. Settings (`.env.prod`, on the server only)
```bash
cp .env.prod.example .env.prod
sh scripts/new-secrets.sh          # prints POSTGRES_PASSWORD and the storage keys
nano .env.prod                     # fill in (Ctrl+O, Enter, Ctrl+X to save and leave)
```
| Setting | What to put |
|---|---|
| `DOMAIN` | `<server-ip>.sslip.io` (e.g. `140.238.1.2.sslip.io`), or your domain |
| `POSTGRES_PASSWORD` | from `new-secrets.sh` |
| `VOICECANVAS_STORAGE_ACCESS_KEY` / `_SECRET_KEY` | from `new-secrets.sh` |
| `VOICECANVAS_LLM_API_KEY` | your Groq key (the one in your local `backend/.env`) |
| `VOICECANVAS_GOOGLE_CLIENT_ID` / `_SECRET` | optional, see step 6 |

With your own domain, add two DNS **A records** pointing at the server's IP: `<domain>` and
`storage.<domain>`. With sslip.io nothing is needed: `storage.<ip>.sslip.io` resolves too.

## 5. Start it
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build
docker compose --env-file .env.prod -f docker-compose.prod.yml logs -f    # Ctrl+C to stop watching
```
The first build takes several minutes. Then open `https://<DOMAIN>/api/health` (it says
`"database": "ok"`) and `https://<DOMAIN>/`. Caddy gets the certificates on the first visit,
so the very first load may take a few seconds.

## 6. Sign in with Google (optional)
Follow `docs/GOOGLE_SIGNIN.md`, adding the redirect URI
`https://<DOMAIN>/api/auth/google/callback`. Put the client id and secret in `.env.prod`,
then apply: `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d`.

## 7. Keep it healthy (cron)
`crontab -e` on the server, and add:
```
# Daily backup at 03:15 (database + images, last 7 days in /var/backups/voicecanvas)
15 3 * * * cd /home/ubuntu/voicecanvas && sh scripts/backup.sh >> /home/ubuntu/backup.log 2>&1
# Daily cleanup of images no design uses (after 24 hours)
45 3 * * * cd /home/ubuntu/voicecanvas && docker compose --env-file .env.prod -f docker-compose.prod.yml run --rm app python -m app.maintenance.gc_images >> /home/ubuntu/gc.log 2>&1
# Keep-alive: Oracle may reclaim Always Free servers that look idle
*/5 * * * * curl -fsS https://<DOMAIN>/api/health > /dev/null
```
Create the backup folder once: `sudo mkdir -p /var/backups/voicecanvas && sudo chown ubuntu /var/backups/voicecanvas`.
Restore: `sh scripts/restore.sh /var/backups/voicecanvas/db-<stamp>.dump /var/backups/voicecanvas/objects-<stamp>.tar.gz`.

## 8. Updating to a new version
```bash
cd ~/voicecanvas && git pull
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build
```
Migrations run automatically before the app starts.

## Troubleshooting
- **The page doesn't load / no certificate:** ports 80/443 closed. Check both firewalls
  (step 2) and `docker compose ... logs caddy`.
- **502 Bad Gateway:** the app is still starting or migrating. Check `docker compose ... ps` and `logs app`.
- **Images don't upload:** `https://storage.<DOMAIN>/health` must answer. With your own domain,
  the `storage.` DNS record is missing.
- **Voice says it isn't set up:** `VOICECANVAS_LLM_API_KEY` is empty. Fix `.env.prod`, then `up -d`.
- **The microphone is blocked:** the address must be `https://`; allow the mic in the browser.
