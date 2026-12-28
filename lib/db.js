// Postgres: Neon when DATABASE_URL is set (online), otherwise a local file database in .data/ (PGlite).
const SCHEMA = [
  `create table if not exists players (
    id int primary key, name text not null, ladder jsonb, checked_at timestamptz,
    synced_to bigint not null default 0,      -- start of the newest game when the history was last read to the end
    walk_offset int, walk_newest bigint,      -- set while a read of the history is unfinished
    locked_until timestamptz)`,
  `create table if not exists users (id int primary key, name text not null)`,
  `create table if not exists games (
    id text primary key, start_ms bigint not null, map text, sec int,
    detailed boolean not null default false,  -- MMR has been fetched
    retry_at timestamptz)`,                   // for games whose result is not settled yet
  `create table if not exists results (
    game_id text not null, user_id int not null,
    picked text not null, played text, outcome text, apm int,
    mmr real, change real, nth int,           -- filled in when the game is detailed
    primary key (user_id, game_id))`,
  `create index if not exists results_game on results (game_id)`,
  `create table if not exists budget (name text primary key, tokens real not null, at timestamptz not null default now())`,
  `create table if not exists meta (key text primary key, value jsonb not null, at timestamptz not null default now())`,
];

export async function openDb({ url = process.env.DATABASE_URL, dir = '.data/pg' } = {}) {
  let query;
  if (url) {
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(url);
    query = (text, params = []) => sql.query(text, params);
  } else {
    if (process.env.VERCEL) throw new Error('DATABASE_URL is not set');
    const { PGlite } = await import('@electric-sql/pglite');
    if (dir) (await import('node:fs')).mkdirSync(dir, { recursive: true });
    const pg = dir ? new PGlite(dir) : new PGlite();
    query = async (text, params = []) => (await pg.query(text, params)).rows;
  }
  for (const s of SCHEMA) await query(s);
  return query;
}

let shared;
export const db = () => (shared ??= openDb().catch((e) => { shared = undefined; throw e; }));
