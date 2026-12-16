// Sunday Ledger TD scorer graphic. Self-contained HTML (no network), 1080 x 1350.
// Contract: renderTdCard(data) -> HTML string.
//   data = { game, sections:[{key,title,rows:[{player_name,team,model,price,book,edge}]}],
//            simulations, odds_at, logos, fonts, mark, theme }
import { sheetPage, esc, when, odds, edge, edgeClass } from './sheet-shell.mjs';

const pct = (p, places) => `${(p * 100).toFixed(places)}%`;

export function renderTdCard(data) {
  const asOf = when(data.odds_at, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  // One precision per table: whole percents unless every chance in it is small.
  const cells = (r, places) => `<span class="num">${pct(r.model, places)}</span><span class="num">${odds(r.price)}<i>${esc(r.book)}</i></span><span class="edge ${edgeClass(r.edge)}">${edge(r.edge)}</span>`;
  const sections = (data.sections ?? []).map((s) => {
    const places = Math.max(...s.rows.map((x) => x.model)) >= 0.2 ? 0 : 1;
    return { title: s.title, rows: s.rows.map((r) => ({ team: r.team, name: r.player_name, cells: cells(r, places) })) };
  });
  return sheetPage(data, {
    title: 'TD scorers', heading: 'Touchdown scorers', columns: ['Model', 'Best odds', 'Edge'],
    grid: '34px 1fr 132px 190px 118px', sections,
    fine: [`${Number(data.simulations || 10000).toLocaleString('en-US')} sims · edge = model minus price-implied %`, asOf ? `Odds ${asOf} CT` : ''],
  });
}

export default renderTdCard;
