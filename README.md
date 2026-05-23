# Claw Trading Dashboard 📊

Live Binance portfolio dashboard with auto-update and auto-deploy.

- Fetches live balances & prices via Binance API
- Shows portfolio value, holdings, bot status, trade stats
- Auto-deploys static HTML to hosting
- Runs as cron job for continuous updates

## Files

| File | Purpose |
|------|---------|
| `auto-dash.cjs` | Updates dashboard HTML with live data + deploys |
| `auto-dash.sh` | Shell wrapper that loads env vars |
| `claw-hub.html` | The dashboard HTML template |

## Setup

1. Add your Binance API keys (RSA-signed) to `binance_keys.json` and `binance_key.pem`
2. Add your Netlify token to `.netlify_token` as `NETLIFY_AUTH_TOKEN=xxx`
3. Run: `bash auto-dash.sh`
