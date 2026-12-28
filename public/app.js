// Paste a link -> /?player=<id> -> ask /api/player until everything is in, drawing what is known so far.
const $ = (id) => document.getElementById(id);
const RACES = {P: 'Protoss', T: 'Terran', Z: 'Zerg', R: 'Random'};
const whole = d3.format(',.0f'), pct = (v) => d3.format('.0f')(v) + '%';
const signed = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + d3.format('.0f')(Math.abs(v));
const asDay = (t) => d3.timeFormat(new Date(t).getFullYear() === new Date().getFullYear() ? '%b %-d' : '%b %-d, %Y')(new Date(t));
const plural = (n, word) => `${whole(n)} ${word}${n === 1 ? '' : 's'}`;
const ink = 'var(--fg)';

let data = null, choice = {}, run = 0;
try { choice = JSON.parse(localStorage.getItem('choice') || '{}'); } catch {}

/** Line chart over games. `rows` are consecutive games from trend(). */
function chart(id, rows, {series, fmt, label, H = 230, ref, ticks = 4, peak, empty}) {
  const el = $(id), W = el.clientWidth;
  el.replaceChildren();
  const lines = series.map((s) => ({...s, pts: rows.filter((r) => r[s.key] != null)})).filter((s) => s.pts.length);
  if (!lines.length) { el.textContent = empty ?? 'Not enough games for this rolling average yet. Pick a shorter one if you can.'; return; }
  const vals = lines.flatMap((s) => s.pts.map((r) => r[s.key])).concat(ref ?? []);
  const y = d3.scaleLinear().domain(d3.extent(vals)).nice(ticks);
  const svg = d3.select(el).append('svg').attr('height', H).attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', label);
  const m = {t: 12, r: 46, b: 26, l: 40};
  const x = d3.scaleLinear().domain([rows[0].game, rows[rows.length - 1].game]).range([m.l, W - m.r]);
  y.range([H - m.b, m.t]);
  for (const v of y.ticks(ticks)) {
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(v)).attr('y2', y(v)).style('stroke', v === ref ? 'var(--ref)' : 'var(--grid)').style('stroke-width', v === ref ? 1.5 : 1);
    svg.append('text').attr('x', m.l - 8).attr('y', y(v)).attr('dy', '.32em').attr('text-anchor', 'end').text(fmt(v));
  }
  if (ref != null && !y.ticks(ticks).includes(ref)) svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(ref)).attr('y2', y(ref)).style('stroke', 'var(--ref)').style('stroke-width', 1.5);
  const n = Math.min(rows.length, Math.max(2, Math.floor((W - m.l - m.r) / 90)));
  let seen = '';
  for (const i of d3.range(n).map((k) => Math.round(k * (rows.length - 1) / (n - 1 || 1)))) {
    const s = asDay(rows[i].t);
    if (s !== seen) svg.append('text').attr('x', x(rows[i].game)).attr('y', H - 6).attr('text-anchor', 'middle').text(s);
    seen = s;
  }
  const ends = [];
  for (const s of lines) {
    svg.append('path').attr('d', d3.line((r) => x(r.game), (r) => y(r[s.key]))(s.pts)).style('fill', 'none').style('stroke', s.color).style('stroke-width', 2).style('stroke-linejoin', 'round');
    const e = s.pts[s.pts.length - 1];
    svg.append('circle').attr('cx', x(e.game)).attr('cy', y(e[s.key])).attr('r', 4).style('fill', s.color).style('stroke', 'var(--bg)').style('stroke-width', 2);
    ends.push({y: y(e[s.key]), text: s.name ?? fmt(e[s.key])});
  }
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 15);
  const over = ends[ends.length - 1].y - (H - m.b);
  if (over > 0) for (let i = ends.length - 1, lim = H - m.b; i >= 0; i--, lim -= 15) ends[i].y = Math.min(ends[i].y, lim);
  for (const e of ends) svg.append('text').attr('class', 'end').attr('x', W - m.r + 9).attr('y', e.y).attr('dy', '.32em').text(e.text);
  if (peak) {
    const s = lines[0], p = s.pts[d3.maxIndex(s.pts, (r) => r[s.key])];
    if (p !== s.pts[s.pts.length - 1]) {
      const right = x(p.game) < W * .7;
      svg.append('circle').attr('cx', x(p.game)).attr('cy', y(p[s.key])).attr('r', 4).style('fill', 'var(--bg)').style('stroke', s.color).style('stroke-width', 2);
      svg.append('text').attr('class', 'end').attr('x', x(p.game) + (right ? 9 : -9)).attr('y', y(p[s.key]) - 3).attr('text-anchor', right ? 'start' : 'end').text(`Peak ${fmt(p[s.key])}`);
    }
  }
  const cross = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--axis)').style('display', 'none');
  const dots = lines.map((s) => svg.append('circle').attr('r', 4).style('fill', s.color).style('stroke', 'var(--bg)').style('stroke-width', 2).style('display', 'none'));
  const tip = d3.select(el).append('div').attr('class', 'tip').style('display', 'none');
  const hide = () => { cross.style('display', 'none'); tip.style('display', 'none'); dots.forEach((d) => d.style('display', 'none')); };
  const move = (ev) => {
    const [px] = d3.pointer(ev, svg.node());
    const g = Math.max(rows[0].game, Math.min(rows[rows.length - 1].game, Math.round(x.invert(px)))), row = rows[g - rows[0].game];
    cross.attr('x1', x(g)).attr('x2', x(g)).style('display', null);
    tip.style('display', null).node().replaceChildren();
    tip.append('div').append('b').text(`Game ${g}, ${asDay(row.t)}`);
    lines.forEach((s, k) => {
      const p = s.pts.filter((r) => r.game <= g).pop();
      dots[k].style('display', p ? null : 'none');
      if (!p) return;
      dots[k].attr('cx', x(p.game)).attr('cy', y(p[s.key]));
      const d = tip.append('div');
      if (s.name) d.append('i').style('background', s.color);
      d.append('span').text(`${s.name ? s.name + ' ' : ''}${fmt(p[s.key])}`);
    });
    if (peak) tip.append('div').text(`${row.matchup} ${row.win ? 'win' : 'loss'}${row.change == null ? '' : ', ' + signed(row.change)}`);
    const tw = tip.node().offsetWidth;
    tip.style('left', `${x(g) + 12 + tw > W ? Math.max(0, x(g) - 12 - tw) : x(g) + 12}px`).style('top', '12px');
  };
  svg.append('rect').attr('x', m.l).attr('y', 0).attr('width', Math.max(0, W - m.l - m.r)).attr('height', H).style('fill', 'transparent')
    .on('pointermove pointerdown', move).on('pointerleave', hide);
}

const mean = (list, key) => { const v = list.map((g) => g[key]).filter((x) => x != null); return v.length ? d3.mean(v) : null; };
const wins = (l) => l.filter((g) => g.win).length;
const winRate = (l) => l.length ? 100 * wins(l) / l.length : null;

/** For each game: MMR after it, and win rate and APM over the previous games, overall and within its matchup. */
function trend(games, w) {
  const all = [], by = {};
  const over = (list, f) => list.length < w ? null : f(list.slice(-w));
  return games.map((g) => {
    all.push(g); (by[g.matchup] ??= []).push(g);
    const own = by[g.matchup], apm = (l) => mean(l, 'apm');
    return {...g, win_all: over(all, winRate), apm_all: over(all, apm), ['win_' + g.matchup]: over(own, winRate), ['apm_' + g.matchup]: over(own, apm)};
  });
}

function table(id, cols, rows) {
  const cell = (tag, c, text) => { const e = document.createElement(tag); if (c.left) e.className = 'l'; e.textContent = text; return e; };
  const line = (tag, f) => { const tr = document.createElement('tr'); tr.append(...cols.map((c) => cell(tag, c, f(c)))); return tr; };
  const head = document.createElement('thead'), body = document.createElement('tbody');
  head.append(line('th', (c) => c.name));
  body.append(...rows.map((r) => line('td', (c) => { const v = r[c.key]; return v == null ? '–' : c.fmt ? c.fmt(v) : String(v); })));
  $(id).replaceChildren(head, body);
}

function fig(title, value, under) {
  const d = document.createElement('div'); d.className = 'fig';
  d.append(...[title, value, under].map((text, i) => { const p = document.createElement('p'); if (i === 1) p.className = 'big'; p.textContent = text; return p; }));
  return d;
}

function draw() {
  if (!data?.rows?.length) return;
  const games = data.rows, w = choice.window ?? (games.length >= 100 ? 20 : 10), range = choice.range ?? 0;
  const sel = range ? games.slice(-range) : games, last = games.slice(-w), rated = sel.filter((g) => g.mmr != null);
  const counts = d3.rollups(games, (l) => l.length, (g) => g.matchup[0]).sort((a, b) => b[1] - a[1]);
  const race = counts.some(([r]) => r === choice.race) ? choice.race : counts[0][0];
  const matchups = ['T', 'P', 'Z'].map((o) => ({name: `${race}v${o}`, color: `var(--${o.toLowerCase()})`}));
  const hasApm = games.some((g) => g.apm != null), loading = !data.done;

  $('race-label').hidden = counts.length < 2;
  $('race').replaceChildren(...counts.map(([r, n]) => new Option(`${RACES[r]} (${n})`, r, false, r === race)));
  $('window').value = w; $('range').value = range;
  document.querySelectorAll('[data-w]').forEach((e) => { e.textContent = w; });
  document.querySelectorAll('[data-apm]').forEach((e) => { e.hidden = !hasApm; });

  const now = data.ladder?.rating || null, peak = d3.greatest(rated, (g) => g.mmr), low = d3.least(rated, (g) => g.mmr);
  const record = `${wins(last)}–${last.length - wins(last)}`;
  const first = games.find((g) => g.mmr != null);
  let text = '';
  if (now && first && !loading) {
    const diff = Math.round(now) - Math.round(first.mmr), below = Math.round(peak.mmr) - Math.round(now);
    text = `MMR is ${whole(now)}, ${diff === 0 ? 'level with' : `${whole(Math.abs(diff))} ${diff > 0 ? 'above' : 'below'}`} the ${whole(first.mmr)} after placement. `
      + (range ? '' : below <= 0 ? 'That is a new peak. ' : `The peak was ${whole(peak.mmr)} on ${asDay(peak.t)}. `);
  } else if (now) text = `MMR is ${whole(now)}. `;
  $('summary').textContent = `${text}The last ${plural(last.length, 'game')} went ${record}.`;

  $('figs').replaceChildren(
    fig('Current MMR', now ? whole(now) : '–', peak && !loading ? `Peak ${whole(peak.mmr)} on ${asDay(peak.t)}` : loading ? 'Peak still loading' : 'No MMR until placement is done'),
    fig('Lowest MMR', low && !loading ? whole(low.mmr) : '–', low && !loading ? `On ${asDay(low.t)}` : loading ? 'Still loading' : ''),
    fig('Win rate', pct(winRate(sel)), `Last ${plural(last.length, 'game')}: ${pct(winRate(last))}`),
    ...(hasApm ? [fig('Average APM', mean(sel, 'apm') == null ? '–' : whole(mean(sel, 'apm')), mean(last, 'apm') == null ? '' : `Last ${plural(last.length, 'game')}: ${whole(mean(last, 'apm'))}`)] : []),
    fig('Games', whole(sel.length), `${plural(wins(sel), 'win')}, ${sel.length - wins(sel)} ${sel.length - wins(sel) === 1 ? 'loss' : 'losses'}`));

  const rows = trend(games, w).slice(-sel.length);
  // while loading, only the unbroken run of newest games: anything older has gaps
  const solid = rows.slice(rows.findLastIndex((g) => !g.loaded) + 1);
  $('mmr-note').textContent = loading ? `The latest ${plural(solid.length, 'game')} so far. The chart grows as older games load.` : 'Each step is one game, so busy days take more room.' + (!range || range >= games.length ? ' There is no MMR during the first games, which are placements.' : '');
  chart('c-mmr', solid, {series: [{key: 'mmr', color: ink}], fmt: whole, label: 'Line chart of MMR after each ranked game', H: 320, ticks: 5, peak: !loading, empty: loading ? 'MMR is loading. The newest games come first.' : 'No MMR yet: placement games are not finished.'});
  chart('c-win', rows, {series: [{key: 'win_all', color: ink}], fmt: pct, label: 'Line chart of rolling win rate', ref: 50});
  chart('c-win-m', rows, {series: matchups.map((m) => ({key: 'win_' + m.name, ...m})), fmt: pct, label: 'Line chart of rolling win rate by matchup', ref: 50});
  if (hasApm) {
    chart('c-apm', rows, {series: [{key: 'apm_all', color: ink}], fmt: whole, label: 'Line chart of rolling APM'});
    chart('c-apm-m', rows, {series: matchups.map((m) => ({key: 'apm_' + m.name, ...m})), fmt: whole, label: 'Line chart of rolling APM by matchup'});
  }

  $('matchup-note').textContent = `For the games chosen above. “Recent” is the latest ${w} games of each matchup.` + (counts.length > 1 ? ` Only games as ${RACES[race]}.` : '');
  const apmCol = (c) => hasApm ? [c] : [];
  table('t-matchups', [{key: 'name', name: 'Matchup', left: 1}, {key: 'games', name: 'Games'}, {key: 'won', name: 'Won'}, {key: 'lost', name: 'Lost'}, {key: 'rate', name: 'Win rate', fmt: pct}, {key: 'recent', name: 'Recent', fmt: pct},
    ...apmCol({key: 'apm', name: 'APM', fmt: whole}), {key: 'opp', name: 'Opponent MMR', fmt: whole}],
    matchups.map(({name}) => { const l = sel.filter((g) => g.matchup === name); return {name, games: l.length, won: wins(l), lost: l.length - wins(l), rate: winRate(l), recent: winRate(l.slice(-w)), apm: mean(l, 'apm'), opp: mean(l, 'oppMmr')}; }));
  table('t-recent', [{key: 'game', name: 'Game', left: 1}, {key: 't', name: 'Date', left: 1, fmt: asDay}, {key: 'matchup', name: 'Matchup', left: 1}, {key: 'win', name: 'Result', left: 1, fmt: (v) => v ? 'Win' : 'Loss'},
    {key: 'change', name: 'MMR change', fmt: signed}, {key: 'mmr', name: 'MMR', fmt: whole}, ...apmCol({key: 'apm', name: 'APM'}), {key: 'opponent', name: 'Opponent', left: 1}, {key: 'oppMmr', name: 'Their MMR', fmt: whole}, {key: 'map', name: 'Map', left: 1}], games.slice(-15).reverse());
}

function show() {
  const {player, rows, done, left, leftOut, ladder, historyDone, checkedAt, problem, retryAfter} = data;
  document.title = `${player.name} · Spawn More MMR`;
  $('name').textContent = player.name;
  $('dash').hidden = !rows.length;
  $('loading').hidden = done;
  if (!done) {
    const have = rows.filter((g) => g.loaded).length, total = Math.max(ladder?.games ?? 0, rows.length);
    $('loading-line').textContent = historyDone ? `Spawning stats: MMR for ${whole(have)} of ${whole(total)} games` : `Finding games: ${whole(rows.length)} so far`;
    $('bar').max = total || 1; $('bar').value = historyDone ? have : 0;
    const minutes = Math.ceil(left / 34);
    $('loading-note').textContent = problem ? `${problem} Trying again in ${retryAfter} seconds.`
      : historyDone && left > 20 ? `About ${plural(minutes, 'minute')} to go. ShieldBattery limits how fast this can be read, and it is only slow the first time. Win rates are ready now.` : '';
  }
  $('updated').textContent = [checkedAt && `Updated ${d3.timeFormat('%b %-d, %-I:%M %p')(new Date(checkedAt))}.`,
    leftOut && `Leaves out ${plural(leftOut, 'game')} from before ShieldBattery last reset MMR.`].filter(Boolean).join(' ');
  if (done && !rows.length) say(`${player.name} has no ranked 1v1 games yet.`);
  draw();
}

function say(text, bad = false) { $('message').textContent = text; if (bad) $('link').setAttribute('aria-invalid', 'true'); else $('link').removeAttribute('aria-invalid'); }
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
function clear() { data = null; $('dash').hidden = $('loading').hidden = true; document.title = 'Spawn More MMR'; }

async function load(id) {
  const mine = ++run;
  clear(); say('');
  $('page').dataset.state = 'player'; $('spawn').disabled = true;
  $('loading').hidden = false; $('loading-line').textContent = 'Finding games…'; $('loading-note').textContent = ''; $('bar').max = 1; $('bar').value = 0;
  for (let fails = 0; mine === run;) {
    let r = null;
    try { r = await (await fetch(`/api/player?id=${id}`)).json(); } catch {}
    if (mine !== run) return;
    if (r?.rows) { fails = 0; data = r; $('spawn').disabled = false; show(); if (r.done) return; await wait(r.retryAfter || 0.2); continue; }
    if (r?.error === 'busy') { $('loading-note').textContent = 'Many people are loading games right now. This starts as soon as there is room.'; await wait(r.retryAfter); continue; }
    if (r?.error === 'not_found' || r?.error === 'bad_link' || ++fails >= 3) {
      $('spawn').disabled = false; $('loading').hidden = true; if (!data) $('page').dataset.state = 'empty';
      return say(r?.error === 'not_found' ? 'ShieldBattery has no player with that link.' : r?.error === 'bad_link' ? BAD : 'The games could not be loaded. Try again in a minute.', true);
    }
    await wait(3);
  }
}

const BAD = 'That link didn’t hatch. Paste a ShieldBattery profile link, like https://shieldbattery.net/users/123/name';
const idFrom = (s) => /^(?:https?:\/\/)?(?:www\.)?shieldbattery\.net\/users\/0*([1-9]\d{0,8})(?:[/?#].*)?$/i.exec(s.trim())?.[1];
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = idFrom($('link').value);
  if (!id) { say(BAD, true); return $('link').focus(); }
  if (new URLSearchParams(location.search).get('player') !== id) history.pushState(null, '', `/?player=${id}`);
  load(id);
});
$('link').addEventListener('input', () => say(''));
for (const k of ['race', 'range', 'window']) $(k).addEventListener('change', (e) => {
  choice[k] = k === 'race' ? e.target.value : Number(e.target.value);
  try { localStorage.setItem('choice', JSON.stringify(choice)); } catch {}
  draw();
});
function route() {
  const id = new URLSearchParams(location.search).get('player');
  if (id) { $('link').value = `https://shieldbattery.net/users/${id}`; return load(id); }
  run++; clear(); say(''); $('link').value = ''; $('spawn').disabled = false; $('page').dataset.state = 'empty';
}
addEventListener('popstate', route);
let width = 0;
new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w !== width) { width = w; draw(); } }).observe($('page'));
route();
