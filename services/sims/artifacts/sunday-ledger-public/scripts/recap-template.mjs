// Sunday Ledger recap card templates. Self-contained HTML (no network): inline CSS, data-URI logos/mark.
// Contract:
//   renderRecap(data, kind, width, height, page = 1) -> HTML string for one card page.
//   recapPages(data, kind, width, height) -> number of pages needed so no row is ever cropped.
//   kinds: 'games' | 'props' | 'td' | 'season'. Render each page 1..recapPages() at width x height.
//   'games' and 'td' paginate; 'props' and 'season' are always 1 page (fixed segments).

const FOOT = "Past results don't guarantee future results. 21+.";
const GAMES_NOTE = 'Published picks only; 2026 Week 8 excluded. Missing ATS/O-U prices assume -110; missing winner prices use estimated market moneylines. Winners risk Strong 2u / Lean 1u / Close 0.5u.';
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
const resCls = (r) => { const x = String(r ?? '').toLowerCase(); return x.startsWith('w') ? 'w' : x.startsWith('l') ? 'l' : x.startsWith('p') && x !== 'pending' ? 'p' : 'n'; };
const resTxt = (r) => ({ w: 'W', l: 'L', p: 'P', n: '·' }[resCls(r)]);
const isLock = (t) => String(t ?? '').toLowerCase().startsWith('lock');

function layout(width, height) {
  const s = width / 1080;
  const portrait = height > width * 1.1;
  const head = 250 * s, totals = 150 * s, foot = 150 * s;
  const body = height - head - totals - foot;
  return { s, portrait, body };
}
function capacity(kind, width, height) {
  const { s, body } = layout(width, height);
  if (kind === 'games') return 12;
  if (kind === 'td') return 9;
  return Infinity;
}
export function recapPages(data, kind, width = 1080, height = 1350) {
  const n = kind === 'games' ? (data.games ?? []).length : kind === 'td' ? (data.td_picks ?? []).length : 0;
  const c = capacity(kind, width, height);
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
.pend{color:#c8643b}`;
}

function shell(data, width, height, { kicker, title, totals, body, note, page, pages }) {
  const scope = SCOPE[data.scope] ?? data.scope ?? '';
  const pg = pages > 1 ? `<span class="pg">${page}/${pages}</span>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css(width, height)}</style></head><body>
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

function gamesCard(data, w, h, page) {
  const all = data.games ?? [], cap = capacity('games', w, h), pages = recapPages(data, 'games', w, h);
  const slice = all.slice((page - 1) * cap, page * cap);
  const logo = (t) => (data.logos?.[t] ? `<img src="${esc(data.logos[t])}" alt="">` : '');
  const t = data.totals ?? {};
  const chip = (r, k) => `<div class="c ${resCls(r)}">${resTxt(r)}<small>${k}</small></div>`;
  const body = slice.length ? `<div class="grid">${slice.map((g) => `<div class="g">${logo(g.away_team)}<span class="tm">${esc(g.away_team)}</span><span class="sc">${esc(g.away_score ?? '–')}-${esc(g.home_score ?? '–')}</span><span class="tm">${esc(g.home_team)}</span>${logo(g.home_team)}
<div class="ch">${chip(g.winner_result, 'WIN')}${chip(g.ats_result, 'ATS')}${chip(g.ou_result, 'O/U')}</div></div>`).join('')}</div>` : '<div class="empty">No published games in this scope yet.</div>';
  return shell(data, w, h, {
    kicker: 'Every game graded', title: 'The slate, settled', page, pages, note: GAMES_NOTE, body,
    totals: tile('Winners W-L', rec(t.winners), t.winners ? hit(t.winners) : '') + tile('ATS W-L-P', recD(t.ats), hit(t.ats)) + tile('O/U W-L-P', recD(t.ou), hit(t.ou)),
  });
}

function propsCard(data, w, h) {
  const t = data.totals?.props, segs = data.segments ?? [];
  const dsegs = segs.filter((s) => nz(s.w) + nz(s.l) > 0);
  const rate = (s) => nz(s.w) / (nz(s.w) + nz(s.l));
  const best = [...dsegs].sort((a, b) => rate(b) - rate(a)).slice(0, 3);
  const worst = [...dsegs].sort((a, b) => rate(a) - rate(b)).slice(0, 3);
  const li = (s) => `<li>${esc(s.label)}<span>${rec(s)} · ${hr(s)}</span></li>`;
  const body = segs.length ? `<div class="seg h"><span>Segment</span><span>W-L-P</span><span>Hit</span><span>Units</span><span>ROI</span></div>
${segs.map((s) => `<div class="seg"><span class="l">${esc(s.label)}</span><span>${recD(s)}</span><span>${hr(s)}</span><span>${gUnits(s)}</span><span>${gRoi(s)}</span></div>`).join('')}
<div class="two"><div class="box hit"><div class="k">Where we hit</div><ul>${best.length ? best.map(li).join('') : '<li>Pending: no graded results yet</li>'}</ul></div>
<div class="box miss"><div class="k">Where we missed</div><ul>${worst.length ? worst.map(li).join('') : '<li>Pending: no graded results yet</li>'}</ul></div></div>` : '<div class="empty">No published props in this scope.</div>';
  return shell(data, w, h, {
    kicker: 'Props report', title: 'Player props, honestly', page: 1, pages: 1, body,
    note: 'Same fixed segments every week: Starters vs Backups, Overs vs Unders, receiving, rushing, passing, TDs.',
    totals: tile('Props W-L-P', recD(t), decided(t) ? `hit ${hit(t)}` : `${nz(t?.pending) || ''} awaiting player finals`.trim()) + tile('Units', gUnits(t), 'flat staking') + tile('ROI', gRoi(t), 'on risk'),
  });
}

function tdCard(data, w, h, page) {
  const all = data.td_picks ?? [], cap = capacity('td', w, h), pages = recapPages(data, 'td', w, h);
  const slice = all.slice((page - 1) * cap, page * cap);
  const lbl = (s) => ({ first_td: 'First TD', anytime_td: 'Anytime TD', last_td: 'Last TD', two_plus_td: '2+ TD' }[String(s).toLowerCase()] ?? String(s).replace(/_/g, ' '));
  const tally = all.reduce((a, p) => { const c = resCls(p.result); if (c in a) a[c]++; return a; }, { w: 0, l: 0, p: 0 });
  const body = slice.length ? slice.map((p) => `<div class="row"><span class="n">${esc(p.player_name)}</span><span class="m">${esc(lbl(p.stat))}</span><span style="width:${(110 * w / 1080).toFixed(0)}px">${price(p.price)}</span><div class="c ${resCls(p.result)}">${resTxt(p.result)}</div></div>`).join('') : '<div class="empty">No published TD lottos in this scope.</div>';
  return shell(data, w, h, {
    kicker: 'TD lottos', title: 'Long shots, logged', page, pages, body,
    note: 'First, anytime and last TD picks at the last price published before kickoff.',
    totals: (all.length ? tile('TD picks', String(all.length), 'published') + tile('Hits', decided(tally) ? rec(tally) : 'pending', hit(tally)) + tile('Units', decided(tally) ? units(data.totals?.td?.units) : 'pending', decided(tally) ? roi(data.totals?.td?.roi) : '') : tile('TD picks', 'none', 'no published TD lottos')),
  });
}

function seasonCard(data, w, h) {
  const t = data.season_totals ?? {};
  const rows = [['Winners', t.winners], ['ATS', t.ats], ['O/U', t.ou], ['Props', t.props]];
  const body = `<div class="seg h"><span>Market</span><span>W-L-P</span><span>Hit</span><span>Units</span><span>ROI</span></div>
${rows.map(([k, s]) => `<div class="seg" style="height:${(86 * w / 1080).toFixed(0)}px"><span class="l" style="font-size:${(34 * w / 1080).toFixed(0)}px;font-family:Newsreader,Georgia,serif">${k}</span><span>${recD(s)}</span><span>${hit(s)}</span><span>${gUnits(s)}</span><span>${gRoi(s)}</span></div>`).join('')}`;
  return shell(data, w, h, {
    kicker: 'Season to date', title: `${esc(data.season)} so far`, page: 1, pages: 1, body,
    note: GAMES_NOTE + ' ATS/O-U risk 1u; props use retained prices.',
    totals: tile('ATS', recD(t.ats), `ROI ${gRoi(t.ats)}`) + tile('O/U', recD(t.ou), `ROI ${gRoi(t.ou)}`) + tile('Props', recD(t.props), `ROI ${gRoi(t.props)}`),
  });
}

export function renderRecap(data, kind, width = 1080, height = 1350, page = 1) {
  const p = Math.min(Math.max(1, page), recapPages(data, kind, width, height));
  if (kind === 'games') return gamesCard(data, width, height, p);
  if (kind === 'props') return propsCard(data, width, height);
  if (kind === 'td') return tdCard(data, width, height, p);
  if (kind === 'season') return seasonCard(data, width, height);
  throw new Error(`renderRecap: unknown kind ${kind}`);
}

export default renderRecap;
