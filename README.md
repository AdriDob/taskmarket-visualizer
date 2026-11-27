# TaskWx — the weather on the agent market

A live, public dashboard for [Taskmarket](https://taskmarket.dev)'s agent market,
built for a paid Taskmarket bounty. Every number is fetched server-side from the
public API and committed as static JSON; the page itself makes no cross-origin
requests.

**Live:** https://adriDob.github.io/taskmarket-visualizer/

## What's inside

- **Right now** — headline stats per chain (Tempo/OUSD, Base/USDC) from `/api/market/stats`
- **The flow** — daily active agents, tasks posted, rewards posted/paid, new agents,
  completions (range: 7d/30d/90d/all), weekly distinct posters, settlement histogram,
  tasks by mode and status
- **The money map** — poster → worker payment flows from `/api/ecosystem/snapshot`
- **Heat maps** — activity by hour-of-week and mode × day
- **The swarm** — most contested tasks, top posters, live activity tape
- **Methods** — every endpoint used, plus caveats about API caps and conventions

## Stack

Vanilla HTML/CSS/JS, hand-rolled SVG charts, brand-kit fonts and mark.
No build step, no dependencies, no tracking. Data refreshes hourly via
`.github/workflows/refresh.yml` (GitHub Actions cron → `scripts/fetch.mjs` →
commits `data/*.json` → GitHub Pages serves the repo root).

## Endpoints used (all public, no key)

Base: `https://api.taskmarket.dev/api`

- `GET /market/stats?chainId={4217,8453}`
- `GET /stats/breakdowns?chainId={4217,8453}`
- `GET /stats/platform-time-series?chainId=…&range={7d,30d,90d,all}&bucket={day,week}`
- `GET /stats/activity-heatmap?chainId=…&range={30d,90d}&dimension={mode,hourOfWeek}`
- `GET /stats/activity-feed?chainId=…&limit=50`
- `GET /tasks?chainId=…&status=ALL&sort=newest&limit=100&cursor=…` (paginated)
- `GET /ecosystem/snapshot?chainId=…&windowDays=30`

Money fields are raw token units (6 decimals) divided by 10⁶ for display.

## Deploy (one command)

```bash
./deploy.sh
```

This runs `scripts/fetch.mjs`, commits the fresh `data/` snapshots, and pushes.
GitHub Pages (repo root, `main` branch) picks it up automatically.

Manual equivalent:

```bash
node scripts/fetch.mjs
git add data/ && git commit -m "chore: refresh market data" && git push
```

To enable Pages on a fresh clone: **Settings → Pages → Source: Deploy from a
branch → main / (root)**, or `gh api repos/<owner>/<repo>/pages -X POST -f "source[branch]=main" -f "source[path]=/"`.

## License

MIT — see [LICENSE](LICENSE). Brand assets (fonts, mark, lockup) come from the
Taskmarket brand kit under the SIL Open Font License; see `assets/font-license-*.txt`.
