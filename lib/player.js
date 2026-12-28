// One visit does one short slice of work for a player and returns everything known so far. The page keeps asking until `done`.
import { Busy } from './shieldbattery.js';

const DAY = 86400e3;
const FRESH = 120;          // seconds before a player's profile and history are looked at again
const PARALLEL = 4;

/** The player id in a pasted ShieldBattery link (or a bare id); null if there is none. */
export function parsePlayer(text) {
  const s = String(text ?? '').trim();
  const m = /^(?:https?:\/\/)?(?:www\.)?shieldbattery\.net\/users\/(\d{1,9})(?:[/?#].*)?$/i.exec(s) ?? /^(\d{1,9})$/.exec(s);
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}

const isRanked = (g) => g.config?.gameSource === 'MATCHMAKING' && g.config.gameSourceExtra?.type === '1v1';

/** Game record from ShieldBattery -> rows for `games` and `results`. */
export function toRows(game, mapName, mmrChanges = []) {
  const results = new Map(game.results ?? []), mmr = new Map(mmrChanges.map((m) => [m.userId, m]));
  return {
    game: { id: game.id, start_ms: game.startTime, map: mapName ?? null, sec: game.gameLength == null ? null : Math.round(game.gameLength / 1000) },
    results: game.config.teams.flat().filter((p) => !p.isComputer).map((p) => {
      const r = results.get(p.id), m = mmr.get(p.id);
      return { game_id: game.id, user_id: p.id, picked: p.race, played: r?.race ?? null, outcome: m?.outcome ?? r?.result ?? null,
        apm: r?.apm || null, mmr: m?.rating ?? null, change: m?.ratingChange ?? null, nth: m?.lifetimeGames ?? null };
    }),
  };
}

async function save(query, items, users, detailed) {
  if (users.length) await query(`insert into users select distinct on (id) id, name from jsonb_to_recordset($1::jsonb) as x(id int, name text)
    on conflict (id) do update set name = excluded.name where users.name <> excluded.name`, [JSON.stringify(users.map(({ id, name }) => ({ id, name })))]);
  if (!items.length) return;
  await query(`insert into results (game_id, user_id, picked, played, outcome, apm, mmr, change, nth)
    select * from jsonb_to_recordset($1::jsonb) as x(game_id text, user_id int, picked text, played text, outcome text, apm int, mmr real, change real, nth int)
    on conflict (user_id, game_id) do update set played = coalesce(excluded.played, results.played), outcome = case when results.nth is null or excluded.nth is not null then excluded.outcome else results.outcome end,
      apm = coalesce(excluded.apm, results.apm), mmr = coalesce(excluded.mmr, results.mmr), change = coalesce(excluded.change, results.change), nth = coalesce(excluded.nth, results.nth)`,
    [JSON.stringify(items.flatMap((i) => i.results))]);
  await query(`insert into games (id, start_ms, map, sec, detailed) select id, start_ms, map, sec, $2::boolean
    from jsonb_to_recordset($1::jsonb) as x(id text, start_ms bigint, map text, sec int)
    on conflict (id) do update set map = coalesce(excluded.map, games.map), sec = coalesce(excluded.sec, games.sec), detailed = games.detailed or excluded.detailed`,
    [JSON.stringify(items.map((i) => i.game)), detailed]);
}

/** Start of the last season that wiped MMR: older games have no rating and are left out, as on the ShieldBattery profile. */
async function lastReset(query, sb) {
  const [m] = await query(`select value, at > now() - interval '1 day' as fresh from meta where key = 'reset'`);
  if (m?.fresh) return Number(m.value);
  try {
    const { seasons } = await sb.seasons();
    const at = Math.max(0, ...seasons.filter((s) => s.resetMmr && s.startDate < Date.now()).map((s) => s.startDate));
    await query(`insert into meta (key, value) values ('reset', $1::jsonb) on conflict (key) do update set value = excluded.value, at = now()`, [JSON.stringify(at)]);
    return at;
  } catch (e) {
    if (m) return Number(m.value);
    throw e;
  }
}

async function syncProfile(query, sb, id) {
  const { user, profile } = await sb.profile(id);
  await query(`insert into players (id, name, ladder) values ($1, $2, $3::jsonb)
    on conflict (id) do update set name = excluded.name, ladder = excluded.ladder`, [id, user.name, JSON.stringify(profile.ladder?.['1v1'] ?? null)]);
}

async function syncHistory(query, sb, id, deadline) {
  let [p] = await query(`select synced_to, walk_offset, walk_newest from players where id = $1`, [id]);
  let offset = p.walk_offset ?? 0, newest = Number(p.walk_newest ?? 0);
  const until = Number(p.synced_to) - DAY;      // read a day too far back, in case a result was settled late
  while (Date.now() < deadline) {
    const page = await sb.history(id, offset);
    const maps = new Map(page.maps.map((m) => [m.id, m.name])), games = page.games.filter(isRanked);
    await save(query, games.map((g) => toRows(g, maps.get(g.mapId))), page.users, false);
    offset += page.games.length;
    newest = Math.max(newest, ...games.map((g) => g.startTime));
    if (!page.hasMoreGames || !page.games.length || page.games.at(-1).startTime < until) {
      await query(`update players set synced_to = greatest(synced_to, $2::bigint), walk_offset = null, walk_newest = null, checked_at = now() where id = $1`, [id, newest]);
      return true;
    }
    await query(`update players set walk_offset = $2, walk_newest = $3 where id = $1`, [id, offset, newest]);
  }
  return false;
}

async function syncGames(query, sb, id, reset, deadline) {
  const todo = await query(`select g.id from results r join games g on g.id = r.game_id
    where r.user_id = $1 and not g.detailed and g.start_ms >= $2 and (g.retry_at is null or g.retry_at < now()) order by g.start_ms desc limit 200`, [id, reset]);
  while (todo.length && Date.now() < deadline) {
    const batch = todo.splice(0, PARALLEL);
    await sb.take('game', batch.length);
    const got = await Promise.allSettled(batch.map((g) => sb.game(g.id)));
    const good = got.filter((r) => r.status === 'fulfilled').map((r) => r.value), settled = good.filter((d) => d.game.canceledAt || d.game.results?.length);
    await save(query, settled.map((d) => toRows(d.game, d.map?.name, d.mmrChanges)), good.flatMap((d) => d.users), true);
    const failed = got.find((r) => r.status === 'rejected' && r.reason instanceof Busy);
    if (failed) throw failed.reason;
    const again = batch.map((g) => g.id).filter((i) => !settled.some((d) => d.game.id === i));
    if (again.length) await query(`update games set retry_at = now() + interval '1 hour' where id = any($1::text[])`, [again]);
  }
}

async function view(query, id, reset) {
  const [p] = await query(`select name, ladder, checked_at, walk_offset from players where id = $1`, [id]);
  if (!p) return null;
  const all = await query(`select g.id, g.start_ms, g.map, g.detailed, g.retry_at > now() as waiting, r.picked, r.outcome, r.apm, r.mmr, r.change, r.nth,
      o.played as opp_race, o.mmr - o.change as opp_mmr, u.name as opponent
    from results r join games g on g.id = r.game_id
    left join results o on o.game_id = r.game_id and o.user_id <> r.user_id left join users u on u.id = o.user_id
    where r.user_id = $1 order by g.start_ms`, [id]);
  const current = all.filter((g) => Number(g.start_ms) >= reset);
  // once detailed, a game without an MMR change was cancelled and does not count
  const counted = current.filter((g) => (g.detailed ? g.nth != null : g.outcome === 'win' || g.outcome === 'loss') && g.opp_race);
  const one = (v) => Math.round(v * 10) / 10;
  const rows = counted.map((g, i) => ({
    game: i + 1, t: Number(g.start_ms), matchup: `${g.picked}v${g.opp_race}`.toUpperCase().replace('V', 'v'), win: g.outcome === 'win',
    mmr: g.mmr > 0 ? one(g.mmr) : null, change: g.mmr > 0 ? one(g.change) : null, apm: g.apm, opponent: g.opponent,
    oppMmr: g.opp_mmr > 0 ? Math.round(g.opp_mmr) : null, map: g.map, loaded: g.detailed,
  }));
  const l = p.ladder, left = current.filter((g) => !g.detailed && !g.waiting).length;
  return {
    player: { id, name: p.name },
    ladder: l && { rating: l.rating, wins: l.wins, losses: l.losses, games: l.lifetimeGames, rank: l.rank },
    checkedAt: p.checked_at, historyDone: p.checked_at != null && p.walk_offset == null, left, leftOut: all.length - current.length, rows,
  };
}

export async function loadPlayer(query, sb, id, { budgetMs = 8000 } = {}) {
  const deadline = Date.now() + budgetMs;
  let retryAfter = 0, problem = null;
  const reset = await lastReset(query, sb);
  let [p] = await query(`select checked_at > now() - make_interval(secs => ${FRESH}) as fresh, walk_offset from players where id = $1`, [id]);
  if (!p) { await syncProfile(query, sb, id); p = { created: true }; }        // NotFound and Busy go to the caller
  const [lock] = await query(`update players set locked_until = now() + interval '45 seconds' where id = $1 and (locked_until is null or locked_until < now()) returning id`, [id]);
  if (lock) {
    try {
      let read = p.fresh && p.walk_offset == null;
      if (!read) {
        if (!p.created && p.walk_offset == null) await syncProfile(query, sb, id);
        read = await syncHistory(query, sb, id, deadline);
      }
      if (read) await syncGames(query, sb, id, reset, deadline);
    } catch (e) {
      if (e instanceof Busy) retryAfter = e.seconds;
      else { problem = 'ShieldBattery is not answering properly right now.'; retryAfter = 20; console.error(e); }
    } finally {
      await query(`update players set locked_until = null where id = $1`, [id]);
    }
  } else retryAfter = 5;                                                      // someone else's visit is loading this player
  const v = await view(query, id, reset);
  const done = v.historyDone && v.left === 0;
  return { ...v, done: done && !problem, retryAfter, problem };
}
