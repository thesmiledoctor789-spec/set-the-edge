// Shared page for the table graphics (TD card, prop sheet): 1080 wide, 1350 tall when full, shorter with fewer rows.
// Self-contained HTML (no network).
// Contract: sheetPage(data, { title, heading, columns, grid, sections, fine, css, sub, aside }) -> HTML string.
//   columns: right-hand column headings; grid: grid-template-columns for a row;
//   sections: [{ title, tally, rows: [html of the cells after the team logo] }]; fine: footer lines.
//   sub: replaces the matchup and kickoff line; aside: html placed left of the logos; tally: small text after a table's title.
//   data = { game, logos, fonts, mark, theme } (theme: see card-theme.mjs; absent for the standard look).
import { themeKit, fontFaces } from './card-theme.mjs';

export const TEAM_COLORS = {
  ARI: '#97233F', ATL: '#A71930', BAL: '#241773', BUF: '#00338D', CAR: '#0085CA', CHI: '#0B162A', CIN: '#FB4F14', CLE: '#311D00',
  DAL: '#003594', DEN: '#FB4F14', DET: '#0076B6', GB: '#203731', HOU: '#03202F', IND: '#002C5F', JAX: '#006778', KC: '#E31837',
  LA: '#003594', LAC: '#0080C6', LAR: '#003594', LV: '#000000', MIA: '#008E97', MIN: '#4F2683', NE: '#002244', NO: '#D3BC8D',
  NYG: '#0B2265', NYJ: '#125740', PHI: '#004C54', PIT: '#FFB612', SF: '#AA0000', SEA: '#002244',
  TB: '#D50A0A', TEN: '#0C2340', WAS: '#5A1414', WSH: '#5A1414',
};
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CT = { timeZone: 'America/Chicago' };
export function when(v, options) {
  const d = new Date(v);
  return !v || Number.isNaN(d.getTime()) ? null : d.toLocaleString('en-US', { ...CT, ...options });
}
export const odds = (price) => `${price > 0 ? '+' : ''}${Math.round(price)}`;
export const edge = (e) => `${e >= 0 ? '+' : '−'}${Math.abs(e * 100).toFixed(1)}`;
export const edgeClass = (e) => (e >= 0.03 ? 'good' : e > 0 ? 'some' : 'none');

const FULL_TABLES = 3, FULL_ROWS = 15, ROW = 61, TABLE = 68; // px a missing row / a missing table's heading gives back

export function sheetPage(data, { title, heading, columns, grid, sections, fine, css = '', sub = null, aside = '' }) {
  const g = data.game ?? {};
  const kit = themeKit(data.theme);
  const faces = fontFaces(data.fonts);
  const logo = (t, cls) => (data.logos?.[t] ? `<img class="${cls} logochip" src="${esc(data.logos[t])}" alt="">` : `<span class="${cls} nologo">${esc(t)}</span>`);
  const kick = [when(g.kickoff, { weekday: 'short', month: 'numeric', day: 'numeric' }), when(g.kickoff, { hour: 'numeric', minute: '2-digit' })].filter(Boolean);
  // The first row of each table is its top edge; a themed card marks it.
  const row = (r, first) => `<div class="row">${logo(r.team, 'mini')}<span class="name"><b>${esc(r.name)}</b>${first ? kit.marker : ''}</span>${r.cells}</div>`;
  // Each table takes room in proportion to its rows (its heading counts as about one).
  const section = (s) => `<section style="flex:${s.rows.length + 1.1} 1 0"><div class="shead"><h2>${esc(s.title)}${s.tally ? `<small>${esc(s.tally)}</small>` : ''}</h2>${columns.map((c) => `<span class="col">${esc(c)}</span>`).join('')}</div>${s.rows.map((r, i) => row(r, i === 0)).join('')}</section>`;
  const lines = [...fine, kit.note].filter(Boolean);
  // Three full tables fill 1080 x 1350. Fewer plays make a shorter card instead of empty space.
  const rows = sections.reduce((n, s) => n + s.rows.length, 0);
  const height = Math.max(520, 1350 - ROW * Math.max(0, FULL_ROWS - rows) - TABLE * Math.max(0, FULL_TABLES - sections.length));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(g.away_team)} at ${esc(g.home_team)} ${esc(title)}</title><style>
${faces}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1080px;height:${height}px}
body{background:var(--page);color:var(--ink);font-family:'DM Sans','Helvetica Neue',Arial,sans-serif;padding:34px}
.card{height:100%;display:flex;flex-direction:column;background:var(--card);border:2px solid var(--rule);border-radius:22px;overflow:hidden}
.bar{flex:0 0 10px;background:linear-gradient(90deg,${TEAM_COLORS[g.away_team] ?? '#1e3a2f'} 0 50%,${TEAM_COLORS[g.home_team] ?? '#176a62'} 50% 100%)}
.head{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;padding:26px 36px 22px;border-bottom:2px solid var(--rule)}
h1{font:600 50px/1 'Newsreader',Georgia,serif;color:var(--head);letter-spacing:-.01em}
.sub{font:500 19px/1 'DM Mono',Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);margin-top:12px}
.match{display:flex;align-items:center;gap:14px}
.big{width:76px;height:76px;object-fit:contain}
.logochips .big{padding:6px}.logochips .mini{padding:2px;border-radius:7px}
.at{font:500 17px/1 'DM Mono',Menlo,monospace;letter-spacing:.12em;color:var(--faint)}
.nologo{display:inline-flex;align-items:center;justify-content:center;font:600 18px/1 'DM Mono',Menlo,monospace;color:var(--mute)}
.body{flex:1;display:flex;flex-direction:column;padding:0 36px;min-height:0}
section{flex:1;display:flex;flex-direction:column;padding:16px 0 10px;border-bottom:2px solid var(--rule);min-height:0}
section:last-child{border-bottom:0}
.shead,.row{display:grid;grid-template-columns:${grid};align-items:center;column-gap:14px}
.shead{padding-bottom:6px}
h2{grid-column:1 / span 2;font:600 31px/1 'Newsreader',Georgia,serif;color:var(--head)}
h2 small{font:500 17px/1 'DM Mono',Menlo,monospace;letter-spacing:.06em;color:var(--mute);margin-left:12px}
.col{font:500 15px/1 'DM Mono',Menlo,monospace;letter-spacing:.09em;text-transform:uppercase;color:var(--mute);text-align:right}
.row{flex:1;min-height:40px;max-height:64px;border-top:1px solid var(--rule-soft)}
.mini{width:34px;height:34px;object-fit:contain}
.mini.nologo{font-size:11px}
.name{display:flex;align-items:center;min-width:0}
.name b{font:600 26px/1.1 'DM Sans','Helvetica Neue',Arial,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.num{font:500 26px/1 'DM Mono',Menlo,monospace;text-align:right;color:var(--ink);white-space:nowrap}
.num i{font:500 14px/1 'DM Mono',Menlo,monospace;font-style:normal;letter-spacing:.06em;color:var(--faint);margin-left:9px;display:inline-block;min-width:44px;text-align:left}
.edge{justify-self:end;font:500 24px/1 'DM Mono',Menlo,monospace;border-radius:999px;padding:8px 14px;min-width:98px;text-align:center}
.edge.good{background:var(--good-bg);color:var(--good-fg)}.edge.some{background:var(--some-bg);color:var(--some-fg)}.edge.none{background:var(--none-bg);color:var(--none-fg)}
.foot{flex:0 0 auto;display:flex;justify-content:space-between;align-items:center;border-top:2px solid var(--rule);padding:16px 36px 18px}
.fineline{display:flex;align-items:center;min-width:0}
.fine{font:500 15px/1.5 'DM Mono',Menlo,monospace;letter-spacing:.03em;color:var(--mute)}
.brand{display:flex;align-items:center;gap:11px;font:600 28px/1 'Newsreader',Georgia,serif;color:var(--head);white-space:nowrap}
.brand img{width:40px;height:40px}
${css}
${kit.vars}${kit.css}
</style></head><body class="${kit.cls}">
<div class="card" id="card"><div class="bar"></div>${kit.ribbon}
<div class="head"><div><h1>${esc(heading)}</h1><div class="sub">${sub ? esc(sub) : `${esc(g.away_team)} at ${esc(g.home_team)}${kick.length ? ' · ' + esc(kick.join(' · ')) + ' CT' : ''}`}</div></div>
<div class="match">${aside}${logo(g.away_team, 'big')}<span class="at">AT</span>${logo(g.home_team, 'big')}</div></div>
<div class="body">${sections.map(section).join('')}</div>
<div class="foot"><span class="fineline">${kit.foot}<span class="fine">${lines.map(esc).join('<br>')}</span></span><span class="brand">${data.mark ? `<img src="${esc(data.mark)}" alt="">` : ''}Sunday Ledger</span></div>
</div></body></html>`;
}
