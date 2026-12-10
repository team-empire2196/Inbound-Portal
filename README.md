# Genex Infosys Ltd — Office Performance Portal (CTG & DHK)

Mobile-first performance portal (PWA) for Genex Infosys Ltd (CTG & DHK).  
Stack: plain HTML/CSS/JS + Python data pipeline + Google Apps Script (optional shared storage).

## What's included (one repo)
- `index.html`, `styles.css`, `app.js`, `fx.js`, `login-anim.js/css`, `forms.js`, `updater.js` — portal app
- `data/` — sharded JSON data (`summary.json`, `tl/<id>.json`, `agent/<eid>.json`)
- `scripts/build_data.py` — **verified** Excel -> shard builder (real update path)
- `scripts/bootstrap_from_pdf.py` — one-time PDF bootstrap helper (used only for the included demo data)
- `scripts/make_users.py` — creates/updates `users.json` with SHA-256 password hashes
- `backend/Code.gs` — Google Apps Script backend for callbacks/observations/requirements/adjustments
- `config/` — config and TL alias map
- `docs/BANGLA_SETUP_GUIDE.md` — simple Bangla step-by-step guide
- `manifest.webmanifest`, `sw.js`, `icons/` — PWA

## Demo login (replace before real use)
- Admin: `admin` / `Admin@123`
- Agent: `genex.id` (from data) / `Agent@123`

Change these with:
```bash
python scripts/make_users.py --init --admin-user admin --admin-password "NEW_ADMIN_PASS" --agent-common-password "NEW_AGENT_PASS"
# then copy the generated config/users.json to ./users.json (repo root) for the deployed site
```

## Real data update (verified path)
```bash
pip install openpyxl msoffcrypto-tool pillow
python scripts/build_data.py --inspect --input "YOUR.xlsx" --password "EXCEL_PASSWORD"
python scripts/build_data.py --input "YOUR.xlsx" --password "EXCEL_PASSWORD" --photos photos_source --out data
```
Then upload/commit the updated `data/` (and `photos/` if any) to GitHub.

## Current data status
The included `data/` was bootstrapped from the uploaded PDF summary (`KPI Report _Nov'26_GP Inbound.pdf`) for Nov 2026 (GP Inbound).  
It contains real TL/agent identity and TL KPI scores from that PDF. Agent-to-TL mapping and raw detail rows (attendance/DKB/quality/escalation/salary/AHT/CFS/lag/overbreak) require the source Excel build.

## Security note (important)
GitHub Pages is public. Client-side login is only a screen gate (not real security). Do not publish sensitive real employee/salary/customer data on a public repo. For real use, use a private repo + Cloudflare Pages + Cloudflare Access (or SSO) and/or an authenticated API that serves only permitted shards.
