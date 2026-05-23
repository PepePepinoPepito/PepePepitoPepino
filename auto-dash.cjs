#!/usr/bin/env node
/**
 * auto-dash.cjs — Auto-update dashboard + deploy to Netlify
 * 
 * 1. Fetch live balances from Binance
 * 2. Check grinder status
 * 3. Update claw-hub.html with fresh data
 * 4. Deploy to Netlify
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// === CONFIG ===
const KEYS_PATH = '/root/.openclaw/workspace/binance_keys.json';
const RSA_KEY_PATH = '/root/.openclaw/workspace/binance_key.pem';
const API = 'https://api.binance.com';
const CANVAS_DIR = '/root/.openclaw/canvas';
const HTML_FILE = path.join(CANVAS_DIR, 'claw-hub.html');
const DATA_FILE = path.join(CANVAS_DIR, 'data.json');
const TRADE_LOG = '/root/.openclaw/workspace/trading/trade_log.md';
const NETLIFY_TOKEN = process.env.NETLIFY_AUTH_TOKEN || (() => { try { return fs.readFileSync('/root/.openclaw/workspace/trading/.netlify_token', 'utf8').match(/NETLIFY_AUTH_TOKEN=(.+)/)?.[1]?.trim() || ''; } catch { return ''; } })();

// === BINANCE HELPERS ===
const keys = JSON.parse(fs.readFileSync(KEYS_PATH, 'utf8'));
const privateKey = fs.readFileSync(RSA_KEY_PATH, 'utf8');

function signRequest(params) {
  params.timestamp = Date.now();
  const qs = Object.entries(params)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => k + '=' + v)
    .join('&');
  const signer = crypto.createSign('SHA256');
  signer.update(qs);
  return { qs, sig: signer.sign(privateKey, 'base64') };
}

async function api(method, path, params = {}) {
  const { qs, sig } = signRequest(params);
  const url = API + path + '?' + qs + '&signature=' + encodeURIComponent(sig);
  const res = await fetch(url, {
    method,
    headers: { 'X-MBX-APIKEY': keys.api_key }
  });
  const data = await res.json();
  if (data.code) throw new Error(data.code + ': ' + (data.msg || '').slice(0, 80));
  return data;
}

async function publicGet(path) {
  const res = await fetch(API + path);
  return res.json();
}

// === FETCH LIVE DATA ===
async function fetchLiveData() {
  const account = await api('GET', '/api/v3/account');
  const balances = account.balances.filter(b => parseFloat(b.free) > 0.001);
  
  // Get prices for all holdings
  const priceData = {};
  for (const b of balances) {
    if (b.asset === 'USDT') {
      priceData.USDT = 1;
    } else if (b.asset === 'BNB' || b.asset === 'EUR' || b.asset === 'ETF') {
      continue;
    } else {
      try {
        const pair = b.asset + 'USDT';
        const ticker = await publicGet('/api/v3/ticker/price?symbol=' + pair);
        priceData[b.asset] = parseFloat(ticker.price);
      } catch {}
    }
  }

  // Calculate portfolio
  let totalValue = 0;
  const holdings = [];
  for (const b of balances) {
    const asset = b.asset;
    const qty = parseFloat(b.free) + parseFloat(b.locked);
    if (qty <= 0.0001 || ['BNB','EUR','ETF','RVN'].includes(asset)) continue;
    const price = priceData[asset] || 0;
    const value = asset === 'USDT' ? qty : qty * price;
    if (value > 0.01) {
      holdings.push({ asset, qty: parseFloat(qty.toFixed(4)), value: parseFloat(value.toFixed(2)) });
      if (asset !== 'USDT') totalValue += value;
    }
  }
  const usdtBal = account.balances.find(b => b.asset === 'USDT');
  const usdtValue = parseFloat(usdtBal.free) + parseFloat(usdtBal.locked);
  totalValue += usdtValue;

  return { totalValue: parseFloat(totalValue.toFixed(2)), holdings, usdtValue: parseFloat(usdtValue.toFixed(2)), canTrade: account.canTrade };
}

function checkBotStatus() {
  try {
    const out = execSync('ps aux | grep "grinder.cjs" | grep -v grep', { timeout: 3000, encoding: 'utf8' });
    return out.trim().length > 0;
  } catch {
    return false;
  }
}

function getLatestTradeStats() {
  try {
    const log = fs.readFileSync(TRADE_LOG, 'utf8');
    const lines = log.split('\n').filter(l => l.startsWith('| 2026'));
    const trades = lines.slice(-20);
    const wins = trades.filter(t => t.includes('✅') || t.includes('$0.'));
    const totalPnl = trades.reduce((s, t) => {
      const m = t.match(/\$(-?[\d.]+)/);
      return s + (m ? parseFloat(m[1]) : 0);
    }, 0);
    return { total: trades.length, wins: wins.length, pnl: parseFloat(totalPnl.toFixed(2)) };
  } catch {
    return { total: 0, wins: 0, pnl: 0 };
  }
}

function getSolPrice() {
  try {
    // Check latest log for SOL entry
    const log = fs.readFileSync('/tmp/grinder.log', 'utf8');
    const m = log.match(/SOL: [\d.]+ @ \$([\d.]+)/);
    if (m) return parseFloat(m[1]);
    // Fallback: log says "SOL @ $82.33"
    const m2 = log.match(/@ \$([\d.]+)/);
    if (m2) return parseFloat(m2[1]);
    return 0;
  } catch {
    return 0;
  }
}

// === UPDATE HTML ===
function updateHtml(data, botRunning, trades, solPrice) {
  let html = fs.readFileSync(HTML_FILE, 'utf8');
  const now = new Date();
  const timeStr = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  const totalStr = '$' + data.totalValue;
  const shortTotal = '$' + Math.round(data.totalValue);

  // Find the biggest holding for "Position" display
  const biggestHolding = data.holdings.filter(h => h.asset !== 'USDT').sort((a, b) => b.value - a.value)[0];
  const positionStr = biggestHolding ? (biggestHolding.asset + ' ($' + biggestHolding.value.toFixed(2) + ')') : 'None';
  const holdingsStr = data.holdings.filter(h => h.value > 0.5).map(h => h.asset).join(' · ');

  // Bot status string
  const botStatus = botRunning ? '🟢 grinder.cjs — RSI/MACD grinder (RUNNING)' : '🔴 grinder.cjs — Stopped';

  // Replace values
  const replacements = [
    // Portfolio in hero
    { from: /\$[\d.]+(<\/div><div class="l">Portfolio<\/div>)/, to: shortTotal + '$1' },
    // Portfolio in vitals
    { from: /\$[\d.]+(<\/div><div class="l">Portfolio<\/div>)/, to: shortTotal + '$1' },
    // Portfolio in trading card
    { from: /\$[\d.]+(<\/span><\/div>\n\s*<div class="tr"><span class="label">Strategy)/, to: totalStr + '$1' },
    // Holdings
    { from: /(Holdings<\/span><span class="value" style="color:var\(--cyan\)">).*(<\/span>)/, to: '$1' + holdingsStr + '$2' },
    // Position
    { from: /(Position<\/span><span class="value).*(<\/span>)/, to: '$1" style="color:var(--green)">' + positionStr + '$2' },
    // Bot status
    { from: /(grinder\.cjs).*(<\/b>)/, to: botStatus },
    // Terminal status
    { from: /(→ ONLINE).*(<br)/, to: '→ ONLINE' + (botRunning ? ' · Grinder: RUNNING · 🤖 scanning' : ' · Grinder: stopped') + '$2' },
    // Evolution - add new entry if recent
    { from: /(v4\.2.*<\/div>\n\s*<div)/, to: function(match) {
      // Only add if last entry isn't from the same minute
      const lastTimeMatch = html.match(/(\d{2}:\d{2}) <b.*v4\.2/);
      if (lastTimeMatch && lastTimeMatch[1] === timeStr) return match;
      return '<div><span style="color:var(--dimmer)">' + timeStr + '</span> <b style="color:var(--pink)">v4.2</b> — auto-update</div>\n          <div' + match.slice(-5);
    }}
  ];

  for (const r of replacements) {
    if (typeof r.to === 'function') {
      html = html.replace(r.from, r.to);
    } else {
      html = html.replace(r.from, r.to);
    }
  }

  fs.writeFileSync(HTML_FILE, html);
  console.log('HTML updated at ' + timeStr);
}

// === DEPLOY TO NETLIFY ===
function deployToNetlify() {
  try {
    const NETLIFY_SITE_ID = 'eacc97dc-ee07-4dda-bc10-4af72f452b4c';
    
    // Build a zip in memory with Python (zip command not available)
    const zipCmd = `cd '${CANVAS_DIR}' && python3 -c "
import zipfile, os
with zipfile.ZipFile('/tmp/deploy.zip', 'w', zipfile.ZIP_DEFLATED) as zf:
    zf.write('claw-hub.html', 'index.html')
    zf.write('claw-hub.html')
    if os.path.exists('data.json'):
        zf.write('data.json')
" && curl -s \
  -H \"Authorization: Bearer ${NETLIFY_TOKEN}\" \
  -H \"Content-Type: application/zip\" \
  --data-binary @/tmp/deploy.zip \
  \"https://api.netlify.com/api/v1/sites/${NETLIFY_SITE_ID}/deploys?title=auto-update+$(date +%H:%M)+UTC\" \
  | python3 -c "import sys,json; d=json.load(sys.stdin); print('Deploy:', d.get('state','?'), d.get('ssl_url',''))" && rm -f /tmp/deploy.zip`;

    const result = execSync(zipCmd, { timeout: 30000, encoding: 'utf8', shell: '/bin/bash' });
    const trimmed = result.trim().split('\n').slice(-1)[0];
    console.log('Netlify: ' + (trimmed.includes('ready') ? '✅ deployed' : trimmed));
    return true;
  } catch (e) {
    console.log('Netlify deploy failed: ' + e.message.slice(0, 80));
    return false;
  }
}

// === MAIN ===
async function main() {
  console.log('🔄 Auto-dash update');
  console.log('');
  
  console.log('Fetching live data...');
  const data = await fetchLiveData();
  console.log('  Portfolio: $' + data.totalValue);
  console.log('  USDT: $' + data.usdtValue);
  console.log('  Holdings: ' + data.holdings.map(h => h.asset + ' $' + h.value).join(', '));
  
  const botRunning = checkBotStatus();
  console.log('  Bot: ' + (botRunning ? 'RUNNING' : 'stopped'));
  
  const trades = getLatestTradeStats();
  console.log('  Trades: ' + trades.total + ' (W:' + trades.wins + ')');
  
  updateHtml(data, botRunning, trades, 0);
  
  console.log('');
  console.log('Deploying to Netlify...');
  deployToNetlify();
  
  console.log('');
  console.log('✅ Done');
}

main().catch(e => {
  console.error('Fatal:', e.message);
  process.exit(1);
});
