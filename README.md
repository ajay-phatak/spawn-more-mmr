# Spawn More MMR

Paste a ShieldBattery profile link, hit Spawn, and see that player's ranked 1v1 MMR, win rate and matchups over time.
Grew out of `starcraft-maps/ladder-tracker`. Runs on Vercel (static `public/` plus one function) with a free Neon Postgres database.

## Run it
`npm install`, `npm run dev`, then http://localhost:3210. Without `DATABASE_URL` it keeps games in a local file database in `.data/`
(only one process can use it at a time). `npm test` runs the loader against a fake ShieldBattery.
`node tools/compare.mjs <id>=<ranked.json>` checks a running site against data collected by ladder-tracker.

## How it works
- `public/app.js` asks `/api/player?id=N` again and again until `done`. Each call does at most about 8 seconds of work and returns everything known.
- `lib/player.js`: profile, then match history (40 games a request, gives results and matchups), then one request per game for MMR, newest first.
  A game is fetched once and covers both players. History and profile are looked at again after 2 minutes.
- `lib/shieldbattery.js`: all visitors share one request budget, kept in the database, a little below ShieldBattery's own limits
  (games: 40 a minute, bursts of 80, per IP). About 250 games take 6 minutes the first time.
- Games from before the last season that reset MMR (2022-06-06) are left out, as on the profile. Cancelled games are left out.
- Random counts as its own race, as on the profile; the "Playing" menu appears when someone has used more than one.

## Before going public
- Ask the ShieldBattery developers: this uses their internal API, which can change. Ask about limits and when APM arrives.
- APM is 0 in the API for current games, so the APM sections stay hidden until a game has one. Games already saved without APM are not
  fetched again: once ShieldBattery fills it in for old games, set `detailed = false` on those rows.
- `vercel.json` asks search engines not to list the site (`noindex`). Remove that header at launch.

## Hosting
Every push to `main` deploys to the Vercel project `spawn-more-mmr`. The database is `spawn-more-mmr-db` (Neon, free plan), added from the
project's Storage page, which sets `DATABASE_URL`. The tables are created on the first request.
