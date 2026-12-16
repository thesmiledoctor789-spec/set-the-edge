// Sunday Ledger game card graphic. Self-contained HTML (no network) that mirrors the public site's
// game card: kickoff, teams with projected scores, and the three model picks with value and tags.
// Contract: renderGameCard(data, width = 1200) -> HTML string. data = { game, logos, fonts, mark, theme }.
//   theme (optional, from src/game_theme.py) gives holiday and primetime games their own look; see card-theme.mjs.
//   game is a public game payload (official.picks, summary, status, kickoff, home_team, away_team).

import { themeKit, fontFaces } from './card-theme.mjs';

const TEAM_COLORS = {
  ARI: '#97233F', ATL: '#A71930', BAL: '#241773', BUF: '#00338D', CAR: '#0085CA', CHI: '#0B162A', CIN: '#FB4F14', CLE: '#311D00',
  DAL: '#003594', DEN: '#FB4F14', DET: '#0076B6', GB: '#203731', HOU: '#03202F', IND: '#002C5F', JAX: '#006778', KC: '#E31837',
  LA: '#003594', LAC: '#0080C6', LAR: '#003594', LV: '#000000', MIA: '#008E97', MIN: '#4F2683', NE: '#002244', NO: '#D3BC8D',
  NYG: '#0B2265', NYJ: '#125740', PHI: '#004C54', PIT: '#FFB612', SF: '#AA0000', SEA: '#002244',
  TB: '#D50A0A', TEN: '#0C2340', WAS: '#5A1414', WSH: '#5A1414',
};
const TAG = {
  close: { label: 'Close', bg: 'var(--none-bg)', fg: 'var(--none-fg)', dot: 'var(--none-dot)' },
  lean: { label: 'Lean', bg: 'var(--some-bg)', fg: 'var(--some-fg)', dot: 'var(--some-dot)' },
  strong: { label: 'Strong', bg: 'var(--good-bg)', fg: 'var(--good-fg)', dot: 'var(--good-dot)' },
};
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const one = (v) => (num(v) === null ? '—' : num(v).toFixed(1));
const signed = (x) => (Math.abs(x) < 0.05 ? 'PK' : `${x > 0 ? '+' : ''}${x.toFixed(1)}`);

function kickoff(v) {
  const d = new Date(v);
  if (!v || Number.isNaN(d.getTime())) return 'Kickoff TBD';
  return d.toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT';
}

/** Same plain-words comparison as the site (lib/official.ts compareText). */
function compare(market, p) {
  if (market === 'winner') {
    const pct = (v) => (num(v) === null ? 'unavailable' : `${Math.round(num(v) * 100)}%`);
    const source = num(p.market) === null ? ' (unavailable)' : p.probability_source === 'Spread-implied estimate' ? ' (spread-implied estimate)' : ' (de-vigged)';
    return `Model ${pct(p.model)} · Market ${pct(p.market)}${source}`;
  }
  const team = String(p.pick ?? '').split(' ')[0];
  const fmt = (x) => (num(x) === null ? '—' : market === 'total' ? num(x).toFixed(1) : `${team} ${signed(num(x))}`);
  const value = num(p.value);
  const val = value === null ? null : value < 0 ? `${Math.abs(value).toFixed(1)} pts against the published pick` : `${value.toFixed(1)} pts of value${p.tag === 'close' ? ' · close, no lean' : ''}`;
  return [`Model ${p.model_label ?? fmt(p.model)}`, `Market ${p.market_label ?? fmt(p.market)}`, val].filter(Boolean).join(' · ');
}

export function renderGameCard(data, width = 1200) {
  const g = data.game ?? {};
  const s = width / 1200;
  const px = (v) => `${(v * s).toFixed(1)}px`;
  const kit = themeKit(data.theme, px);
  const picks = g.official?.picks ?? {};
  const summary = g.summary ?? {};
  const status = g.status ?? {};
  const final = status.state === 'Final' && num(status.home_score) !== null;
  const logo = (t) => (data.logos?.[t] ? `<img src="${esc(data.logos[t])}" alt="">` : `<span class="nologo">${esc(t)}</span>`);
  const chip = (tag) => { const m = TAG[tag] ?? TAG.close; return `<span class="tag" style="background:${m.bg};color:${m.fg}"><i style="background:${m.dot}"></i>${m.label}</span>`; };
  const result = (r) => (['W', 'L', 'P'].includes(r) ? `<span class="res ${r}">${r}</span>` : '');
  const row = (market, label) => {
    const p = picks[market];
    if (!p || !p.pick) return '';
    const price = num(p.price) !== null ? ` (${num(p.price) > 0 ? '+' : ''}${Math.round(num(p.price))})` : '';
    return `<div class="pick"><div class="top"><span class="lbl">${label}</span><span class="what">${esc(p.pick)}${esc(price)}</span><span class="chips">${chip(p.tag)}${result(p.result)}</span></div>
<div class="cmp">${esc(compare(market, p))}</div>${p.line_note ? `<div class="note">${esc(p.line_note)}</div>` : ''}</div>`;
  };
  const team = (t, proj, score, right) => `<div class="team${right ? ' right' : ''}">${logo(t)}<div><div class="abbr">${esc(t)}</div><div class="proj">Proj ${one(proj)}</div></div>${final ? `<span class="score">${esc(score)}</span>` : ''}</div>`;
  const state = final ? `Final · ${esc(g.away_team)} ${esc(status.away_score)}, ${esc(g.home_team)} ${esc(status.home_score)}` : status.state === 'Live' ? 'Live' : 'Scheduled';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(g.away_team)} at ${esc(g.home_team)}</title><style>
${fontFaces(data.fonts)}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${width}px}
body{background:var(--page);color:var(--ink);font-family:'DM Sans','Helvetica Neue',Arial,sans-serif;padding:${px(44)}}
.card{background:var(--card);border:${px(2)} solid var(--rule);border-radius:${px(26)};overflow:hidden;box-shadow:0 ${px(10)} ${px(36)} rgba(24,54,58,.07)}
.bar{height:${px(10)};background:linear-gradient(90deg,${TEAM_COLORS[g.away_team] ?? '#1e3a2f'} 0 50%,${TEAM_COLORS[g.home_team] ?? '#176a62'} 50% 100%)}
.head{display:flex;justify-content:space-between;align-items:center;padding:${px(30)} ${px(40)} ${px(18)}}
.when{font:500 ${px(22)}/1 'DM Mono',Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--mute)}
.state{font:500 ${px(19)}/1 'DM Mono',Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;background:var(--state);color:var(--head);border-radius:999px;padding:${px(9)} ${px(18)}}
.teams{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:${px(16)};padding:${px(8)} ${px(40)} ${px(30)}}
.team{display:flex;align-items:center;gap:${px(18)}}
.team.right{flex-direction:row-reverse;text-align:right}
.team img{width:${px(92)};height:${px(92)};object-fit:contain}
.nologo{width:${px(92)};height:${px(92)};display:flex;align-items:center;justify-content:center;font:600 ${px(26)}/1 'DM Mono',Menlo,monospace;color:var(--mute)}
.abbr{font:700 ${px(40)}/1 'DM Sans','Helvetica Neue',Arial,sans-serif}
.proj{font:500 ${px(22)}/1 'DM Mono',Menlo,monospace;color:var(--mute);margin-top:${px(8)}}
.score{font:500 ${px(56)}/1 'DM Mono',Menlo,monospace;color:var(--head);margin:0 ${px(14)}}
.at{font:500 ${px(20)}/1 'DM Mono',Menlo,monospace;letter-spacing:.12em;color:var(--faint)}
.picks{border-top:${px(2)} solid var(--rule);padding:${px(30)} ${px(40)} ${px(14)}}
h2{font:600 ${px(36)}/1 'Newsreader',Georgia,serif;color:var(--head);margin-bottom:${px(14)}}
.pick{padding:${px(22)} 0;border-bottom:${px(2)} solid var(--rule)}
.pick:last-child{border-bottom:0}
.top{display:flex;align-items:center;gap:${px(18)}}
.lbl{font:500 ${px(19)}/1 'DM Mono',Menlo,monospace;letter-spacing:.075em;text-transform:uppercase;color:var(--mute);width:${px(120)};flex:0 0 auto}
.what{font:700 ${px(34)}/1.1 'DM Sans','Helvetica Neue',Arial,sans-serif;flex:1;min-width:0}
.chips{display:flex;align-items:center;gap:${px(10)};flex:0 0 auto}
.tag{display:inline-flex;align-items:center;gap:${px(9)};border-radius:999px;padding:${px(8)} ${px(16)};font:500 ${px(19)}/1 'DM Mono',Menlo,monospace;letter-spacing:.06em;text-transform:uppercase}
.tag i{width:${px(10)};height:${px(10)};border-radius:50%;display:inline-block}
.res{font:600 ${px(21)}/1 'DM Mono',Menlo,monospace;border-radius:${px(8)};padding:${px(7)} ${px(11)}}
.res.W{background:var(--head);color:var(--card)}.res.L{background:#f6e6dc;color:#9a4826}.res.P{background:var(--none-bg);color:var(--none-fg)}
.cmp{font:500 ${px(21)}/1.3 'DM Mono',Menlo,monospace;color:var(--mute);margin:${px(11)} 0 0 ${px(138)}}
.note{font:400 ${px(20)}/1.3 'DM Sans','Helvetica Neue',Arial,sans-serif;color:var(--ink);margin:${px(8)} 0 0 ${px(138)}}
.foot{display:flex;justify-content:space-between;align-items:center;border-top:${px(2)} solid var(--rule);padding:${px(20)} ${px(40)} ${px(24)}}
.sims{font:500 ${px(18)}/1.3 'DM Mono',Menlo,monospace;color:var(--mute)}
.brand{display:flex;align-items:center;gap:${px(12)};font:600 ${px(30)}/1 'Newsreader',Georgia,serif;color:var(--head)}
.brand img{width:${px(46)};height:${px(46)}}
${kit.vars}${kit.css}
.logochips .team img{background:var(--logo);border-radius:${px(16)};padding:${px(7)}}
</style></head><body class="${kit.cls}">
<div class="card" id="card"><div class="bar"></div>${kit.ribbon}
<div class="head"><span class="when">${esc(kickoff(g.kickoff))}</span><span class="state">${state}</span></div>
<div class="teams">${team(g.away_team, summary.away_projected_score, status.away_score, false)}<span class="at">AT</span>${team(g.home_team, summary.home_projected_score, status.home_score, true)}</div>
<div class="picks"><h2>Model picks</h2>${row('spread', 'Spread')}${row('total', 'Total')}${row('winner', 'Winner')}</div>
<div class="foot"><span class="sims">10,000 full-game simulations · sundayledger.net</span><span class="brand">${data.mark ? `<img src="${esc(data.mark)}" alt="">` : ''}Sunday Ledger</span></div>
</div></body></html>`;
}

export default renderGameCard;
