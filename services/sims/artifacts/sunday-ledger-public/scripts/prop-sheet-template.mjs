// Sunday Ledger prop sheet graphic. Self-contained HTML (no network), 1080 x 1350.
// Contract: renderPropSheet(data) -> HTML string.
//   data = { game, sections:[{key,title,rows:[{player_name,team,side,line,stat,projection,price,book,edge}]}],
//            simulations, odds_at, logos, fonts, mark, theme }
import { sheetPage, esc, when, odds, edge, edgeClass } from './sheet-shell.mjs';

const LABEL = {
  passing_yards: 'Pass yds', passing_attempts: 'Pass att', completions: 'Comp', passing_tds: 'Pass TDs', interceptions: 'INTs',
  pass_rush_yards: 'Pass+rush', rushing_yards: 'Rush yds', rushing_attempts: 'Rush att', rush_rec_yards: 'Rush+rec',
  receiving_yards: 'Rec yds', receptions: 'Rec',
};
const line = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const proj = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));

export function renderPropSheet(data) {
  const asOf = when(data.odds_at, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const cells = (r) => `<span class="pickcell"><em>${r.side === 'under' ? 'U' : 'O'}</em> ${line(r.line)} <small>${esc(LABEL[r.stat] ?? r.stat.replace(/_/g, ' '))}</small></span>
<span class="num">${proj(r.projection)}</span><span class="num">${odds(r.price)}<i>${esc(r.book)}</i></span><span class="edge ${edgeClass(r.edge)}">${edge(r.edge)}</span>`;
  const sections = (data.sections ?? []).map((s) => ({ title: s.title, rows: s.rows.map((r) => ({ team: r.team, name: r.player_name, cells: cells(r) })) }));
  return sheetPage(data, {
    title: 'player props', heading: 'Player props', columns: ['Pick', 'Model', 'Best odds', 'Edge'],
    grid: '34px 1fr 212px 84px 162px 108px', sections,
    css: `.pickcell{font:500 23px/1 'DM Mono',Menlo,monospace;text-align:right;white-space:nowrap;color:var(--ink)}
.pickcell em{font-style:normal;font-weight:500;color:var(--accent)}
.pickcell small{font:500 15px/1 'DM Mono',Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:var(--mute)}
.name b{font-size:24px}.num{font-size:23px}.num i{min-width:38px;margin-left:7px}.edge{font-size:22px;min-width:94px;padding:8px 12px}`,
    fine: [`${Number(data.simulations || 10000).toLocaleString('en-US')} sims · model = median · edge = model minus no-vig market %`, asOf ? `Odds ${asOf} CT` : ''],
  });
}

// The results version of the sheet: the same plays in the same order, with each player's final and the units won or lost.
//   data = the sheet's data, with actual, result ('W','L','P','V' or '') and units on every row,
//          record:{text,units,pending} on every section and on data itself, and game.home_score / away_score.
const units = (u) => `${u > 0 ? '+' : u < 0 ? '−' : ''}${Math.abs(u).toFixed(2)}u`;
const OUTCOME = { W: ['good', null], L: ['bad', null], P: ['none', 'Push'], V: ['none', 'No action'], '': ['none', 'Pending'] };

export function renderPropSheetRecap(data) {
  const g = data.game ?? {};
  const asOf = when(data.odds_at, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const day = when(g.kickoff, { weekday: 'short', month: 'numeric', day: 'numeric' });
  const cells = (r) => {
    const [tone, word] = OUTCOME[r.result] ?? OUTCOME[''];
    return `<span class="pickcell"><em>${r.side === 'under' ? 'U' : 'O'}</em> ${line(r.line)} <small>${esc(LABEL[r.stat] ?? r.stat.replace(/_/g, ' '))}</small></span>
<span class="num final ${tone}">${r.actual == null ? '–' : Math.round(r.actual * 10) / 10}</span><span class="num">${odds(r.price)}<i>${esc(r.book)}</i></span><span class="edge ${tone}${word ? ' word' : ''}">${word ?? units(r.units)}</span>`;
  };
  const sections = (data.sections ?? []).map((s) => ({ title: s.title, tally: s.record && s.record.wins + s.record.losses + s.record.pushes ? s.record.text : '', rows: s.rows.map((r) => ({ team: r.team, name: r.player_name, cells: cells(r) })) }));
  const total = data.record ?? { text: '', units: 0 };
  const score = g.away_score != null && g.home_score != null ? `${g.away_team} ${g.away_score}, ${g.home_team} ${g.home_score}` : `${g.away_team} at ${g.home_team}`;
  return sheetPage(data, {
    title: 'props recap', heading: 'Props recap', columns: ['Pick', 'Final', 'Odds', 'Units'],
    grid: '34px 1fr 212px 84px 162px 108px', sections,
    sub: ['Final', score, day].filter(Boolean).join(' · '),
    aside: `<span class="tot"><b>${esc(total.text)}</b><span class="${total.units > 0 ? 'good' : total.units < 0 ? 'bad' : 'none'}">${units(total.units)}</span></span>`,
    css: `.pickcell{font:500 23px/1 'DM Mono',Menlo,monospace;text-align:right;white-space:nowrap;color:var(--ink)}
.pickcell em{font-style:normal;font-weight:500;color:var(--accent)}
.pickcell small{font:500 15px/1 'DM Mono',Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:var(--mute)}
.name b{font-size:24px}.num{font-size:23px}.num i{min-width:38px;margin-left:7px}.edge{font-size:21px;min-width:104px;padding:8px 10px}
.edge.bad{background:var(--bad-bg);color:var(--bad-fg)}.edge.word{font-size:15px;letter-spacing:.05em;text-transform:uppercase;padding:11px 8px}
.final{font-weight:500}.final.good{color:var(--good-fg)}.final.bad{color:var(--bad-fg)}.final.none{color:var(--mute)}
.tot{display:flex;flex-direction:column;align-items:flex-end;gap:9px;margin-right:12px;padding-right:24px;border-right:2px solid var(--rule)}
.tot b{font:600 56px/.9 'Newsreader',Georgia,serif;color:var(--head);letter-spacing:-.01em}
.tot span{font:500 19px/1 'DM Mono',Menlo,monospace;border-radius:999px;padding:6px 12px}
.tot .good{background:var(--good-bg);color:var(--good-fg)}.tot .bad{background:var(--bad-bg);color:var(--bad-fg)}.tot .none{background:var(--none-bg);color:var(--none-fg)}`,
    fine: [`1u on each play at the listed price${total.pending ? ` · ${total.pending} still pending` : ''}`, asOf ? `Plays and odds from ${asOf} CT` : ''],
  });
}

export default renderPropSheet;
