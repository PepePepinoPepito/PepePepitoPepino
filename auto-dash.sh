#!/bin/bash
# auto-dash.sh — Auto-update dashboard + deploy to Netlify
set -a
source /root/.openclaw/workspace/trading/.netlify_token
set +a
cd /root/.openclaw/workspace
node trading/auto-dash.cjs 2>&1