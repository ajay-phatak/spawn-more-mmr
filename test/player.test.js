import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.js';
import { client, NotFound } from '../lib/shieldbattery.js';
import { loadPlayer, parsePlayer } from '../lib/player.js';

test('reads the player id from a link', () => {
  for (const s of ['https://shieldbattery.net/users/15435/tharunk/stats', ' shieldbattery.net/users/15435 ', 'http://www.shieldbattery.net/users/15435/x?a=1', '15435']) assert.equal(parsePlayer(s), 15435, s);
  for (const s of ['', null, 'tharunk', 'https://shieldbattery.net/games/15435', 'https://evil.net/users/15435', 'https://shieldbattery.net.evil.net/users/5', '0', '99999999999', 'https://shieldbattery.net/users/12abc'])
    assert.equal(parsePlayer(s), null, String(s));
});

const RESET = Date.UTC(2022, 5, 6), T0 = Date.UTC(2026, 0, 1);
/** Fake ShieldBattery: player 1 against 2 and 3; game 5 was cancelled, games -2 and -1 are from before the MMR reset. */
function fake({ games: total = 100, limitAt = Infinity } = {}) {
  const log = { game: [], history: 0 }, state = { total, limitAt };
  const make = (n) => {
    const opp = n % 2 ? 2 : 3, win = n % 3 === 0, cancelled = n === 5;
    return { id: `g${n}`, startTime: n < 0 ? RESET - 1e9 + n : T0 + n * 6e5, mapId: 'm', gameLength: 6e5, canceledAt: cancelled ? 1 : null,
      config: { gameSource: 'MATCHMAKING', gameSourceExtra: { type: '1v1' }, teams: [[{ id: 1, race: n === 7 ? 'r' : 'p' }, { id: opp, race: 'z' }]] },
      results: [[1, { race: 'p', result: win ? 'win' : 'loss', apm: 0 }], [opp, { race: 'z', result: win ? 'loss' : 'win', apm: 0 }]] };
  };
  const numbers = () => [-2, -1, ...Array.from({ length: state.total }, (_, i) => i + 1)];
  const nth = (n) => n - (n > 5 ? 1 : 0);
  const users = [1, 2, 3].map((id) => ({ id, name: `p${id}` }));
  const reply = (body, status = 200, headers) => new Response(JSON.stringify(body), { status, headers });
  const fetchImpl = async (url) => {
    const u = new URL(url), p = u.pathname.replace('/api/1/', '');
    if (p === 'matchmaking/seasons') return reply({ seasons: [{ startDate: RESET, resetMmr: true }, { startDate: T0, resetMmr: false }, { startDate: Date.now() + 1e9, resetMmr: true }] });
    let m = /^users\/(\d+)\/profile$/.exec(p);
    if (m) return +m[1] > 3 ? reply({}, 404) : reply({ user: users[m[1] - 1], profile: { ladder: { '1v1': { rating: 1000, wins: 1, losses: 1, lifetimeGames: state.total - 1, rank: 9 } } } });
    m = /^users\/(\d+)\/match-history$/.exec(p);
    if (m) {
      log.history++;
      const list = numbers().map(make).filter((g) => g.config.teams[0].some((x) => x.id === +m[1])).reverse(), o = +u.searchParams.get('offset');
      return reply({ games: list.slice(o, o + 40), maps: [{ id: 'm', name: 'Map' }], users, hasMoreGames: list.length >= o + 40 });
    }
    const n = +/^games\/g(-?\d+)$/.exec(p)[1];
    if (log.game.length >= state.limitAt) { state.limitAt = Infinity; return reply({}, 429, { 'Retry-After': '1' }); }
    log.game.push(n);
    const g = make(n), opp = g.config.teams[0][1].id, win = g.results[0][1].result === 'win';
    return reply({ game: g, map: { name: 'Map' }, users, mmrChanges: g.canceledAt ? [] : [
      { userId: 1, outcome: win ? 'win' : 'loss', rating: n < 5 ? 0 : 1000 + n, ratingChange: 1, lifetimeGames: nth(n) },
      { userId: opp, outcome: win ? 'loss' : 'win', rating: 900, ratingChange: -10, lifetimeGames: n }] });
  };
  return { fetchImpl, log, state };
}
const refill = (q) => q(`update budget set tokens = 60`);
async function finish(q, sb, id) {
  for (let i = 0; i < 20; i++) { const v = await loadPlayer(q, sb, id); if (v.done) return v; assert.ok(v.retryAfter > 0 || v.left); await refill(q); }
  assert.fail('never finished');
}

test('loads a player in slices, once per game, and shares games between players', async () => {
  const q = await openDb({ dir: null }), f = fake({ limitAt: 30 }), sb = client(q, f.fetchImpl);
  const first = await loadPlayer(q, sb, 1);
  assert.equal(first.done, false); assert.ok(first.retryAfter >= 6);
  assert.equal(first.leftOut, 2); assert.equal(first.rows.length, 100);
  const v = await finish(q, sb, 1);
  assert.equal(v.rows.length, 99);                                   // the cancelled game is gone
  assert.deepEqual([v.rows[0].mmr, v.rows[3].mmr, v.rows[4].mmr, v.rows[98].mmr], [null, null, 1006, 1100]);
  assert.equal(v.rows[5].matchup, 'RvZ'); assert.equal(v.rows[0].matchup, 'PvZ'); assert.equal(v.rows[10].oppMmr, 910);
  assert.equal(new Set(f.log.game).size, 100); assert.equal(f.log.game.length, 100);
  assert.ok(!f.log.game.some((n) => n < 0));
  const w = await finish(q, sb, 2);                                  // everything about player 2 came with player 1's games
  assert.equal(w.rows.length, 49); assert.equal(f.log.game.length, 100);
});

test('only new games are fetched on a later visit, and nothing at all within two minutes', async () => {
  const q = await openDb({ dir: null }), f = fake({ games: 20 }), sb = client(q, f.fetchImpl);
  await finish(q, sb, 1);
  f.state.total = 23; const h = f.log.history;
  assert.equal((await loadPlayer(q, sb, 1)).rows.length, 19); assert.equal(f.log.history, h);
  await q(`update players set checked_at = now() - interval '1 hour'`);
  assert.equal((await finish(q, sb, 1)).rows.length, 22); assert.equal(f.log.game.length, 23);
});

test('a history read that was cut short carries on, even when an opponent was loaded first', async () => {
  const q = await openDb({ dir: null }), f = fake({ games: 100 }), sb = client(q, f.fetchImpl);
  await finish(q, sb, 2);
  await q(`update budget set tokens = 1 where name = 'history'`);
  const v = await loadPlayer(q, sb, 1);
  assert.equal(v.historyDone, false); assert.equal(v.done, false);
  await q(`update budget set tokens = 60`);
  assert.equal((await finish(q, sb, 1)).rows.length, 99);
});

test('unknown player, and two visits at once', async () => {
  const q = await openDb({ dir: null }), f = fake({ games: 8 }), sb = client(q, f.fetchImpl);
  await assert.rejects(loadPlayer(q, sb, 9), NotFound);
  await Promise.all([loadPlayer(q, sb, 1), loadPlayer(q, sb, 1)]);
  await finish(q, sb, 1);
  assert.equal(f.log.game.length, 8);
});
