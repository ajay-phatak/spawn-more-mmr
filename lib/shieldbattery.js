// The only place that talks to ShieldBattery. Every request takes a token from a budget kept in the database, so all
// visitors together stay under ShieldBattery's limits (their server allows a little more than what is used here).
const API = 'https://shieldbattery.net/api/1/';
export const LIMITS = {
  account: { rate: 30 / 60, burst: 40 },   // theirs: 40 a minute, bursts of 80
  history: { rate: 40 / 60, burst: 100 },  // theirs: 50 a minute, bursts of 150
  game: { rate: 34 / 60, burst: 60 },      // theirs: 40 a minute, bursts of 80
};

export class Busy extends Error {
  constructor(seconds) { super('busy'); this.seconds = seconds; }
}
export class NotFound extends Error {}

export function client(query, fetchImpl = fetch) {
  async function take(kind, n) {
    const { rate, burst } = LIMITS[kind];
    await query(`insert into budget (name, tokens) values ($1, $2) on conflict do nothing`, [kind, burst]);
    const full = `least($2::real, tokens + extract(epoch from now() - at)::real * $3::real)`;
    const [ok] = await query(`update budget set tokens = ${full} - $4::real, at = now() where name = $1 and ${full} >= $4::real returning tokens`, [kind, burst, rate, n]);
    if (!ok) throw new Busy(Math.ceil(10 / rate));   // come back when about ten are available
  }
  async function get(kind, path) {
    const r = await fetchImpl(API + path, { headers: { 'User-Agent': 'ladder-stats' }, signal: AbortSignal.timeout(15000) });
    if (r.status === 404) throw new NotFound(path);
    if (r.status === 429) {
      const wait = (Number(r.headers.get('Retry-After')) || 30) + 5;
      await query(`update budget set tokens = $2::real, at = now() where name = $1`, [kind, -wait * LIMITS[kind].rate]);
      throw new Busy(wait);
    }
    if (!r.ok) throw new Error(`ShieldBattery answered ${r.status}`);
    return r.json();
  }
  return {
    take,
    async profile(id) { await take('account', 1); return get('account', `users/${id}/profile`); },
    async history(id, offset) { await take('history', 1); return get('history', `users/${id}/match-history?ranked=true&format=1v1&offset=${offset}`); },
    async seasons() { return get('account', 'matchmaking/seasons'); },
    game: (id) => get('game', `games/${encodeURIComponent(id)}`),   // take('game', n) first
  };
}
