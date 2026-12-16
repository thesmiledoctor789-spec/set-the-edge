// Sunday Ledger TD price check: one day of games on one card. Self-contained HTML (no network), 1080 wide, up to 1350 tall.
// Contract: renderTdPrices(data) -> HTML string.
//   data = { week, day, games, missing, players, simulations, odds_at, logos, fonts, mark,
//            groups:[{key:'under'|'over'|'fair'|'news', title, note, rows:[{player_name,team,model,price,quoted,book,edge}]}] }
// Rows are 46px tall (--row); the render script tightens them, down to 34px, when a full card would pass 1350.
// Laid out as ledger entries: two columns of ruled lines. The rule under each name is inked up to the
// model's chance, and a tick on it marks the chance the price implies.
import { themeKit, fontFaces } from './card-theme.mjs';
import { esc, when, odds, edge } from './sheet-shell.mjs';

const SCALE = 0.75; // the full width of a rule is a 75% chance; no scorer is priced or modelled past it
const CHIP = 42, CHIPS_ACROSS = 4, CAPTION = 26; // px
const pct = (p) => `${Math.round(p * 100)}%`;
const along = (p) => `${(Math.min(1, Math.max(0, p / SCALE)) * 100).toFixed(1)}%`;
// "Ja'Marr Chase" -> "J. Chase": the team logo beside it settles any shared surname.
const short = (name) => {
  const [first, ...rest] = String(name ?? '').trim().split(/\s+/);
  return rest.length ? `${first[0]}. ${rest.join(' ')}` : first;
};
// Kalshi is quoted in cents, the books in American odds.
const price = (r) => (r.book === 'KALSHI' ? `${Math.round((r.quoted ?? r.implied) * 100)}¢<i>KAL</i>` : `${odds(r.price)}<i>${esc(r.book)}</i>`);

export function renderTdPrices(data) {
  const kit = themeKit(null);
  const groups = data.groups ?? [];
  const logo = (t) => (data.logos?.[t] ? `<img class="mini" src="${esc(data.logos[t])}" alt="">` : `<span class="mini nologo">${esc(t)}</span>`);
  const lines = (g) => Math.ceil(g.rows.length / 2);
  const listed = groups.filter((g) => g.key !== 'fair');
  const fair = groups.find((g) => g.key === 'fair');
  const row = (r) => `<div class="row">${logo(r.team)}<b class="name">${esc(short(r.player_name))}</b><span class="num">${pct(r.model)}</span><span class="num px">${price(r)}</span><span class="gap">${edge(r.edge)}</span>
<span class="rule"><span class="ink" style="width:${along(r.model)}"></span><span class="tick" style="left:${along(r.implied)}"></span></span></div>`;
  const chip = (r) => `<div class="chip">${logo(r.team)}<b class="name">${esc(short(r.player_name))}</b><span class="num">${pct(r.model)}</span></div>`;
  const head = (g) => `<div class="shead"><h2>${esc(g.title)}</h2><span class="note">${esc(g.note)}</span><span class="count">${g.rows.length}</span></div>`;
  const caption = `<div class="cols">${'<div class="cap"><span></span><span></span><span>Model</span><span>Best price</span><span>Gap</span></div>'.repeat(2)}</div>`;
  let captioned = false;
  const section = (g) => {
    if (g.key === 'fair') return `<section class="fair">${head(g)}<div class="chips">${g.rows.map(chip).join('')}</div></section>`;
    const cap = captioned ? '' : caption;
    captioned = true;
    return `<section class="${esc(g.key)}">${head(g)}${cap}<div class="cols" style="grid-template-rows:repeat(${lines(g)},var(--row))">${g.rows.map(row).join('')}</div></section>`;
  };
  const date = data.day ? new Date(`${data.day}T12:00:00Z`) : null;
  const weekday = date ? date.toLocaleString('en-US', { weekday: 'long', timeZone: 'UTC' }) : '';
  const asOf = when(data.odds_at, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const games = `${data.games} ${data.games === 1 ? 'game' : 'games'}`;
  const fine = [
    `${Number(data.simulations || 10000).toLocaleString('en-US')} sims a game · gap = model chance minus the price's implied chance`,
    [`Best price at DK, FD, MGM, Fanatics or Kalshi (fee included)`, asOf ? `${asOf} CT` : ''].filter(Boolean).join(' · '),
    data.missing?.length ? `No TD prices yet: ${data.missing.join(', ')}` : '',
  ].filter(Boolean);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Week ${esc(data.week)} TD price check</title><style>
${fontFaces(data.fonts)}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1080px}
:root{--row:46px}
body{background:var(--page);color:var(--ink);font-family:'DM Sans','Helvetica Neue',Arial,sans-serif;padding:34px}
.card{display:flex;flex-direction:column;background:var(--card);border:2px solid var(--rule);border-radius:22px;overflow:hidden}
.bar{flex:0 0 10px;background:linear-gradient(90deg,var(--head) 0 62%,var(--accent) 62% 100%)}
.head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;padding:26px 36px 20px;border-bottom:2px solid var(--rule)}
h1{font:600 52px/1 'Newsreader',Georgia,serif;color:var(--head);letter-spacing:-.01em}
.sub{font:500 18px/1 'DM Mono',Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);margin-top:12px}
.deck{font:500 19px/1.3 'DM Sans','Helvetica Neue',Arial,sans-serif;color:var(--mute);margin-top:12px}
.key{flex:0 0 290px;padding-bottom:4px}
.key .rule{position:relative;display:block;height:5px;margin:0 0 9px}
.key p{display:flex;justify-content:space-between;font:500 13px/1 'DM Mono',Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;color:var(--mute)}
.body{padding:0 36px 6px}
section{padding:14px 0 12px;border-bottom:2px solid var(--rule)}
section:last-child{border-bottom:0}
.shead{display:flex;align-items:baseline;gap:14px;padding-bottom:6px}
h2{font:600 30px/1 'Newsreader',Georgia,serif;color:var(--tone)}
.note{font:500 15px/1 'DM Mono',Menlo,monospace;letter-spacing:.05em;color:var(--mute)}
.count{margin-left:auto;font:500 17px/1 'DM Mono',Menlo,monospace;color:var(--tone-fg);background:var(--tone-bg);border-radius:999px;padding:5px 12px}
.cols{display:grid;grid-auto-flow:column;grid-template-columns:1fr 1fr;column-gap:36px}
.row,.cap{display:grid;grid-template-columns:30px minmax(0,1fr) 52px 96px 68px;align-items:center;column-gap:10px}
.cap{height:${CAPTION}px;font:500 12px/1 'DM Mono',Menlo,monospace;letter-spacing:.09em;text-transform:uppercase;color:var(--faint);text-align:right}
.cap span:last-child{text-align:center}
.row{position:relative;padding-bottom:5px}
.mini{width:28px;height:28px;object-fit:contain}
.nologo{display:inline-flex;align-items:center;justify-content:center;font:600 10px/1 'DM Mono',Menlo,monospace;color:var(--mute)}
.name{font:600 21px/1.1 'DM Sans','Helvetica Neue',Arial,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.num{font:500 20px/1 'DM Mono',Menlo,monospace;text-align:right;white-space:nowrap}
.px{font-size:18px}
.px i{font:500 12px/1 'DM Mono',Menlo,monospace;font-style:normal;letter-spacing:.05em;color:var(--faint);margin-left:6px;display:inline-block;min-width:26px;text-align:left}
.gap{justify-self:end;font:500 17px/1 'DM Mono',Menlo,monospace;border-radius:999px;padding:6px 0;width:66px;text-align:center;background:var(--tone-bg);color:var(--tone-fg)}
.rule{position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--rule-soft);border-radius:2px}
.ink{position:absolute;left:0;top:0;bottom:0;background:var(--tone-ink);border-radius:2px;opacity:.85}
.tick{position:absolute;top:-4px;width:3px;height:11px;margin-left:-1px;background:var(--ink);border-radius:1px}
.under{--tone:var(--good-fg);--tone-fg:var(--good-fg);--tone-bg:var(--good-bg);--tone-ink:var(--good-dot)}
.over{--tone:#8a3418;--tone-fg:#8a3418;--tone-bg:#f6dcd3;--tone-ink:var(--accent)}
.fair{--tone:var(--head);--tone-fg:var(--none-fg);--tone-bg:var(--none-bg);--tone-ink:var(--none-dot)}
.news{--tone:var(--some-fg);--tone-fg:var(--some-fg);--tone-bg:var(--some-bg);--tone-ink:var(--some-dot)}
.chips{display:grid;grid-template-columns:repeat(${CHIPS_ACROSS},1fr);column-gap:22px}
.chip{display:grid;grid-template-columns:28px minmax(0,1fr) auto;align-items:center;column-gap:9px;height:${CHIP}px;border-top:1px solid var(--rule-soft)}
.chip:nth-child(-n+${CHIPS_ACROSS}){border-top:0}
.chip .name{font-size:19px}.chip .num{font-size:18px;color:var(--mute)}
.foot{display:flex;justify-content:space-between;align-items:center;gap:20px;border-top:2px solid var(--rule);padding:14px 36px 16px}
.fine{font:500 13.5px/1.5 'DM Mono',Menlo,monospace;letter-spacing:.02em;color:var(--mute)}
.brand{display:flex;align-items:center;gap:11px;font:600 28px/1 'Newsreader',Georgia,serif;color:var(--head);white-space:nowrap}
.brand img{width:40px;height:40px}
${kit.vars}
</style></head><body>
<div class="card" id="card"><div class="bar"></div>
<div class="head"><div><h1>TD price check</h1><div class="sub">Week ${esc(data.week)} · ${esc(weekday)} · Anytime TD · ${esc(games)}</div>
<div class="deck">The ${esc(data.players)} likeliest scorers, model against the best price.</div></div>
<div class="key under"><span class="rule"><span class="ink" style="width:62%"></span><span class="tick" style="left:46%"></span></span><p><span>Line: model chance</span><span>Tick: price</span></p></div></div>
<div class="body">${groups.map(section).join('')}</div>
<div class="foot"><span class="fine">${fine.map(esc).join('<br>')}</span><span class="brand">${data.mark ? `<img src="${esc(data.mark)}" alt="">` : ''}Sunday Ledger</span></div>
</div></body></html>`;
}

export default renderTdPrices;
