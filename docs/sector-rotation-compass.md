# Sector Rotation Compass

Route: /sector-rotation?period=20&window=63

Read-only dashboard. No writes to Neon, no position sizing, no Alpaca execution.
The same HTML renderer is used by the dashboard and the Discord PNG report.

## Metrics
- Breadth = 100 * number of active current members with positive adjusted indicator price above SMA / number with valid price and SMA. MA10/20/50/200.
- Momentum = breadth today minus breadth five SPY trading sessions earlier (percentage points).
- Relative return: compound daily equal-weight returns for each sector and for all current S&P 500 members with valid adjacent-session prices. The market is weighted by the number of valid members, not the number of sectors. Strength = 100 * (sector/market ratio today divided by the ratio 20 sessions ago - 1). Momentum = strength minus strength five sessions earlier.
- A gap resets the relevant sector's continuous return segment; no forward filling. At least 85% coverage required for breadth and daily returns; below 95% flagged for the most recent date.
- Uses current membership throughout history; not point-in-time. ETF tickers are labels only. This is not a licensed RRG or exact Skylit implementation. Do not treat these as flows or validated trading signals.

## Run
node --test tests/sector-rotation-compass.test.js
npx playwright install chromium
node scripts/send-sector-rotation-compass.js

The script reads existing DATABASE_URL and creates artifacts/sector-rotation.png.
Manual GitHub Actions runs generate an artifact without posting.
Scheduled successful Fetch Daily Market Data runs trigger the separate report workflow after merge. Add a dedicated repository secret DISCORD_SECTOR_ROTATION_WEBHOOK_URL for the intended STOCKS channel. No webhook is embedded in code. The delivery script checks the expected US-session date before posting.
No new database tables or paid data needed. Actual history depends on existing retention and indicator warmup. A 252-session display may include missing cells.
