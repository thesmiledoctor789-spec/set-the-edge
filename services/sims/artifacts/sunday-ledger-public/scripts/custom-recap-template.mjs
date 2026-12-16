// Sunday Ledger custom recap card. Self-contained HTML (no network), 1080 wide, up to 1350 tall.
// Contract: renderCustomRecap(data) -> HTML string.
//   data = { week, title, record:{text,units}, shown, graded, logos, fonts, mark,
//            sections:[{title, record:{text,units}, rows:[{team, teams, text, meta, price, result, units}]}] }
import { themeKit, fontFaces } from './card-theme.mjs';
import { esc, odds } from './sheet-shell.mjs';

const units = (u) => (u == null ? '' : `${u > 0 ? '+' : u < 0 ? '−' : ''}${Math.abs(u).toFixed(2)}u`);
// A full card is 1350 tall: 972px are left for rows once the header, footer and frame are taken out.
const ROOM = 972, ROW = 58, HEAD = 54;

export function renderCustomRecap(data) {
  const kit = themeKit(null);
  const logo = (t) => (data.logos?.[t] ? `<img class="mini" src="${esc(data.logos[t])}" alt="">` : `<span class="mini nologo">${esc(t ?? '')}</span>`);
  const mark = (r) => (r.teams ? `<span class="pair">${r.teams.map(logo).join('')}</span>` : logo(r.team));
  const row = (r) => `<div class="row">${mark(r)}<span class="what"><b>${esc(r.text)}</b><small>${esc(r.meta)}</small></span>
<span class="num">${r.price ? odds(r.price) : ''}</span><span class="res ${esc(r.result)}">${esc(r.result)}</span><span class="num u ${r.units > 0 ? 'up' : r.units < 0 ? 'down' : ''}">${units(r.units)}</span></div>`;
  const many = data.sections.length > 1;
  const section = (s) => `<section>${many ? `<div class="shead"><h2>${esc(s.title)}</h2><span class="tally">${esc(s.record.text)} · ${units(s.record.units)}</span></div>` : ''}${s.rows.map(row).join('')}</section>`;
  const rows = data.sections.reduce((n, s) => n + s.rows.length, 0);
  // Rows keep their full height until the card would pass 1350, then tighten to fit. Fewer rows make a shorter card.
  const rowHeight = Math.max(44, Math.min(ROW, Math.floor((ROOM - (many ? HEAD * data.sections.length : 0)) / rows)));
  const all = data.shown >= data.graded;
  const total = data.record.units;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(data.title)}</title><style>
${fontFaces(data.fonts)}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1080px}
body{background:var(--page);color:var(--ink);font-family:'DM Sans','Helvetica Neue',Arial,sans-serif;padding:34px}
.card{display:flex;flex-direction:column;background:var(--card);border:2px solid var(--rule);border-radius:22px;overflow:hidden}
.bar{flex:0 0 10px;background:linear-gradient(90deg,var(--head) 0 62%,var(--accent) 62% 100%)}
.head{flex:0 0 auto;display:flex;align-items:flex-end;justify-content:space-between;gap:24px;padding:28px 36px 22px;border-bottom:2px solid var(--rule)}
h1{font:600 52px/1.02 'Newsreader',Georgia,serif;color:var(--head);letter-spacing:-.01em}
.sub{font:500 18px/1 'DM Mono',Menlo,monospace;letter-spacing:.09em;text-transform:uppercase;color:var(--mute);margin-top:12px}
.total{text-align:right;white-space:nowrap}
.total b{display:block;font:600 58px/1 'Newsreader',Georgia,serif;color:var(--head)}
.total span{display:inline-block;margin-top:10px;font:500 22px/1 'DM Mono',Menlo,monospace;border-radius:999px;padding:7px 14px;background:var(--none-bg);color:var(--none-fg)}
.total span.up{background:var(--good-bg);color:var(--good-fg)}.total span.down{background:#f6dcd3;color:#8a3418}
.body{flex:1;display:flex;flex-direction:column;padding:0 36px;min-height:0}
section{display:flex;flex-direction:column;flex:0 0 auto;border-bottom:2px solid var(--rule);padding-bottom:4px}
section:last-child{border-bottom:0}
.shead{display:flex;align-items:baseline;justify-content:space-between;padding:16px 0 8px}
h2{font:600 29px/1 'Newsreader',Georgia,serif;color:var(--head)}
.tally{font:500 17px/1 'DM Mono',Menlo,monospace;letter-spacing:.06em;color:var(--mute)}
.row{display:grid;grid-template-columns:62px 1fr 92px 46px 112px;align-items:center;column-gap:14px;height:${rowHeight}px;border-top:1px solid var(--rule-soft)}
section .row:first-child{border-top:0}
.mini{width:36px;height:36px;object-fit:contain}
.pair{display:flex}.pair .mini{width:30px;height:30px}.pair .mini+.mini{margin-left:-4px}
.nologo{display:inline-flex;align-items:center;justify-content:center;font:600 11px/1 'DM Mono',Menlo,monospace;color:var(--mute)}
.what{min-width:0;display:flex;flex-direction:column;gap:5px}
.what b{font:600 24px/1.05 'DM Sans','Helvetica Neue',Arial,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.what small{font:500 13px/1 'DM Mono',Menlo,monospace;letter-spacing:.07em;text-transform:uppercase;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.num{font:500 22px/1 'DM Mono',Menlo,monospace;text-align:right;white-space:nowrap}
.u.up{color:var(--good-fg)}.u.down{color:#8a3418}
.res{justify-self:center;width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;font:600 19px/1 'DM Sans',Arial,sans-serif;background:var(--none-bg);color:var(--none-fg)}
.res.W{background:var(--head);color:var(--card)}.res.L{background:#f6dcd3;color:#8a3418}
.foot{flex:0 0 auto;display:flex;justify-content:space-between;align-items:center;border-top:2px solid var(--rule);padding:16px 36px 18px;margin-top:auto}
.fine{font:500 15px/1.5 'DM Mono',Menlo,monospace;letter-spacing:.03em;color:var(--mute)}
.brand{display:flex;align-items:center;gap:11px;font:600 28px/1 'Newsreader',Georgia,serif;color:var(--head);white-space:nowrap}
.brand img{width:40px;height:40px}
${kit.vars}
</style></head><body>
<div class="card" id="card"><div class="bar"></div>
<div class="head"><div><h1>${esc(data.title)}</h1><div class="sub">Week ${esc(data.week)} · ${all ? 'every graded play' : `${data.shown} of ${data.graded} graded plays`}</div></div>
<div class="total"><b>${esc(data.record.text)}</b><span class="${total > 0 ? 'up' : total < 0 ? 'down' : ''}">${units(total) || '0.00u'}</span></div></div>
<div class="body">${data.sections.map(section).join('')}</div>
<div class="foot"><span class="fine">Graded at the published line and price.<br>${all ? 'The full week.' : 'Selected plays.'} Full record at sundayledger.net</span><span class="brand">${data.mark ? `<img src="${esc(data.mark)}" alt="">` : ''}Sunday Ledger</span></div>
</div></body></html>`;
}

export default renderCustomRecap;
