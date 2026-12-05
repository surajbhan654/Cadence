# Deploy Cadence on an Oracle Cloud VM (free, with HTTPS)

You get a link like `https://140-238-1-2.sslip.io` - no domain to buy. HTTPS
matters: browsers only allow the microphone (voice agent) on https pages.

Everything runs in **Docker** (postgres, backend, frontend, and Caddy for HTTPS).
The VM needs only Docker; the images are built on the VM itself.

## 1. Create the VM (Oracle Cloud console)
- Compute -> Instances -> Create instance
- Image: **Ubuntu 22.04**. Shape: **Ampere A1** (e.g. 2 OCPU / 12 GB) - Always Free.
  If you get "out of capacity", try another availability domain, or use
  VM.Standard.E2.1.Micro (slow to build - add swap, see step 3).
- Download the SSH private key, create, and note the **public IP**.

## 2. Open ports 80 and 443
**a) Oracle side:** Instance -> Subnet -> Security List -> *Add Ingress Rules*:
source `0.0.0.0/0`, TCP, destination port `80`; and again for `443`.

**b) On the VM** (Oracle's Ubuntu image blocks them by default):
```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

## 3. Install Docker
```bash
ssh -i <your-key> ubuntu@<public-ip>
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker
```
Only on the 1 GB Micro shape - add swap so the frontend build doesn't run out of memory:
```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 4. Get the code onto the VM
**Option A - upload the bundle (no GitHub needed).** On your Windows PC, in PowerShell:
```powershell
scp -i C:\path\to\your-key.key $HOME\Desktop\OrbitVoice-deploy.tar.gz ubuntu@<public-ip>:~
```
(If ssh complains the key is "too open": right-click the key -> Properties ->
Security -> Advanced -> Disable inheritance, and keep only your own user.)

Then on the VM:
```bash
mkdir -p ~/orbit && tar xzf ~/OrbitVoice-deploy.tar.gz -C ~/orbit && cd ~/orbit
```

**Option B - from GitHub:** `git clone <your-github-repo-url> orbit && cd orbit`

## 5. Create the settings
```bash
bash deploy/make-env.sh        # asks for the Gemini key (hidden), prints your https link
```

## 6. Start it
```bash
docker compose -f docker-compose.oracle.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.oracle.yml logs -f backend   # wait for "SQL migrations applied", then Ctrl+C
```
Open the printed `https://...sslip.io` link (the first visit can take ~30 s
while the certificate is issued). Log in with `admin1@gmail.com` / `admin1@123`.

## Update after a code change
Upload a new bundle and extract it over `~/orbit` again (or `git pull`), then:
```bash
cd ~/orbit
docker compose -f docker-compose.oracle.yml --env-file .env.prod up -d --build
```
`.env.prod` and the database are kept.

## If something is wrong
- Page doesn't open: check both port steps (2a and 2b).
- `docker compose -f docker-compose.oracle.yml ps` - all 4 containers should be "Up".
- `docker compose -f docker-compose.oracle.yml logs caddy` - certificate problems.
- `docker compose -f docker-compose.oracle.yml logs backend` - app / database / voice (`voice:` lines).
- Build killed / very slow on the Micro shape: add the swap from step 3.
