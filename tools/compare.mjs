// Loads players through the running local site and compares every game with a ranked.json made by ladder-tracker.
// node tools/compare.mjs 1961=<path to ranked.json> ...
import fs from 'node:fs';
const base = process.env.BASE ?? 'http://localhost:3210';
for (const arg of process.argv.slice(2)) {
  const [id, file] = arg.split('='), want = JSON.parse(fs.readFileSync(file, 'utf8')), t0 = Date.now();
  let v;
  for (;;) {
    v = await (await fetch(`${base}/api/player?id=${id}`)).json();
    if (v.error && v.error !== 'busy') throw new Error(v.error);
    if (v.done) break;
    await new Promise((r) => setTimeout(r, 1000 * (v.retryAfter || 0.2)));
  }
  const near = (a, b) => (a || null) === (b || null) || Math.abs(a - b) < 0.11;
  const bad = want.filter((w, i) => { const g = v.rows[i]; return !g || g.game !== w.n || g.t !== w.t || g.win !== w.win || g.matchup.toLowerCase() !== `${w.me}v${w.opp}` || !near(g.mmr, w.mmr) || (w.mmr && !near(g.change, w.d)) || !near(g.oppMmr, w.oppMmr) || g.map !== w.map; });
  const wins = v.rows.filter((g) => g.win).length;
  console.log(`${v.player.name}: ${v.rows.length} games (${want.length} expected), ${bad.length} differ; ${wins}-${v.rows.length - wins} vs profile ${v.ladder.wins}-${v.ladder.losses}; MMR ${v.rows.at(-1).mmr} vs ${v.ladder.rating}; left out ${v.leftOut}; ${Math.round((Date.now() - t0) / 1000)} s`);
  if (bad.length) console.log(bad.slice(0, 3), v.rows.slice(0, 2));
}
