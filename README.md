# Unihockey Stats Schweiz

Player and team statistics for Swiss floorball: goals, assists and points of more than 14,000 players across all leagues and seasons, searchable by name.

**Live:** [statsunihockey.jonasleuenberger.com](https://statsunihockey.jonasleuenberger.com)

![Search and most viewed players](docs/screenshots/home.png)

| Top scorers by season and league | Results and schedule |
|---|---|
| ![Top scorers](docs/screenshots/rankings.png) | ![Results](docs/screenshots/spiele.png) |

## Status

The data is frozen at 2 November 2026. Since then swissunihockey charges CHF 500 a year for API access, which is too much for a free private project. The site keeps serving what is in the database.

## Features

- Search players and clubs, with filters for league, season and position
- Player profiles with season stats and club history
- Top scorer rankings per season, league and team, sortable by points or points per game, CSV export
- Results and schedule per league, team pages with scorers and record
- Transfers between seasons and a side-by-side player comparison
- Dark and light mode

## How it works

A sync job pulls rankings, rosters, games and game events from the swissunihockey API into PostgreSQL. Pages read from the database, so the site stays fast and keeps working when the upstream is down. The sync guards against partial upstream failures: if a request fails mid-run, it stops instead of deleting players it did not see.

Two quirks of the upstream are handled on purpose: the number of columns in league tables differs by league, and roster endpoints return the current season unless `season` is passed.

## Stack

Next.js 16 (App Router), TypeScript, Prisma, PostgreSQL. Runs as a Docker image on my own Kubernetes platform ([Shipli](https://github.com/lueli11/shipli)).

## Run locally

```bash
npm install
export DATABASE_URL=postgresql://user:pass@localhost:5432/statsunihockey
npx prisma db push
npm run dev            # http://localhost:6003
npm test
```

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection |
| `SWISS_UNIHOCKEY_AUTH_TOKEN` | API token from swissunihockey, only needed for the sync |
| `SYNC_SECRET` | Protects `POST /api/sync` |
| `NEXT_PUBLIC_SITE_URL` | Base URL for sitemap and metadata |

Operations notes (in German) are in [`docs/betrieb.md`](docs/betrieb.md).

## Data

All statistics come from [swissunihockey](https://www.swissunihockey.ch) and belong to them. This project is not affiliated with swissunihockey.

## License

Code: [Apache-2.0](LICENSE)
