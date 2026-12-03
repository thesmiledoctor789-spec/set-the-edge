import { arr, fmt, num, obj, str, when, type Doc } from './lib';
import { Empty, Panel, Pill } from './ui';

/** Phase 14 views. Pure presentation of server rows; nothing here is computed into a pick. */
const CATS = ['anytime_td', 'two_plus_td', 'first_td', 'last_td'] as const;
const CAT_NAME: Record<string, string> = { anytime_td: 'Anytime TD', two_plus_td: '2+ TDs', first_td: 'First TD', last_td: 'Last TD' };
const catName = (c: unknown) => CAT_NAME[str(c)] ?? str(c, '–').replace(/_/g, ' ');
const pc = (v: unknown, d = 1) => { const n = num(v); return n === null ? '–' : `${(Math.abs(n) <= 1 ? n * 100 : n).toFixed(d)}%`; };
const pr = (v: unknown) => { const n = num(v); return n === null ? '–' : n > 0 ? `+${n}` : String(n); };
const muted = { color: 'var(--sl-muted)' };

export function TdLeans({ result, tdLeans }: { result: unknown; tdLeans: unknown }) {
  const td = obj(obj(result).td_scorers);
  const probs = arr(td.probabilities);
  const leans = arr(tdLeans);
  const other = obj(td.other);
  return (
    <div className="flex flex-col gap-3 mt-3" data-testid="td-section">
      <Panel title="TD scorer picks" right={<Pill v="Lotto" t="warn" testid="pill-td-lotto" />} pad={false}>
        <div className="px-3 pt-2 text-[.74rem]" style={muted}>Market-priced picks, ranked by the server. Lotto: long-priced, high-variance. Empty means no market was available.</div>
        {leans.length ? (
          <div className="adm-scroll"><table className="sl-table" data-testid="table-td-leans">
            <thead><tr><th>#</th><th>Category</th><th>Player</th><th>Book</th><th className="num">Price</th><th className="num">Sim</th><th className="num">Implied</th><th className="num">No-vig mkt</th><th className="num">Edge</th><th className="num">EV</th><th>Qualified</th><th>Source</th><th>As of</th></tr></thead>
            <tbody>{leans.map((l, i) => (
              <tr key={i} style={l.qualified ? undefined : { color: 'var(--sl-muted)' }} data-testid={`row-td-lean-${i}`}>
                <td className="num">{i + 1}</td><td>{catName(l.category)}</td>
                <td><b>{str(l.player_name)}</b> <span className="text-[.62rem]" style={muted}>{str(l.team)}</span></td>
                <td>{str(l.book, '–')}</td><td className="num">{pr(l.price)}</td><td className="num">{pc(l.probability)}</td>
                <td className="num">{pc(l.implied_probability)}</td><td className="num">{l.market_probability === null || l.market_probability === undefined ? 'n/a' : pc(l.market_probability)}</td>
                <td className="num">{pc(l.edge)}</td><td className="num">{fmt(l.ev)}</td>
                <td>{l.qualified ? <Pill v="qualified" t="ok" /> : <Pill v="no" />}</td>
                <td>{str(l.source, '–')}</td><td>{when(l.timestamp)}</td>
              </tr>))}</tbody>
          </table></div>
        ) : <div className="p-3"><Empty title="No TD market available">No priced TD scorer quotes were captured, so no picks exist.</Empty></div>}
      </Panel>
      <Panel title="Simulated scorers (not picks)" right={<span className="sl-mono text-[.64rem]" style={muted}>{td.engine_version ? `${str(td.engine_version)} · ` : ''}{td.simulations !== undefined ? `${fmt(td.simulations)} sims` : ''}</span>} pad={false}>
        {probs.length ? (
          <div className="grid md:grid-cols-2 gap-0">
            {CATS.map((c) => {
              const rows = probs.filter((p) => str(p.category) === c).sort((a, b) => (num(b.probability) ?? 0) - (num(a.probability) ?? 0));
              return (
                <div key={c} className="min-w-0 border-b md:odd:border-r" style={{ borderColor: 'var(--sl-line)' }}>
                  <div className="px-3 pt-2 flex items-center gap-2"><b className="sl-mono text-[.72rem]" style={{ color: 'var(--sl-forest)' }}>{catName(c)}</b><span className="sl-mono text-[.62rem]" style={muted}>{rows.length}</span></div>
                  {rows.length ? <div className="adm-scroll max-h-72"><table className="sl-table" data-testid={`table-td-sim-${c}`}>
                    <thead><tr><th>Player</th><th>Team</th><th className="num">Sim prob</th></tr></thead>
                    <tbody>
                      {rows.map((p, i) => <tr key={i}><td>{str(p.player_name)}</td><td>{str(p.team)}</td><td className="num">{pc(p.probability)}</td></tr>)}
                      {(c === 'first_td' || c === 'last_td') && num(other[c]) !== null && <tr><td style={muted}>Other / no TD</td><td></td><td className="num" style={muted}>{pc(other[c])}</td></tr>}
                    </tbody>
                  </table></div> : <div className="px-3 pb-2 text-[.74rem]" style={muted}>No rows.</div>}
                </div>
              );
            })}
          </div>
        ) : <div className="p-3"><Empty title="No simulated scorers">Run a sim with the TD engine to populate scorer probabilities.</Empty></div>}
        {td.basis ? <div className="px-3 py-2 text-[.72rem]" style={muted}>Basis: {str(td.basis)}</div> : null}
      </Panel>
    </div>
  );
}

const SITU_NAME = (k: string) => k.replace(/_share$/, '').replace(/_/g, ' ');
const SITU_RE = /^(inside5|inside10|short|two_minute|redzone)_.+_share$/;
/** Flat situational share keys on the player row, plus any nested situational_usage keys. */
const situOf = (p: Doc): Doc => ({ ...obj(p.situational_usage), ...Object.fromEntries(Object.entries(p).filter(([k]) => SITU_RE.test(k))) });
export function PlayerRoles({ result }: { result: unknown }) {
  const players = arr(obj(result).players).filter((p) => p.snap_share_proxy !== undefined || p.targets_per_snap !== undefined || Object.keys(situOf(p)).length > 0 || p.route_participation_source !== undefined);
  // Box rows may repeat per stat; keep one per player.
  const seen = new Map<string, Doc>();
  for (const p of players) { const k = `${str(p.team)}|${str(p.player_name ?? p.name)}`; if (!seen.has(k)) seen.set(k, p); }
  const rows = [...seen.values()].sort((a, b) => (num(b.snap_share_proxy) ?? 0) - (num(a.snap_share_proxy) ?? 0));
  const sKeys = [...new Set(rows.flatMap((p) => Object.keys(situOf(p))))];
  return (
    <Panel title="Situational player roles" pad={false}>
      {rows.length ? <>
        <div className="px-3 pt-2 text-[.72rem]" style={muted}>Route participation is not tracked directly. Where shown, it is a snap-share proxy.</div>
        <div className="adm-scroll"><table className="sl-table" data-testid="table-player-roles">
          <thead><tr><th>Player</th><th>Team</th><th className="num">Snap share</th><th>Route part. source</th><th className="num">Tgt / snap</th>{sKeys.map((k) => <th key={k} className="num">{SITU_NAME(k)}</th>)}</tr></thead>
          <tbody>{rows.map((p, i) => {
            const su = situOf(p);
            const proxy = str(p.route_participation_source).toLowerCase().includes('proxy');
            return (
              <tr key={i}>
                <td>{str(p.player_name ?? p.name)} <span className="text-[.62rem]" style={muted}>{str(p.position)}</span></td><td>{str(p.team)}</td>
                <td className="num">{pc(p.snap_share_proxy, 0)}{proxy && <span className="text-[.6rem] ml-1" style={muted}>proxy</span>}</td>
                <td>{p.route_participation_source ? <Pill v={str(p.route_participation_source)} t={proxy ? 'warn' : ''} /> : '–'}</td>
                <td className="num">{fmt(p.targets_per_snap)}</td>
                {sKeys.map((k) => <td key={k} className="num">{num(su[k]) === null ? <span style={muted}>unknown</span> : pc(su[k], 0)}</td>)}
              </tr>);
          })}</tbody>
        </table></div>
      </> : <div className="p-3"><Empty title="No role data">This sim did not return snap-share or situational usage.</Empty></div>}
    </Panel>
  );
}

const unk = (v: unknown) => (v === null || v === undefined ? <span style={muted}>unknown</span> : fmt(v));

export function KitProjection({ kit }: { kit: Doc | null }) {
  const sel = obj(kit?.selection);
  const feats = sel.features;
  const rows: Doc[] = Array.isArray(feats) ? arr(feats) : Object.entries(obj(feats)).map(([k, v]) => ({ feature: k, ...obj(v) }));
  if (!kit || (!rows.length && sel.projection_qualified === undefined)) return null;
  const fails = rows.filter((r) => r.within_tolerance === false);
  const fallback = sel.projection_qualified === false;
  return (
    <Panel title="Kit vs projection" right={sel.projection_qualified === undefined ? null : fallback ? <Pill v="closest fallback" t="bad" testid="pill-kit-fallback" /> : <Pill v="projection qualified" t="ok" testid="pill-kit-qualified" />} pad={false}>
      {fallback && <div className="adm-alert bad m-3" data-testid="alert-kit-fallback"><b>No kit met every tolerance.</b> This is the closest fallback; {fails.length} feature{fails.length === 1 ? '' : 's'} out of tolerance. Review before posting.</div>}
      {rows.length ? <div className="adm-scroll"><table className="sl-table" data-testid="table-kit-projection">
        <thead><tr><th>Feature</th><th className="num">Kit (engine)</th><th className="num">Projection (official median)</th><th className="num">Deviation</th><th className="num">Tolerance</th><th>Status</th></tr></thead>
        <tbody>{rows.map((r, i) => {
          const bad = r.within_tolerance === false;
          return (
            <tr key={i} style={bad ? { background: '#f7e3da' } : undefined} data-testid={`row-kit-feature-${i}`}>
              <td>{str(r.feature ?? r.name ?? r.key, `feature ${i + 1}`).replace(/_/g, ' ')}</td>
              <td className="num">{unk(r.engine_value)}</td><td className="num">{unk(r.official_median)}</td>
              <td className={`num ${bad ? 'adm-neg' : ''}`}>{unk(r.deviation)}</td>
              <td className="num">{r.tolerance === null || r.tolerance === undefined ? <span style={muted}>none</span> : fmt(r.tolerance)}</td>
              <td>{r.within_tolerance === undefined || r.within_tolerance === null ? <Pill v="unknown" /> : bad ? <Pill v="outside" t="bad" /> : <Pill v="within" t="ok" />}</td>
            </tr>);
        })}</tbody>
      </table></div> : <div className="p-3 text-[.76rem]" style={muted}>No feature comparison stored.</div>}
    </Panel>
  );
}

export function TdRecord({ doc }: { doc: unknown }) {
  const td = obj(doc);
  const rows = arr(td.rows);
  const cal = arr(td.calibration);
  return (
    <Panel title="TD scorer record" right={<Pill v="Lotto" t="warn" />} pad={false}>
      {rows.length ? <div className="adm-scroll"><table className="sl-table" data-testid="table-td-record">
        <thead><tr><th>Category</th><th className="num">W</th><th className="num">L</th><th className="num">Void</th><th className="num">Pending</th><th className="num">Units</th><th className="num">Brier</th></tr></thead>
        <tbody>{rows.map((r, i) => { const u = num(r.units); return (
          <tr key={i}><td>{catName(r.category)}</td><td className="num">{fmt(r.wins)}</td><td className="num">{fmt(r.losses)}</td><td className="num">{fmt(r.voids)}</td><td className="num">{fmt(r.pending)}</td>
            <td className={`num ${u === null ? '' : u >= 0 ? 'adm-pos' : 'adm-neg'}`}>{u === null ? '–' : `${u >= 0 ? '+' : ''}${u.toFixed(2)}`}</td><td className="num">{num(r.brier_score) === null ? '–' : (num(r.brier_score) as number).toFixed(4)}</td></tr>); })}</tbody>
      </table></div> : <div className="p-3"><Empty title="No TD picks graded">TD scorer picks appear once a market was available and results are in.</Empty></div>}
      {cal.length > 0 && <>
        <div className="px-3 pt-3 sl-label">Calibration</div>
        <div className="adm-scroll"><table className="sl-table" data-testid="table-td-calibration">
          <thead><tr><th>Category</th><th>Bin</th><th className="num">Count</th><th className="num">Predicted</th><th className="num">Observed</th><th className="num">Gap</th></tr></thead>
          <tbody>{cal.map((r, i) => { const p = num(r.predicted), o = num(r.observed); return (
            <tr key={i}><td>{catName(r.category)}</td><td>{fmt(r.bin)}</td><td className="num">{fmt(r.count)}</td><td className="num">{pc(p)}</td><td className="num">{pc(o)}</td>
              <td className="num">{p === null || o === null ? '–' : `${o - p >= 0 ? '+' : ''}${((o - p) * 100).toFixed(1)}`}</td></tr>); })}</tbody>
        </table></div>
      </>}
    </Panel>
  );
}
