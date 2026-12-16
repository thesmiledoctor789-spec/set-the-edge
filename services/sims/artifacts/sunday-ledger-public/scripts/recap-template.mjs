// Sunday Ledger recap card templates. Self-contained HTML (no network): inline CSS, data-URI logos/mark.
// Contract:
//   renderRecap(data, kind, width, height, page = 1) -> HTML string for one card page.
//   recapPages(data, kind, width, height) -> number of pages needed so no row is ever cropped.
//   kinds: 'games' | 'starters' (shown as "Player props") | 'tds' | 'backups' | 'week' | 'season'. One 1080x1350 page each.
//   RECAP_KINDS is the complete, ordered set; recapKinds(data) is the part of it a given week gets.
import { fontFaces } from './card-theme.mjs'; // the site fonts travel with the card, so it never falls back to system fonts

const FOOT = "Past results don't guarantee future results. 21+.";
const GAMES_NOTE = 'Published picks only; 2026 Week 8 excluded. Missing ATS/O-U prices assume -110; missing winner prices use estimated market moneylines. Winners risk Strong 2u / Lean 1u / Close 0.5u.';
export const RECAP_KINDS = ['games', 'starters', 'tds', 'backups', 'week', 'season'];
// The cards a week actually gets. Backup props stopped being picked after 2026 Week 12, so the
// backup card is made only for a week that has backup plays; the top 10 TDs card only for a week
// that has TD plays (from 2026 Week 13). Keep in step with recap.cards() in src/recap.py.
export const recapKinds = (data) => RECAP_KINDS.filter((kind) =>
  kind === 'backups' ? (data.prop_rows ?? []).some((p) => p.role === 'Backup')
    : kind === 'tds' ? (data.td_rows ?? []).length > 0 : true);
const SCOPE = { thursday: 'Thursday', sunday: 'Sunday', monday: 'Monday', week: 'Full week' };

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nz = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const rec = (t) => (t ? `${nz(t.w)}-${nz(t.l)}${t.p ? `-${t.p}` : ''}` : '—');
const recP = (t) => (t ? `${nz(t.w)}-${nz(t.l)}-${nz(t.p)}` : '—');
const NOPRICE = 'unavailable';
const units = (u) => (typeof u === 'number' ? `${u >= 0 ? '+' : ''}${u.toFixed(2)}u` : NOPRICE);
const roi = (r) => (typeof r === 'number' ? `${r >= 0 ? '+' : ''}${(r * 100).toFixed(1)}%` : NOPRICE);
const decided = (t) => !!t && nz(t.w) + nz(t.l) + nz(t.p) > 0;
const hit = (t) => (t && nz(t.w) + nz(t.l) ? `${((nz(t.w) / (nz(t.w) + nz(t.l))) * 100).toFixed(1)}%` : 'pending');
const gUnits = (t) => (decided(t) ? units(t.units) : 'pending');
const gRoi = (t) => (decided(t) ? roi(t.roi) : 'pending');
const recD = (t) => (decided(t) ? recP(t) : 'pending');
const hr = (s) => (!decided(s) ? 'pending' : typeof s.hit_rate === 'number' ? `${(s.hit_rate <= 1 ? s.hit_rate * 100 : s.hit_rate).toFixed(1)}%` : hit(s));
const price = (p) => (typeof p === 'number' ? (p > 0 ? `+${Math.round(p)}` : `${Math.round(p)}`) : '—');
// 'v' = void: the player did not play, so the prop is no action (shown, never counted).
const resCls = (r) => { const x = String(r ?? '').toLowerCase(); return x.startsWith('w') ? 'w' : x.startsWith('l') ? 'l' : x === 'v' || x === 'void' ? 'v' : x.startsWith('p') && x !== 'pending' ? 'p' : 'n'; };
const resTxt = (r) => ({ w: 'W', l: 'L', p: 'P', v: 'V', n: '·' }[resCls(r)]);
const isLock = (t) => String(t ?? '').toLowerCase().startsWith('lock');

function layout(width, height) {
  const s = width / 1080;
  const portrait = height > width * 1.1;
  const head = 250 * s, totals = 150 * s, foot = 150 * s;
  const body = height - head - totals - foot;
  return { s, portrait, body };
}
function capacity(kind) {
  // A full NFL week is at most 16 games and at most 10 props per role: one page each.
  if (kind === 'games') return 16;
  if (kind === 'starters' || kind === 'backups' || kind === 'tds') return 10;
  return Infinity;
}
export function recapPages(data, kind) {
  const n = kind === 'games' ? (data.games ?? []).length : 0;
  const c = capacity(kind);
  return Number.isFinite(c) ? Math.max(1, Math.ceil(n / c)) : 1;
}

function shortTime(v) {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT';
}

function css(width, height) {
  const s = width / 1080;
  const px = (v) => `${(v * s).toFixed(1)}px`;
  return `*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${width}px;height:${height}px;overflow:hidden}
body{background:#f1ecdf;color:#18363a;font-family:'DM Sans','Helvetica Neue',sans-serif;position:relative}
body:before{content:"";position:absolute;inset:0;background:radial-gradient(circle at 92% 6%,rgba(200,100,59,.14),transparent 34%),repeating-linear-gradient(0deg,transparent 0 ${px(73)},rgba(30,58,47,.05) ${px(73)} ${px(74)});pointer-events:none}
.card{position:absolute;inset:${px(36)};display:flex;flex-direction:column;border:${px(2)} solid #1e3a2f;border-radius:${px(26)};overflow:hidden;background:rgba(251,250,243,.72)}
.hd{background:#1e3a2f;color:#f4efe2;padding:${px(34)} ${px(42)} ${px(30)};display:flex;justify-content:space-between;align-items:flex-end;gap:${px(20)};position:relative}
.hd:after{content:"";position:absolute;left:0;right:0;bottom:0;height:${px(7)};background:#c8643b}
.kick{font:500 ${px(19)}/1 'DM Mono',Menlo,monospace;letter-spacing:.14em;text-transform:uppercase;color:#e3a57f}
.ttl{font:600 ${px(70)}/.95 'Newsreader',Georgia,serif;letter-spacing:-.02em;margin-top:${px(12)}}
.meta{text-align:right;font:500 ${px(18)}/1.5 'DM Mono',Menlo,monospace;color:#c6d6cc}
.meta b{display:block;color:#f4efe2;font-size:${px(24)}}
.tot{display:flex;gap:${px(14)};padding:${px(24)} ${px(42)} ${px(10)}}
.t{flex:1;border:${px(1.5)} solid #cdd6c6;border-radius:${px(16)};padding:${px(14)} ${px(18)};background:#fbfaf3}
.t .k{font:500 ${px(15)}/1 'DM Mono',Menlo,monospace;letter-spacing:.1em;text-transform:uppercase;color:#627b79}
.t .v{font:600 ${px(46)}/1.05 'Newsreader',Georgia,serif;color:#1e3a2f;margin-top:${px(6)}}
.t .x{font:400 ${px(16)}/1.2 'DM Mono',Menlo,monospace;color:#627b79;margin-top:${px(4)}}
.bd{flex:1;padding:${px(12)} ${px(42)};min-height:0}
.grid{display:flex;flex-direction:column}
.g{height:${px(44)};width:100%;display:flex;align-items:center;gap:${px(10)};border-bottom:${px(1.5)} solid #dbe1d3;padding:0 ${px(4)}}
.g img{width:${px(34)};height:${px(34)};object-fit:contain}
.g .sc{font:600 ${px(25)}/1 'DM Mono',Menlo,monospace;color:#18363a;min-width:${px(92)}}
.g .tm{font:600 ${px(17)}/1.1 'DM Sans',sans-serif;color:#18363a;width:${px(46)}}
.g .ch{margin-left:auto;display:flex;gap:${px(5)}}
.c{width:${px(36)};height:${px(36)};border-radius:${px(9)};display:flex;flex-direction:column;align-items:center;justify-content:center;font:600 ${px(15)}/1 'DM Mono',Menlo,monospace}
.c small{font-size:${px(8.5)};letter-spacing:.06em;opacity:.8;margin-top:${px(2)}}
.c.w{background:#1e3a2f;color:#f4efe2}.c.l{background:#c8643b;color:#fbf5ee}.c.p{background:#d9ddcf;color:#18363a}.c.n{background:transparent;color:#8a9b98;border:${px(1.5)} dashed #bfc8b9}
.tier{font:500 ${px(11)}/1 'DM Mono',Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;padding:${px(4)} ${px(7)};border-radius:99px;background:#e6ebdf;color:#1e3a2f}
.tier.lk{background:#1e3a2f;color:#f4efe2}
.row{display:flex;align-items:center;gap:${px(14)};height:${px(56)};border-bottom:${px(1.5)} solid #dbe1d3;font:500 ${px(21)}/1 'DM Mono',Menlo,monospace}
.row .n{flex:1;font:600 ${px(25)}/1 'DM Sans',sans-serif}
.row .m{color:#627b79;width:${px(170)}}
.seg{display:grid;grid-template-columns:1.2fr .9fr .8fr 1.1fr 1.1fr;align-items:center;height:${px(50)};border-bottom:${px(1.5)} solid #dbe1d3;font:500 ${px(20)}/1 'DM Mono',Menlo,monospace}
.seg.h{height:${px(34)};font-size:${px(13)};letter-spacing:.1em;text-transform:uppercase;color:#627b79}
.seg .l{font:600 ${px(22)}/1 'DM Sans',sans-serif}
.two{display:grid;grid-template-columns:1fr 1fr;gap:${px(14)};margin-top:${px(16)}}
.box{border-radius:${px(16)};padding:${px(16)} ${px(18)};border:${px(1.5)} solid #cdd6c6}
.box.hit{background:#e5ece2}.box.miss{background:#f6e7dc;border-color:#e6c6b2}
.box .k{font:500 ${px(14)}/1 'DM Mono',Menlo,monospace;letter-spacing:.1em;text-transform:uppercase;color:#627b79;margin-bottom:${px(8)}}
.box li{list-style:none;font:500 ${px(20)}/1.45 'DM Sans',sans-serif}
.box li span{font-family:'DM Mono',Menlo,monospace;color:#627b79;float:right}
.hd,.tot,.note,.ft{flex-shrink:0}
.note{font:400 ${px(16)}/1.35 'DM Sans',sans-serif;color:#46605d;padding:${px(16)} ${px(42)} ${px(16)}}
.ft{display:flex;align-items:center;justify-content:space-between;gap:${px(16)};padding:${px(16)} ${px(42)} ${px(22)};border-top:${px(1.5)} solid #cdd6c6}
.ft .d{font:500 ${px(16)}/1.3 'DM Mono',Menlo,monospace;color:#46605d}
.ft .b{display:flex;align-items:center;gap:${px(10)};font:600 ${px(26)}/1 'Newsreader',Georgia,serif;color:#1e3a2f}
.ft img{width:${px(44)};height:${px(44)}}
.pg{font:500 ${px(15)}/1 'DM Mono',Menlo,monospace;color:#c8643b;margin-left:${px(12)}}
.empty{padding:${px(40)} 0;text-align:center;font:500 ${px(24)}/1.4 'Newsreader',Georgia,serif;color:#627b79}
.pend{color:#c8643b}
.gr{height:${px(46)};display:grid;grid-template-columns:${px(250)} 1fr 1fr 1fr;align-items:center;gap:${px(8)};border-bottom:${px(1.5)} solid #dbe1d3}
.gr.h{height:${px(30)};font:500 ${px(13)}/1 'DM Mono',Menlo,monospace;letter-spacing:.1em;text-transform:uppercase;color:#627b79}
.gr .mt{display:flex;align-items:center;gap:${px(6)};font:600 ${px(19)}/1 'DM Mono',Menlo,monospace;color:#18363a}
.gr .mt img{width:${px(30)};height:${px(30)};object-fit:contain}
.gr .mt .fs{font-size:${px(15)};color:#627b79;margin:0 ${px(2)}}
.pk{display:flex;align-items:center;gap:${px(7)};font:600 ${px(18)}/1 'DM Sans',sans-serif;color:#18363a;min-width:0}
.pk span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.r{flex:0 0 auto;width:${px(28)};height:${px(28)};border-radius:${px(7)};display:flex;align-items:center;justify-content:center;font:600 ${px(15)}/1 'DM Mono',Menlo,monospace}
.r.w{background:#1e3a2f;color:#f4efe2}.r.l{background:#c8643b;color:#fbf5ee}.r.p,.r.v{background:#d9ddcf;color:#18363a}.r.n{background:transparent;color:#8a9b98;border:${px(1.5)} dashed #bfc8b9}
.pr{height:${px(70)};display:grid;grid-template-columns:${px(44)} 1.5fr 1.4fr ${px(90)} ${px(40)};align-items:center;gap:${px(12)};border-bottom:${px(1.5)} solid #dbe1d3}
.pr img{width:${px(40)};height:${px(40)};object-fit:contain}
.pr .n{font:600 ${px(24)}/1.1 'DM Sans',sans-serif}
.pr .n small{display:block;font:500 ${px(13)}/1 'DM Mono',Menlo,monospace;color:#627b79;margin-top:${px(5)};letter-spacing:.06em}
.pr .b{font:600 ${px(21)}/1.1 'DM Sans',sans-serif}
.pr .b small{display:block;font:500 ${px(13)}/1 'DM Mono',Menlo,monospace;color:#627b79;margin-top:${px(5)};letter-spacing:.06em}
.pr .o{font:500 ${px(19)}/1 'DM Mono',Menlo,monospace;color:#46605d;text-align:right}
.pr .r{width:${px(38)};height:${px(38)};font-size:${px(19)}}
.sm{display:grid;grid-template-columns:1.25fr 1fr .8fr 1fr 1fr;align-items:center;height:${px(108)};border-bottom:${px(1.5)} solid #dbe1d3;font:500 ${px(24)}/1 'DM Mono',Menlo,monospace}
.sm.h{height:${px(38)};font-size:${px(13)};letter-spacing:.1em;text-transform:uppercase;color:#627b79}
.sm .l{font:600 ${px(36)}/1 'Newsreader',Georgia,serif}
.sm .l small{display:block;font:500 ${px(13)}/1 'DM Mono',Menlo,monospace;color:#627b79;letter-spacing:.08em;margin-top:${px(6)};text-transform:uppercase}
.sm .pos{color:#1e3a2f}.sm .neg{color:#c8643b}
.sm.tl{border-bottom:none;border-top:${px(3)} solid #1e3a2f;background:#e5ece2;margin-top:${px(4)}}`;
}

function shell(data, width, height, { kicker, title, totals, body, note, page, pages }) {
  const scope = SCOPE[data.scope] ?? data.scope ?? '';
  const pg = pages > 1 ? `<span class="pg">${page}/${pages}</span>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${fontFaces(data.fonts)}${css(width, height)}</style></head><body>
<div class="card">
<div class="hd"><div><div class="kick">${esc(kicker)}${pg}</div><div class="ttl">${esc(title)}</div></div>
<div class="meta"><b>${esc(data.season)} · Week ${esc(data.week)}</b>${esc(scope)}${data.as_of ? `<br>as of ${esc(shortTime(data.as_of))}` : ''}${data.pending ? `<br><span class="pend">${esc(data.pending)} pending</span>` : ''}</div></div>
<div class="tot">${totals}</div>
<div class="bd">${body}</div>
${note ? `<div class="note">${esc(note)}</div>` : ''}
<div class="ft"><div class="d">${esc(FOOT)}</div><div class="b">${data.mark ? `<img src="${esc(data.mark)}" alt="">` : ''}Sunday Ledger</div></div>
</div></body></html>`;
}
const tile = (k, v, x) => `<div class="t"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="x">${esc(x ?? '')}</div></div>`;

const STAT = { passing_yards: 'Pass yds', passing_attempts: 'Pass att', completions: 'Completions', passing_tds: 'Pass TDs', interceptions: 'INTs',
  rushing_yards: 'Rush yds', rushing_attempts: 'Rush att', receiving_yards: 'Rec yds', receptions: 'Receptions',
  rush_rec_yards: 'Rush+rec yds', pass_rush_yards: 'Pass+rush yds' };
const statTxt = (v) => STAT[String(v)] ?? String(v ?? '').replace(/_/g, ' ');
const short = (v) => String(v ?? '').replace(/^Over /, 'O ').replace(/^Under /, 'U ');
const resBox = (r) => `<div class="r ${resCls(r)}">${resTxt(r)}</div>`;
const signCls = (u) => (typeof u === 'number' ? (u >= 0 ? 'pos' : 'neg') : '');

function gamesCard(data, w, h) {
  const all = (data.games ?? []).slice(0, capacity('games'));
  const logo = (t) => (data.logos?.[t] ? `<img src="${esc(data.logos[t])}" alt="">` : '');
  const t = data.totals ?? {};
  const cell = (pick, result) => `<div class="pk">${resBox(result)}<span>${esc(short(pick?.pick ?? '—'))}</span></div>`;
  const body = all.length ? `<div class="gr h"><span>Final</span><span>Spread</span><span>Total</span><span>Winner</span></div>
${all.map((g) => `<div class="gr"><div class="mt">${logo(g.away_team)}${esc(g.away_score ?? '–')}<span class="fs">@</span>${esc(g.home_score ?? '–')}${logo(g.home_team)}</div>
${cell(g.picks?.spread, g.ats_result)}${cell(g.picks?.total, g.ou_result)}${cell(g.picks?.winner, g.winner_result)}</div>`).join('')}` : '<div class="empty">No published games this week yet.</div>';
  return shell(data, w, h, {
    kicker: 'Every pick graded', title: 'The slate, settled', page: 1, pages: 1, body,
    note: 'Every pick published before kickoff, graded at its published line.',
    totals: tile('Spread', recD(t.ats), hit(t.ats)) + tile('Total', recD(t.ou), hit(t.ou)) + tile('Winner', recD(t.winners), hit(t.winners)),
  });
}

const seasonRow = (data, key) => (data.season_ledger?.rows ?? []).find((r) => r.key === key);
const seasonTile = (data, key) => {
  const t = seasonRow(data, key);
  return tile(`${data.season} so far`, recD(t), decided(t) ? `${units(t.units)} · ${roi(t.roi)} ROI` : 'no graded plays yet');
};
const weekTiles = (all) => {
  const tally = all.reduce((a, p) => { const c = resCls(p.result); if (c in a) a[c]++; return a; }, { w: 0, l: 0, p: 0 });
  const u = all.reduce((a, p) => (typeof p.units === 'number' ? a + p.units : a), 0);
  const settled = all.some((p) => typeof p.units === 'number');
  return tile('This week', decided(tally) ? recP(tally) : 'pending', hit(tally)) + tile('Units', settled ? units(u) : 'pending', 'flat 1u each');
};

function propsListCard(data, w, h, role) {
  const all = (data.prop_rows ?? []).filter((p) => p.role === role).slice(0, capacity('starters'));
  const starter = role === 'Starter';
  const logo = (t) => (data.logos?.[t] ? `<img src="${esc(data.logos[t])}" alt="">` : '<span></span>');
  const body = all.length ? all.map((p) => `<div class="pr">${logo(p.team)}<div class="n">${esc(p.player_name)}<small>${esc(p.team ?? '')}${p.opponent ? ` vs ${esc(p.opponent)}` : ''}</small></div>
<div class="b">${esc(statTxt(p.stat))} ${esc(String(p.side ?? '').toLowerCase() === 'under' ? 'U' : 'O')} ${esc(p.line ?? '')}</div><div class="o">${price(p.price)}</div>${resBox(p.result)}</div>`).join('')
    : `<div class="empty">No ${starter ? 'player' : 'backup'} props were published this week.</div>`;
  return shell(data, w, h, {
    kicker: starter ? 'Official props · top 10' : 'Official props · backups', title: starter ? 'Player props' : 'Backup props', page: 1, pages: 1, body,
    note: 'Official props published before kickoff, graded at the published line and price. V = void: the player did not play.',
    totals: weekTiles(all) + (starter ? seasonTile(data, 'props') : tile('Props', String(all.length), 'published')),
  });
}

function tdsCard(data, w, h) {
  const all = (data.td_rows ?? []).slice(0, capacity('tds'));
  const logo = (t) => (data.logos?.[t] ? `<img src="${esc(data.logos[t])}" alt="">` : '<span></span>');
  const sim = (v) => (typeof v === 'number' ? `sim ${(v * 100).toFixed(0)}%` : '');
  const body = all.length ? all.map((p) => `<div class="pr">${logo(p.team)}<div class="n">${esc(p.player_name)}<small>${esc(p.team ?? '')}${p.opponent ? ` vs ${esc(p.opponent)}` : ''}</small></div>
<div class="b">Anytime TD<small>${esc(sim(p.probability))}</small></div><div class="o">${price(p.price)}</div>${resBox(p.result)}</div>`).join('')
    : '<div class="empty">No TD plays were published this week.</div>';
  return shell(data, w, h, {
    kicker: 'Official TDs · top 10', title: 'Top 10 TDs', page: 1, pages: 1, body,
    note: 'Anytime TD plays published before kickoff, graded at the published price. V = void: the player did not play.',
    totals: weekTiles(all) + seasonTile(data, 'tds'),
  });
}

function summaryCard(data, w, h, which) {
  const season = which === 'season';
  const led = (season ? data.season_ledger : data.ledger) ?? { rows: [], total: {} };
  const used = (s) => nz(s?.w) + nz(s?.l) + nz(s?.p) + nz(s?.pending) > 0;
  // Player props first; Top 10 TDs only once there are any (2026 Week 13 on); backup props are not graded here.
  const rows = (led.rows ?? []).filter((r) => r.key !== 'tds' || used(r));
  const row = (key) => (led.rows ?? []).find((r) => r.key === key);
  const games = ['ats', 'winners', 'ou'].map(row).reduce((a, s) => ({ w: a.w + nz(s?.w), l: a.l + nz(s?.l), p: a.p + nz(s?.p) }), { w: 0, l: 0, p: 0 });
  const total = led.total ?? {};
  const line = (label, sub, s, cls = '') => `<div class="sm${cls}"><span class="l">${label}<small>${sub}</small></span><span>${recD(s)}</span><span>${hit(s)}</span><span class="${decided(s) ? signCls(s?.units) : ''}">${gUnits(s)}</span><span>${gRoi(s)}</span></div>`;
  const body = `<div class="sm h"><span>Market</span><span>W-L-P</span><span>Hit</span><span>Units</span><span>ROI</span></div>
${rows.map((r) => line(esc(r.label), esc(r.sub), r)).join('')}${line('Total', 'every market', total, ' tl')}`;
  const props = row('props'), tds = row('tds');
  return shell(data, w, h, {
    kicker: season ? 'Season to date' : 'Week in review', title: season ? `${esc(data.season)} so far` : `Week ${esc(data.week)} report card`, page: 1, pages: 1, body,
    note: (season ? 'Official weeks only; 2026 Week 8 excluded. ' : '') + 'Picks graded at the published line. Missing spread and total prices assume -110; missing winner prices use the market moneyline.',
    totals: tile('Player props', recD(props), decided(props) ? units(props.units) : 'pending')
      + (used(tds) ? tile('Top 10 TDs', recD(tds), decided(tds) ? units(tds.units) : 'pending') : '')
      + tile('Game picks', recD(games), hit(games)),
  });
}

export function renderRecap(data, kind, width = 1080, height = 1350) {
  if (kind === 'games') return gamesCard(data, width, height);
  if (kind === 'starters') return propsListCard(data, width, height, 'Starter');
  if (kind === 'tds') return tdsCard(data, width, height);
  if (kind === 'backups') return propsListCard(data, width, height, 'Backup');
  if (kind === 'week') return summaryCard(data, width, height, 'week');
  if (kind === 'season') return summaryCard(data, width, height, 'season');
  throw new Error(`renderRecap: unknown kind ${kind}`);
}

export default renderRecap;
