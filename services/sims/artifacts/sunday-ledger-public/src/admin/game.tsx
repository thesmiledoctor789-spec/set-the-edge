import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { ArrowLeft, Play, Save, Search, ShieldCheck, Lock, Copy, Download, Check, Flag, DollarSign } from 'lucide-react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar, Legend } from 'recharts';
import { useQueryClient } from '@tanstack/react-query';
import { useGetAdminGame, getGetAdminGameQueryKey, getAdminGame, getGetAdminAssetUrl, type AdminGame, type AdminCommandStage } from '@workspace/sims-api-client-react';
import { arr, copyText, fmt, formatSpread, isObj, jobActive, label, num, obj, spreadText, str, totalText, when, winPct, useAdminState, useFlash, useRunCommand, type Doc } from './lib';
import { AutoTable, ConfirmButton, DocView, Empty, ErrorBox, JobsList, KV, Modal, PageHead, Panel, Pill, Skel, tone } from './ui';
import { StageStrip } from './pages';
import { Fold } from './ui';
import { Scenarios } from './maintenance';
import { STATUS_TONE, gameStatus } from './status';
import { ScoreLine } from './score-line';
import { LeanCards, topLean } from '@/components/lean-cards';
import { BoxScore } from '@/components/box-score';
import { KitProjection, PlayerRoles, TdLeans } from './phase14';

const UNITS = ['QB', 'RB', 'WR', 'TE', 'OL', 'EDGE', 'IDL', 'LB', 'CB', 'S'] as const;
const DEPTH: Record<string, number> = { QB: 2, RB: 3, WR: 5, TE: 3, OL: 6, EDGE: 4, IDL: 4, LB: 4, CB: 5, S: 4 };
const MAIN_STATS = ['passing_yards', 'rushing_yards', 'receiving_yards', 'receptions'];
const TIERS = ['', 'elite', 'starter', 'backup'];

type PlayerIn = { team: string; player_name: string; status: 'in' | 'out'; tier: string; share_multiplier: number; situational_shares?: Record<string, number> };
const SITU_SITS = ['inside5', 'inside10', 'short', 'two_minute', 'redzone'] as const;
const SITU_KINDS = ['carries', 'targets'] as const;
const SITU_KEYS = new Set(SITU_SITS.flatMap((s) => SITU_KINDS.map((k) => `${s}_${k}_share`)));
function cleanSitu(v: unknown): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(obj(v))) { const n = num(x); if (SITU_KEYS.has(k) && n !== null && n >= 0 && n <= 1) out[k] = n; }
  return Object.keys(out).length ? out : undefined;
}
type Form = { qbs: Record<string, string>; qbsArray: boolean; players: Record<string, PlayerIn>; weather: { temperature: string; wind: string; precipitation: string; roof: string }; manual_spread: string; manual_total: string };

const pkey = (team: string, name: string) => `${team}|${name}`;
const unitOf = (r: Doc) => { const u = str(r.display_unit || r.position).toUpperCase(); return (UNITS as readonly string[]).includes(u) ? u : u === 'DL' || u === 'DT' ? 'IDL' : u === 'DE' ? 'EDGE' : ['FS', 'SS'].includes(u) ? 'S' : ['T', 'G', 'C', 'OT', 'OG'].includes(u) ? 'OL' : u || 'OTHER'; };

function toForm(inp: Doc): Form {
  const rawQ = inp.qbs;
  const qbs: Record<string, string> = {};
  if (Array.isArray(rawQ)) for (const q of arr(rawQ)) qbs[str(q.team)] = str(q.player_name ?? q.name);
  else for (const [t, v] of Object.entries(obj(rawQ))) qbs[t] = isObj(v) ? str(v.player_name ?? v.name) : str(v);
  const players: Record<string, PlayerIn> = {};
  for (const p of arr(inp.players)) {
    players[pkey(str(p.team), str(p.player_name))] = { team: str(p.team), player_name: str(p.player_name), status: str(p.status) === 'out' ? 'out' : 'in', tier: str(p.tier), share_multiplier: num(p.share_multiplier) ?? 1, ...(cleanSitu(p.situational_shares) ? { situational_shares: cleanSitu(p.situational_shares) } : {}) };
  }
  const w = obj(inp.weather);
  return { qbs, qbsArray: Array.isArray(rawQ), players, weather: { temperature: str(w.temperature), wind: str(w.wind), precipitation: str(w.precipitation), roof: str(w.roof) }, manual_spread: str(inp.manual_spread), manual_total: str(inp.manual_total) };
}
function fromForm(f: Form): Doc {
  const n = (s: string) => (s.trim() === '' ? null : Number(s));
  return {
    qbs: f.qbsArray ? Object.entries(f.qbs).map(([team, player_name]) => ({ team, player_name })) : { ...f.qbs },
    players: Object.values(f.players).map(({ situational_shares, ...p }) => { const ss = cleanSitu(situational_shares); return { ...p, tier: p.tier ?? '', ...(ss ? { situational_shares: ss } : {}) }; }),
    weather: { temperature: n(f.weather.temperature), wind: n(f.weather.wind), precipitation: n(f.weather.precipitation), roof: f.weather.roof || null },
    manual_spread: n(f.manual_spread), manual_total: n(f.manual_total),
  };
}

export function AdminGamePage({ id }: { id: string }) {
  const q = useGetAdminGame(id, {
    query: { queryKey: getGetAdminGameQueryKey(id), enabled: !!id, refetchInterval: (qq) => (arr((qq.state.data as AdminGame | undefined)?.jobs).some(jobActive) ? 2000 : 15000) },
  });
  const st = useAdminState();
  if (q.isLoading) return <div className="flex flex-col gap-3"><Skel h={50} /><Skel h={260} /><Skel h={180} /></div>;
  if (q.isError || !q.data) return <div className="flex flex-col gap-3"><Back /><ErrorBox error={q.error} retry={() => q.refetch()} what={`game ${id}`} /></div>;
  return <GameBody id={id} d={q.data} lockOwner={st.data?.lock_owner} stateGame={arr(st.data?.games).find((g) => str(g.game_id) === id)} />;
}

function Back() { return <Link href="/games" className="adm-btn sm self-start" data-testid="link-back-games"><ArrowLeft size={12} />Games</Link>; }


function GameBody({ id, d, lockOwner, stateGame }: { id: string; d: AdminGame; lockOwner?: string; stateGame?: Doc }) {
  const g = obj(d.game);
  const away = str(g.away_team ?? stateGame?.away_team);
  const home = str(g.home_team ?? stateGame?.home_team);
  const { run, isBusy } = useRunCommand();
  const finalDue = !!stateGame?.final_due;
  const locked = !!(g.locked ?? stateGame?.locked);

  // Inputs form: initialized from server, re-synced only while clean, so polling never clobbers edits.
  const [form, setForm] = useState<Form>(() => toForm(obj(d.inputs)));
  const [dirty, setDirty] = useState(false);
  const editVersion = useRef(0);
  const saving = useRef(false);
  const serverSig = JSON.stringify(d.inputs ?? {});
  const lastSig = useRef(serverSig);
  const lastId = useRef(id);
  useEffect(() => {
    if (lastId.current !== id) { editVersion.current++; lastId.current = id; lastSig.current = serverSig; setForm(toForm(obj(d.inputs))); setDirty(false); return; }
    if (!dirty && serverSig !== lastSig.current) { lastSig.current = serverSig; setForm(toForm(obj(d.inputs))); }
  }, [id, serverSig, dirty, d.inputs]);
  const edit = useCallback((fn: (f: Form) => Form) => { editVersion.current++; setForm(fn); setDirty(true); }, []);
  const qc = useQueryClient();
  const flash = useFlash();
  // Server replaced saved inputs (scenario load / reset). Rehydrate only if no edit happened since the request began.
  const applyServerInputs = async (returned: Doc | undefined, version: number) => {
    const queryKey = getGetAdminGameQueryKey(id);
    let inputs = returned;
    if (!inputs) {
      try { inputs = obj((await qc.fetchQuery({ queryKey, queryFn: () => getAdminGame(id), staleTime: 0 })).inputs); }
      catch { flash('bad', 'Inputs were replaced on the server but could not be reloaded. Reload the page before editing.'); return; }
    }
    await qc.cancelQueries({ queryKey });
    qc.setQueryData<AdminGame>(queryKey, (p) => (p ? { ...p, inputs: inputs as Doc } : p));
    if (version !== editVersion.current) {
      flash('warn', 'Server inputs were replaced, but you made newer edits during the request. Your edits are kept and unsaved; Discard to see the server inputs.');
      setDirty(true);
      return;
    }
    lastSig.current = JSON.stringify(inputs);
    setForm(toForm(inputs));
    setDirty(false);
  };
  const save = async (action: 'save_inputs' | 'simulate') => {
    if (saving.current) return;
    saving.current = true;
    const version = editVersion.current;
    const inputs = fromForm(form);
    try {
      if (action === 'simulate') {
        const saved = await run({ action: 'save_inputs', game_id: id, inputs });
        if (!saved) return;
      }
      const res = await run({ action, game_id: id, inputs });
      if (res && version === editVersion.current) {
        // The acknowledged snapshot is already the form on screen. Do not
        // rebuild every roster control in an effect just to mark it clean.
        lastSig.current = JSON.stringify(inputs);
        setDirty(false);
      }
    } finally {
      saving.current = false;
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Back />
      <PageHead kicker={when(g.kickoff ?? stateGame?.kickoff)} title={<>{away} <span style={{ color: 'var(--sl-muted)' }}>@</span> {home}</>}
        right={<><ScoreLine g={stateGame} away={away} home={home} testid="status-score" />{stateGame?.published_at ? <Pill v="Published (official)" t="lock" testid="status-locked" /> : <Pill v="Not published" />}{dirty && <Pill v="unsaved edits" t="warn" testid="status-dirty" />}</>} />
      {finalDue && (
        <div className="adm-final p-3 flex flex-wrap items-center gap-3 adm-flash" data-testid="banner-game-final-due">
          <Flag size={16} /><b className="sl-serif text-[1.1rem] flex-1">Final stage is due.</b>
          <button className="adm-btn !bg-[#fbfcf7] !text-[#7c2f1c] !border-transparent" disabled={isBusy('stage', id)} onClick={() => run({ action: 'stage', game_id: id, stage: 'final' })} data-testid="button-run-final">Run Final now</button>
        </div>
      )}
      {!!g.historical && <div className="adm-alert warn">Historical game — read-only. No current roster or inputs are substituted.</div>}
      <GameFolds id={id} d={d} g={g} away={away} home={home} locked={locked} dirty={dirty} lockOwner={lockOwner} stateGame={stateGame}
        inputs={() => <InputsTab d={d} form={form} edit={edit} away={away} home={home} dirty={dirty} onSave={save} isBusy={isBusy} id={id} reset={() => { editVersion.current++; lastSig.current = serverSig; setForm(toForm(obj(d.inputs))); setDirty(false); }} />}
        scenarios={() => <Scenarios id={id} dirty={dirty} getVersion={() => editVersion.current} onApplied={applyServerInputs} />}
        lock={() => <LockTab id={id} form={form} lockOwner={lockOwner} locked={locked} dirty={dirty} away={away} home={home} />} />
    </div>
  );
}

function marketLine(d: AdminGame, g: Doc, stateGame?: Doc): { spread: number | null; total: number | null } {
  const last = arr(d.line_history).slice(-1)[0] ?? {};
  const pick = (...v: unknown[]) => { for (const x of v) { const n = num(x); if (n !== null) return n; } return null; };
  return {
    spread: pick(stateGame?.market_spread, last.market_spread, last.home_spread, last.spread),
    total: pick(stateGame?.market_total, last.market_total, last.total),
  };
}
const signed = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(1)}`;

function GameFolds({ id, d, g, away, home, locked, dirty, lockOwner, stateGame, inputs, scenarios, lock }: {
  id: string; d: AdminGame; g: Doc; away: string; home: string; locked: boolean; dirty: boolean; lockOwner?: string; stateGame?: Doc; inputs: () => ReactNode; scenarios: () => ReactNode; lock: () => ReactNode;
}) {
  const hist = !!g.historical;
  const sum = obj(obj(d.result).summary);
  const mkt = marketLine(d, g, stateGame);
  const st = stateGame ? gameStatus(stateGame) : locked ? 'Published' : 'Scheduled';
  const summaryLine = d.result
    ? `${away} ${fmt(sum.away_points_median)} - ${home} ${fmt(sum.home_points_median)} · ${home} win ${winPct(sum.win_probability_home)} · Spread model ${spreadText(sum.projected_margin, home, away)} / mkt ${formatSpread(home, away, mkt.spread, home)} · Total model ${totalText(sum.projected_total)} / mkt ${mkt.total === null ? 'n/a' : mkt.total.toFixed(1)}`
    : 'Not simulated yet';
  const lean = topLean(d.leans);
  return (
    <div className="flex flex-col gap-2" data-testid="game-folds">
      <Fold id="summary" title="Summary" summary={summaryLine} right={<Pill v={st} t={STATUS_TONE[st]} testid="status-game" />}>{() => <ResultsTab d={d} part="summary" />}</Fold>
      <Fold id="leans" title="Leans" summary={lean ? `${str(lean.pick)} · ${str(lean.strength)}` : 'No lean'}>{() => <><LeanCards leans={d.leans} idPrefix="admin-lean" /><TdLeans result={d.result} tdLeans={(d as unknown as Doc).td_leans} /></>}</Fold>
      <Fold id="box" title="Projected box score" summary={d.result ? 'Passing, rushing, receiving' : 'Needs a sim'}>{() => <BoxScore players={obj(d.result).players} summary={obj(obj(d.result).summary)} away={away} home={home} idPrefix="admin-box" />}</Fold>
      <Fold id="roles" title="Player roles" summary="Snap-share proxy, situational usage">{() => <PlayerRoles result={d.result} />}</Fold>
      <Fold id="market" title="Market & line history" summary={`${arr(d.line_history).length} snapshots`}>{() => <MarketTab d={d} id={id} part="lines" />}</Fold>
      <Fold id="props" title="Player props" summary={`${arr(d.props).length} quotes`}>{() => <fieldset disabled={hist}><MarketTab d={d} id={id} part="props" /></fieldset>}</Fold>
      <Fold id="inputs" title="Inputs & injuries" summary={dirty ? 'Unsaved edits' : 'Quarterbacks, availability, weather'} tone={dirty ? 'open' : ''}>{() => <fieldset disabled={hist} className="flex flex-col gap-4">{inputs()}</fieldset>}</Fold>
      <Fold id="scenarios" title="Scenarios & defaults" summary="Save, load, reset inputs">{() => <fieldset disabled={hist}>{scenarios()}</fieldset>}</Fold>
      <Fold id="matchup" title="Matchup facts" summary="Changes vs baseline, availability, carries">{() => <ResultsTab d={d} part="matchup" />}</Fold>
      <Fold id="lock" title="Publish pick (official)" summary={locked ? 'Published (official)' : lockOwner === 'web' ? 'Review, then publish' : 'Pick writer unavailable'}>{() => <fieldset disabled={hist}>{lock()}</fieldset>}</Fold>
      <Fold id="kit" title="Post kit" summary={d.kit ? 'Kit ready' : 'No kit yet'}>{() => <KitTab d={d} id={id} />}</Fold>
      <Fold id="shadow" title="Shadow (private)" tone="private" summary="Never public">{() => <fieldset disabled={hist}><MarketTab d={d} id={id} part="shadow" /></fieldset>}</Fold>
      <Fold id="history" title="History & logs" summary={`${arr(d.jobs).length} runs`}>{() => <fieldset disabled={hist} className="flex flex-col gap-4"><WorkflowTab d={d} id={id} /></fieldset>}</Fold>
    </div>
  );
}

/* ---------------- Inputs ---------------- */
function InputsTab({ d, form, edit, away, home, dirty, onSave, isBusy, id, reset }: {
  d: AdminGame; form: Form; edit: (fn: (f: Form) => Form) => void; away: string; home: string; dirty: boolean; onSave: (a: 'save_inputs' | 'simulate') => void; isBusy: (a: string, g?: string) => boolean; id: string; reset: () => void;
}) {
  const roster = useMemo(() => arr(d.roster), [d.roster]);
  const teams = useMemo(() => [away, home].filter(Boolean), [away, home]);
  const qbsByTeam = (t: string) => roster.filter((r) => str(r.team) === t && unitOf(r) === 'QB').sort((a, b) => (num(b.expected_snap_share) ?? 0) - (num(a.expected_snap_share) ?? 0));
  return (
    <>
      <div className="grid md:grid-cols-[1fr_1.2fr] gap-4">
        <Panel title="Quarterbacks">
          <div className="grid grid-cols-2 gap-3">
            {teams.map((t) => {
              const opts = qbsByTeam(t);
              const cur = form.qbs[t] ?? '';
              return (
                <label key={t} className="min-w-0"><span className="sl-label">{t} starter</span>
                  <select className="adm-in w-full" value={cur} onChange={(e) => edit((f) => ({ ...f, qbs: { ...f.qbs, [t]: e.target.value } }))} data-testid={`select-qb-${t}`}>
                    <option value="">Model default</option>
                    {cur && !opts.some((o) => str(o.player_name) === cur) && <option value={cur}>{cur}</option>}
                    {opts.map((o) => <option key={str(o.player_id ?? o.player_name)} value={str(o.player_name)}>{str(o.player_name)}{o.is_out ? ' (out)' : ''}</option>)}
                  </select>
                </label>
              );
            })}
          </div>
        </Panel>
        <Panel title="Weather, roof & manual lines">
          <div className="grid grid-cols-3 gap-2">
            <Field l="Temp F"><input className="adm-in w-full" type="number" value={form.weather.temperature} onChange={(e) => edit((f) => ({ ...f, weather: { ...f.weather, temperature: e.target.value } }))} data-testid="input-temperature" /></Field>
            <Field l="Wind mph"><input className="adm-in w-full" type="number" value={form.weather.wind} onChange={(e) => edit((f) => ({ ...f, weather: { ...f.weather, wind: e.target.value } }))} data-testid="input-wind" /></Field>
            <Field l="Precip"><input className="adm-in w-full" type="number" step="0.05" value={form.weather.precipitation} onChange={(e) => edit((f) => ({ ...f, weather: { ...f.weather, precipitation: e.target.value } }))} data-testid="input-precip" /></Field>
            <Field l="Roof"><select className="adm-in w-full" value={form.weather.roof} onChange={(e) => edit((f) => ({ ...f, weather: { ...f.weather, roof: e.target.value } }))} data-testid="select-roof">
              <option value="">Default</option>{['outdoors', 'dome', 'closed', 'open'].map((r) => <option key={r}>{r}</option>)}
              {form.weather.roof && !['outdoors', 'dome', 'closed', 'open'].includes(form.weather.roof) && <option>{form.weather.roof}</option>}
            </select></Field>
            <Field l={`Spread (${home})`}><input className="adm-in w-full" type="number" step="0.5" value={form.manual_spread} onChange={(e) => edit((f) => ({ ...f, manual_spread: e.target.value }))} data-testid="input-manual-spread" /></Field>
            <Field l="Total"><input className="adm-in w-full" type="number" step="0.5" value={form.manual_total} onChange={(e) => edit((f) => ({ ...f, manual_total: e.target.value }))} data-testid="input-manual-total" /></Field>
          </div>
        </Panel>
      </div>
      <RosterEditor roster={roster} players={form.players} edit={edit} teams={teams} />
      <div className="sticky bottom-16 lg:bottom-3 z-20 adm-panel p-2 flex flex-wrap items-center gap-2 shadow-md">
        <span className="text-[.74rem] flex-1 min-w-[8rem]" style={{ color: 'var(--sl-muted)' }}>{dirty ? `${Object.keys(form.players).length} player overrides, unsaved` : 'Inputs match server'}</span>
        <button className="adm-btn" disabled={!dirty} onClick={reset} data-testid="button-reset-inputs">Discard</button>
        <button className="adm-btn" disabled={isBusy('save_inputs', id) || isBusy('simulate', id)} onClick={() => onSave('save_inputs')} data-testid="button-save-inputs"><Save size={13} />Save</button>
        <button className="adm-btn teal" disabled={isBusy('save_inputs', id) || isBusy('simulate', id)} onClick={() => onSave('simulate')} data-testid="button-simulate"><Play size={13} />Save & Sim game</button>
      </div>
    </>
  );
}
function Field({ l, children }: { l: string; children: ReactNode }) { return <label className="min-w-0"><span className="sl-label">{l}</span>{children}</label>; }

/** Explicit owner role grants. Percent in UI, 0..1 stored; blank removes the key. Never inferred. */
function SituEditor({ value, onChange, pid }: { value?: Record<string, number>; onChange: (v: Record<string, number> | undefined) => void; pid: string }) {
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(value ?? {}).map(([k, v]) => [k, String(Number((v * 100).toFixed(2)))])));
  const bad = (t: string) => t.trim() !== '' && !(Number.isFinite(Number(t)) && Number(t) >= 0 && Number(t) <= 100);
  const set = (k: string, t: string) => {
    setDraft((d) => ({ ...d, [k]: t }));
    if (bad(t)) return;
    const next = { ...(value ?? {}) };
    if (t.trim() === '') delete next[k]; else next[k] = Number(t) / 100;
    onChange(Object.keys(next).length ? next : undefined);
  };
  const anyBad = Object.values(draft).some(bad);
  return (
    <div className="flex flex-col gap-2 py-1">
      <div className="text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>Situational share overrides, % of team. Blank uses the model. Explicit grants only; saved with Save.</div>
      <div className="grid grid-cols-[auto_1fr_1fr] sm:grid-cols-[auto_repeat(2,7rem)] gap-x-2 gap-y-1 items-center sl-mono text-[.68rem]">
        <span></span>{SITU_KINDS.map((k) => <span key={k} className="sl-label !mb-0">{k}</span>)}
        {SITU_SITS.map((s) => (<Fragment key={s}>
          <span>{s.replace('_', ' ')}</span>
          {SITU_KINDS.map((k) => { const key = `${s}_${k}_share`; const t = draft[key] ?? ''; return (
            <input key={key} className="adm-in sm w-full text-right" type="number" min="0" max="100" step="0.5" placeholder="model" value={t}
              style={bad(t) ? { borderColor: '#b5452a' } : undefined} aria-invalid={bad(t)} onChange={(e) => set(key, e.target.value)} data-testid={`input-situ-${pid}-${key}`} />); })}
        </Fragment>))}
      </div>
      {anyBad && <span className="adm-neg text-[.7rem]">Enter 0 to 100. Out-of-range values are not applied.</span>}
    </div>
  );
}

const RosterEditor = memo(function RosterEditor({ roster, players, edit, teams }: { roster: Doc[]; players: Form['players']; edit: (fn: (f: Form) => Form) => void; teams: string[] }) {
  const [team, setTeam] = useState(teams[0] ?? '');
  const [unit, setUnit] = useState<string>('ALL');
  const [qs, setQs] = useState('');
  const [deep, setDeep] = useState<Record<string, boolean>>({});
  const [openSitu, setOpenSitu] = useState<string | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, Doc[]>();
    for (const r of roster) {
      if (team && str(r.team) !== team) continue;
      if (qs && !str(r.player_name).toLowerCase().includes(qs.toLowerCase())) continue;
      const u = unitOf(r);
      if (unit !== 'ALL' && u !== unit) continue;
      if (!m.has(u)) m.set(u, []);
      m.get(u)!.push(r);
    }
    for (const rows of m.values()) rows.sort((a, b) => (num(b.expected_snap_share) ?? 0) - (num(a.expected_snap_share) ?? 0));
    const order = [...UNITS, ...[...m.keys()].filter((k) => !(UNITS as readonly string[]).includes(k))];
    return order.filter((u) => m.has(u)).map((u) => [u, m.get(u)!] as const);
  }, [roster, team, unit, qs]);
  const setP = (r: Doc, patch: Partial<PlayerIn>) => edit((f) => {
    const k = pkey(str(r.team), str(r.player_name));
    const base: PlayerIn = f.players[k] ?? { team: str(r.team), player_name: str(r.player_name), status: r.is_out ? 'out' : 'in', tier: '', share_multiplier: 1 };
    return { ...f, players: { ...f.players, [k]: { ...base, ...patch } } };
  });
  return (
    <Panel title="Roster & availability" pad={false} right={<span className="sl-mono text-[.66rem]" style={{ color: 'var(--sl-muted)' }}>{roster.length} rows</span>}>
      <div className="p-3 flex flex-wrap gap-2 items-center border-b" style={{ borderColor: 'var(--sl-line)' }}>
        <div className="adm-seg">{teams.map((t) => <button key={t} className={team === t ? 'on' : ''} onClick={() => setTeam(t)} data-testid={`button-team-${t}`}>{t}</button>)}</div>
        <div className="relative flex-1 min-w-[10rem]"><Search size={13} className="absolute left-2 top-2.5" style={{ color: 'var(--sl-muted)' }} />
          <input className="adm-in w-full !pl-7" placeholder="Search player" value={qs} onChange={(e) => setQs(e.target.value)} data-testid="input-roster-search" /></div>
        <div className="flex gap-1 overflow-x-auto w-full sm:w-auto">
          {['ALL', ...UNITS].map((u) => <button key={u} className={`adm-pill ${unit === u ? 'lock' : ''}`} onClick={() => setUnit(u)} data-testid={`filter-unit-${u}`}>{u}</button>)}
        </div>
      </div>
      {!groups.length && <div className="p-3"><Empty title="No players match">{roster.length ? 'Clear the search or unit filter.' : 'The roster for this game has not been loaded. Run the weekly pull.'}</Empty></div>}
      {groups.map(([u, rows]) => {
        const lim = deep[u] || qs ? rows.length : DEPTH[u] ?? 4;
        return (
          <div key={u} className="border-b last:border-0" style={{ borderColor: 'var(--sl-line)' }}>
            <div className="px-3 pt-2 flex items-center gap-2"><b className="sl-mono text-[.72rem]" style={{ color: 'var(--sl-forest)' }}>{u}</b><span className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>{rows.length}</span></div>
            <div className="adm-scroll"><table className="sl-table">
              <thead><tr><th>Player</th><th className="num">Snap</th><th>Quality</th><th>Injury</th><th>Avail</th><th>Tier</th><th className="num">Share x</th><th>Roles</th></tr></thead>
              <tbody>
                {rows.slice(0, lim).map((r) => {
                  const k = pkey(str(r.team), str(r.player_name));
                  const o = players[k];
                  const out = o ? o.status === 'out' : !!r.is_out;
                  const pid = str(r.player_id ?? k);
                  const nSitu = Object.keys(o?.situational_shares ?? {}).length;
                  return (<Fragment key={pid}>
                    <tr style={o ? { background: '#f3f0e2' } : undefined}>
                      <td className="!whitespace-normal min-w-[9rem]"><span style={out ? { textDecoration: 'line-through', color: 'var(--sl-muted)' } : undefined}>{str(r.player_name)}</span> <span className="text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>{str(r.position)}</span>
                        {!!num(r.new_team_game) && <div title="Usage × remains a per-player override on top of the automatic prior. A trade does not confirm the starting QB."><Pill v={`New team, game ${num(r.new_team_game)}`} t="warn" /></div>}
                      </td>
                      <td className="num">{num(r.expected_snap_share) !== null ? `${((num(r.expected_snap_share) ?? 0) * 100).toFixed(0)}%` : '–'}</td>
                      <td>{fmt(r.quality_source)}</td>
                      <td>{r.injury_status ? <Pill v={str(r.injury_status)} t={tone(r.injury_status) || 'warn'} /> : '–'}</td>
                      <td><div className="adm-seg">
                        <button className={!out ? 'on' : ''} onClick={() => setP(r, { status: 'in' })} data-testid={`button-in-${pid}`}>In</button>
                        <button className={out ? 'on out' : ''} onClick={() => setP(r, { status: 'out' })} data-testid={`button-out-${pid}`}>Out</button>
                      </div></td>
                      <td><select className="adm-in sm" value={o?.tier ?? ''} onChange={(e) => setP(r, { tier: e.target.value })} data-testid={`select-tier-${pid}`}>
                        {TIERS.map((t) => <option key={t} value={t}>{t || 'auto'}</option>)}
                      </select></td>
                      <td className="num"><input className="adm-in sm w-16 text-right" type="number" step="0.05" min="0" value={o?.share_multiplier ?? 1} onChange={(e) => setP(r, { share_multiplier: Number(e.target.value) })} data-testid={`input-share-${pid}`} /></td>
                      <td><button className={`adm-btn sm ${nSitu ? 'teal' : ''}`} onClick={() => setOpenSitu(openSitu === pid ? null : pid)} aria-expanded={openSitu === pid} data-testid={`button-situ-${pid}`}>{nSitu ? `${nSitu} set` : 'Set'}</button></td>
                    </tr>
                    {openSitu === pid && <tr><td colSpan={8} className="!whitespace-normal" style={{ background: '#f7f6ec' }}>
                      <SituEditor value={o?.situational_shares} onChange={(ss) => setP(r, { situational_shares: ss })} pid={pid} />
                    </td></tr>}
                  </Fragment>);
                })}
              </tbody>
            </table></div>
            {rows.length > lim && <button className="adm-btn sm m-2" onClick={() => setDeep({ ...deep, [u]: true })} data-testid={`button-depth-${u}`}>Show depth (+{rows.length - lim})</button>}
            {deep[u] && !qs && rows.length > (DEPTH[u] ?? 4) && <button className="adm-btn sm m-2" onClick={() => setDeep({ ...deep, [u]: false })}>Starters only</button>}
          </div>
        );
      })}
    </Panel>
  );
});

/* ---------------- Results ---------------- */
function DistChart({ dist }: { dist: unknown }) {
  const D: Doc = Array.isArray(dist) ? arr(dist).reduce<Doc>((groups,row) => {
    const team = str(row.team);
    groups[team] = { ...obj(groups[team]), [str(row.score)]:row.probability };
    return groups;
  },{}) : obj(dist);
  const series = Object.entries(D).filter(([, v]) => Array.isArray(v) || isObj(v));
  if (!series.length) return Object.keys(D).length ? <KV data={D} /> : <span className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>No distribution stored.</span>;
  // score -> probability maps or raw sample arrays, bucketed for display.
  const buckets = new Map<number, Doc>();
  const pct: Doc[] = [];
  for (const [team, v] of series) {
    if (Array.isArray(v) && v.every((x) => typeof x === 'number')) {
      const s = [...(v as number[])].sort((a, b) => a - b);
      const p = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
      pct.push({ team, n: s.length, p10: p(0.1), p25: p(0.25), median: p(0.5), p75: p(0.75), p90: p(0.9) });
      for (const x of s) { const b = Math.floor(x / 3) * 3; const row = buckets.get(b) ?? { score: b }; row[team] = ((num(row[team]) ?? 0) + 1 / s.length); buckets.set(b, row); }
    } else if (isObj(v)) {
      for (const [k, p] of Object.entries(v)) { const sc = num(k); const pr = num(p); if (sc === null || pr === null) continue; const row = buckets.get(sc) ?? { score: sc }; row[team] = pr; buckets.set(sc, row); }
    } else if (Array.isArray(v)) {
      for (const r of arr(v)) { const sc = num(r.score ?? r.points ?? r.x); const pr = num(r.p ?? r.prob ?? r.probability ?? r.pct ?? r.y); if (sc === null || pr === null) continue; const row = buckets.get(sc) ?? { score: sc }; row[team] = pr; buckets.set(sc, row); }
    }
  }
  const data = [...buckets.values()].sort((a, b) => (num(a.score) ?? 0) - (num(b.score) ?? 0));
  const colors = ['#1e3a2f', '#c8643b', '#176a62', '#627b79'];
  return (
    <div className="flex flex-col gap-2">
      {data.length > 0 && (
        <div className="h-52"><ResponsiveContainer><BarChart data={data} barGap={0}>
          <CartesianGrid stroke="#e3eae1" vertical={false} /><XAxis dataKey="score" tick={{ fontSize: 10, fontFamily: 'DM Mono' }} /><YAxis tick={{ fontSize: 10, fontFamily: 'DM Mono' }} tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`} width={34} />
          <Tooltip formatter={(v: number) => `${(v * 100).toFixed(1)}%`} /><Legend wrapperStyle={{ fontSize: 11 }} />
          {series.map(([t], i) => <Bar key={t} dataKey={t} fill={colors[i % 4]} radius={[2, 2, 0, 0]} />)}
        </BarChart></ResponsiveContainer></div>
      )}
      {pct.length > 0 && <AutoTable rows={pct} testid="table-dist-pct" />}
    </div>
  );
}

function deltas(a: Doc, b: Doc): Doc[] {
  const out: Doc[] = [];
  for (const [k, v] of Object.entries(a)) {
    const x = num(v); const y = num(b[k]);
    if (x !== null && y !== null && typeof v !== 'boolean') out.push({ metric: label(k), current: x, baseline: y, delta: Number((x - y).toFixed(2)) });
  }
  return out.sort((p, q) => Math.abs(num(q.delta) ?? 0) - Math.abs(num(p.delta) ?? 0));
}

function ResultsTab({ d, part }: { d: AdminGame; part: 'summary' | 'matchup' }) {
  const r = d.result ? obj(d.result) : null;
  const [qs, setQs] = useState('');
  if (!r) return <Empty title="Not simulated yet">Save inputs and run Sim game. Results appear here when the durable job completes.</Empty>;
  const sum = obj(r.summary);
  const base = d.baseline ? obj(d.baseline) : null;
  const players = arr(r.players).filter((p) => !qs || str(p.player_name ?? p.name).toLowerCase().includes(qs.toLowerCase()));
  const teamStats = arr(sum.team_stats ?? r.team_stats);
  const avail = obj(d.availability);
  const cmpUnits = arr(avail.units), cmpTeams = arr(avail.teams);
  const cmpPlayers = [...arr(avail.players)].sort((a, b) => Math.abs(num(b.Change) ?? 0) - Math.abs(num(a.Change) ?? 0));
  if (part === 'matchup') return (
    <>
      <Panel title="Team baseline deltas">
        {cmpTeams.length ? <AutoTable rows={cmpTeams} cols={['Team', 'Metric', 'Baseline', 'Current', 'Change']} testid="table-baseline-deltas" />
          : base ? <AutoTable rows={deltas(sum, obj(base.summary))} testid="table-baseline-deltas" /> : <span className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>No baseline run to compare against.</span>}
      </Panel>
    </>
  );
  return (
    <>
      <Panel title="Provenance">
        <KV data={{ simmed_at: r.simmed_at, bundle_id: r.bundle_id, model_version: r.model_version }} testid="kv-provenance" />
      </Panel>
      <Panel title="Summary">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3 pb-3 border-b" style={{ borderColor: 'var(--sl-line)' }}>
          <div><span className="sl-label">Model Spread</span><span className="sl-serif text-[1.3rem] font-semibold" data-testid="text-model-spread">{spreadText(sum.projected_margin, str(sum.home_team), str(sum.away_team))}</span></div>
          <div><span className="sl-label">Model Total</span><span className="sl-serif text-[1.3rem] font-semibold" data-testid="text-model-total">{totalText(sum.projected_total)}</span></div>
          <div><span className="sl-label">Home Win</span><span className="sl-serif text-[1.3rem] font-semibold">{winPct(sum.win_probability_home)}</span></div>
          <div><span className="sl-label">Median score</span><span className="sl-serif text-[1.3rem] font-semibold">{str(sum.away_team)} {fmt(sum.away_points_median)} – {str(sum.home_team)} {fmt(sum.home_points_median)}</span></div>
        </div>
        <KV data={Object.fromEntries(Object.entries(sum).filter(([k]) => !['projected_margin', 'projected_total', 'win_probability_home', 'home_points_median', 'away_points_median', 'home_team', 'away_team'].includes(k)))} testid="kv-summary" />
      </Panel>
      <Panel title="Team score distribution"><DistChart dist={r.distribution} /></Panel>
      {teamStats.length > 0 && <Panel title="Team stats"><AutoTable rows={teamStats} testid="table-team-stats" /></Panel>}
      {!teamStats.length && <Panel title="Team stats"><AutoTable rows={['away','home'].map(side => ({
        Team:sum[`${side}_team`], Points:sum[`${side}_points_median`],
        'Passing Yards':sum[`${side}_passing_yards_mean`], 'Rushing Yards':sum[`${side}_rushing_yards_mean`],
        Plays:sum[`${side}_offensive_plays_mean`], 'Pass Attempts':sum[`${side}_pass_attempts_median`],
        'Rush Attempts':sum[`${side}_rush_attempts_median`], Sacks:sum[`${side}_sacks_median`],
      }))} testid="table-team-stats" /></Panel>}
      <Panel title="Players" right={<input className="adm-in sm w-40" placeholder="Filter name" value={qs} onChange={(e) => setQs(e.target.value)} data-testid="input-player-filter" />}>
        <AutoTable rows={players} testid="table-players" />
      </Panel>
      {r.market !== undefined && <Panel title="Market at sim"><DocView doc={r.market} /></Panel>}
      {r.inputs !== undefined && <Panel title="Inputs used by this sim"><DocView doc={r.inputs} /></Panel>}
    </>
  );
}

/* ---------------- Market ---------------- */
function LineChartPanel({ rows }: { rows: Doc[] }) {
  const tk = ['captured_at', 'fetched_at', 'ts', 'time', 'at', 'created_at'].find((k) => rows.some((r) => r[k]));
  const keys = ['spread', 'home_spread', 'market_spread', 'total', 'market_total', 'model_spread', 'model_total'].filter((k) => rows.some((r) => num(r[k]) !== null));
  if (!rows.length) return <span className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>No line history captured.</span>;
  const data = rows.map((r, i) => ({ ...Object.fromEntries(keys.map((k) => [k, num(r[k])])), t: tk ? when(r[tk]) : `#${i + 1}` }));
  const colors: Record<string, string> = { market_spread: '#1e3a2f', market_total: '#c8643b', spread: '#1e3a2f', home_spread: '#1e3a2f', total: '#c8643b', model_spread: '#176a62', model_total: '#a8741a' };
  return (
    <div className="flex flex-col gap-2">
      {keys.length > 0 && <div className="h-56"><ResponsiveContainer><LineChart data={data}>
        <CartesianGrid stroke="#e3eae1" vertical={false} /><XAxis dataKey="t" tick={{ fontSize: 9, fontFamily: 'DM Mono' }} minTickGap={30} />
        <YAxis yAxisId="s" tick={{ fontSize: 10, fontFamily: 'DM Mono' }} width={32} /><YAxis yAxisId="t" orientation="right" tick={{ fontSize: 10, fontFamily: 'DM Mono' }} width={34} />
        <Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} />
        {keys.map((k) => <Line key={k} name={label(k)} yAxisId={k.includes('total') ? 't' : 's'} dataKey={k} stroke={colors[k]} strokeWidth={2} dot={false} type="stepAfter" strokeDasharray={k.startsWith('model') ? '4 3' : undefined} connectNulls />)}
      </LineChart></ResponsiveContainer></div>}
      <AutoTable rows={rows} testid="table-line-history" />
    </div>
  );
}

function PropForm({ roster, shadow, onSubmit, busy }: { roster: Doc[]; shadow?: boolean; onSubmit: (p: Doc) => Promise<unknown>; busy: boolean }) {
  const blank = { run_id: '', player_id: '', stat: '', line: '', over_price: '-110', under_price: '-110', book: '' };
  const [p, setP] = useState(blank);
  const players = useMemo(() => [...roster].filter((r) => ['QB', 'RB', 'WR', 'TE'].includes(unitOf(r))).sort((a, b) => str(a.player_name).localeCompare(str(b.player_name))), [roster]);
  const ok = p.player_id && p.stat && p.line !== '' && p.over_price !== '' && p.under_price !== '' && (!shadow || p.run_id);
  const submit = async () => {
    const prop: Doc = { player_id: p.player_id, stat: p.stat, line: p.stat === 'anytime_td' ? 0.5 : Number(p.line), over_price: Number(p.over_price), under_price: Number(p.under_price), book: p.book || null };
    if (shadow) prop.run_id = p.run_id;
    const r = await onSubmit(prop);
    if (r) setP(blank);
  };
  const pre = shadow ? 'shadow' : 'manual';
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 items-end">
      {shadow && <Field l="Run id"><input className="adm-in w-full" value={p.run_id} onChange={(e) => setP({ ...p, run_id: e.target.value })} data-testid={`input-${pre}-run`} /></Field>}
      <Field l="Player"><select className="adm-in w-full" value={p.player_id} onChange={(e) => setP({ ...p, player_id: e.target.value })} data-testid={`select-${pre}-player`}>
        <option value="">Select</option>{players.map((r) => <option key={str(r.player_id)} value={str(r.player_id)}>{str(r.player_name)} {str(r.team)}</option>)}</select></Field>
      <Field l="Stat"><select className="adm-in w-full" value={p.stat} onChange={(e) => setP({ ...p, stat: e.target.value, line: e.target.value === 'anytime_td' ? '0.5' : p.line })} data-testid={`input-${pre}-stat`}>
        <option value="">Select</option>{(shadow ? [...MAIN_STATS, 'anytime_td'] : MAIN_STATS).map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></Field>
      <Field l="Line"><input className="adm-in w-full" type="number" step="0.5" disabled={p.stat === 'anytime_td'} value={p.line} onChange={(e) => setP({ ...p, line: e.target.value })} data-testid={`input-${pre}-line`} /></Field>
      <Field l="Over"><input className="adm-in w-full" type="number" value={p.over_price} onChange={(e) => setP({ ...p, over_price: e.target.value })} data-testid={`input-${pre}-over`} /></Field>
      <Field l="Under"><input className="adm-in w-full" type="number" value={p.under_price} onChange={(e) => setP({ ...p, under_price: e.target.value })} data-testid={`input-${pre}-under`} /></Field>
      <Field l="Book"><input className="adm-in w-full" value={p.book} onChange={(e) => setP({ ...p, book: e.target.value })} data-testid={`input-${pre}-book`} /></Field>
      <button className="adm-btn pri" disabled={!ok || busy} onClick={submit} data-testid={`button-add-${pre}-prop`}>Add</button>
    </div>
  );
}

function MarketTab({ d, id, part }: { d: AdminGame; id: string; part: 'lines' | 'props' | 'shadow' }) {
  const { run, isBusy } = useRunCommand();
  return (
    <>
      {part === 'lines' && <Panel title="Line history"><LineChartPanel rows={arr(d.line_history)} /></Panel>}
      {part === 'props' && <Panel title="Props" right={
        <ConfirmButton className="adm-btn sm rust" disabled={isBusy('props', id) || num(d.prop_credits_per_game) === null} title="Paid props pull" confirmLabel="Spend credits"
          body={<>This calls the paid odds API for this game and costs an <b>estimated {fmt(d.prop_credits_per_game)} credits</b>. Check the credit schedule in Operations first.</>}
          onConfirm={() => run({ action: 'props', game_id: id, confirmed: true })} testid="button-pull-props"><DollarSign size={12} />Pull props (~{fmt(d.prop_credits_per_game)} credits)</ConfirmButton>}>
        {arr(d.props).length ? <AutoTable rows={arr(d.props)} testid="table-props" /> : <span className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>No props stored.</span>}
        <div className="mt-3 pt-3 border-t" style={{ borderColor: 'var(--sl-line)' }}><span className="sl-label">Manual prop (free)</span>
          <PropForm roster={arr(d.roster)} busy={isBusy('manual_prop', id)} onSubmit={(prop) => run({ action: 'manual_prop', game_id: id, prop })} /></div>
      </Panel>}
      {part === 'shadow' && <Panel title="Private shadow" right={<Pill v="never public" t="warn" />}>
        {arr(d.shadow).length ? <AutoTable rows={arr(d.shadow)} testid="table-shadow" /> : <span className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>No shadow props for this game.</span>}
        <div className="mt-3 pt-3 border-t" style={{ borderColor: 'var(--sl-line)' }}><span className="sl-label">Shadow prop</span>
          <PropForm shadow roster={arr(d.roster)} busy={isBusy('shadow_prop', id)} onSubmit={(prop) => run({ action: 'shadow_prop', game_id: id, prop })} /></div>
      </Panel>}
    </>
  );
}

/* ---------------- Publish pick (official) ---------------- */
function LockTab({ id, form, lockOwner, locked, dirty, away, home }: { id: string; form: Form; lockOwner?: string; locked: boolean; dirty: boolean; away: string; home: string }) {
  const { run, isBusy } = useRunCommand();
  const [review, setReview] = useState<Doc | null>(null);
  const [qbOk, setQbOk] = useState(false);
  const canWrite = lockOwner === 'web';
  const doReview = async () => {
    const res = await run({ action: 'review_lock', game_id: id, inputs: fromForm(form) }, 'Publish review ready');
    if (res && isObj((res as Doc).review)) { setReview((res as Doc).review as Doc); setQbOk(false); }
  };
  const rq = review ? obj(review.qbs) : {};
  const qbLine = [away, home].map((t) => `${t}: ${str(rq[t] ?? form.qbs[t], 'model default')}`).join('   ');
  return (
    <>
      {!canWrite && (
        <div className="adm-alert warn" data-testid="status-lock-legacy">
          <b>Pick writer is unavailable.</b> Only /admin can publish official picks. Reload and check Diagnostics before trying again.
        </div>
      )}
      {locked && <div className="adm-alert ok">An internal lock is retained. Only a successful public publication counts. Before kickoff, you may review and publish a new version; the last pre-kickoff publication counts. The original lock stays unchanged.</div>}
      {dirty && <div className="adm-alert warn">You have unsaved input edits. Review uses the inputs as currently shown, not what the server has saved.</div>}
      <Panel title="Review before publishing (official)" right={<button className="adm-btn pri" disabled={isBusy('review_lock', id)} onClick={doReview} data-testid="button-review-lock"><ShieldCheck size={13} />Run review</button>}>
        <p className="text-[.8rem]" style={{ color: 'var(--sl-muted)' }}>Review recomputes the pick against current inputs and line, then shows exactly what would be written. Nothing is published by reviewing. Publishing before kickoff makes the pick official.</p>
      </Panel>
      <Modal open={!!review} onClose={() => setReview(null)} title="Publish pick (official) review"
        footer={<>
          <button className="adm-btn" onClick={() => setReview(null)} data-testid="button-cancel-lock">Cancel</button>
          <button className="adm-btn rust" disabled={!canWrite || !qbOk || isBusy('lock', id)} title={!canWrite ? 'Pick writer unavailable' : undefined}
            onClick={async () => { if (!review) return; const r = await run({ action: 'lock', game_id: id, inputs: fromForm(form), review, confirmed: true }); if (r) setReview(null); }} data-testid="button-confirm-lock"><Lock size={13} />Publish pick (official)</button>
        </>}>
        {review && <DocView doc={review} testid="doc-review" />}
        <label className="flex items-start gap-2 p-2 rounded-md" style={{ background: '#f6ecd6' }}>
          <input type="checkbox" className="mt-1" checked={qbOk} onChange={(e) => setQbOk(e.target.checked)} data-testid="checkbox-qb-confirm" />
          <span className="text-[.8rem]">I confirm the starting quarterbacks: <b className="sl-mono">{qbLine}</b></span>
        </label>
        {!canWrite && <div className="adm-alert warn text-[.76rem]">Publish pick (official) disabled: lock_owner is {str(lockOwner, 'unknown')}.</div>}
      </Modal>
    </>
  );
}

/* ---------------- Kit ---------------- */
function KitTab({ d, id }: { d: AdminGame; id: string }) {
  const { run, isBusy } = useRunCommand();
  const flash = useFlash();
  const [copied, setCopied] = useState<number | null>(null);
  // Game.kit is the durable kit job row; posts/assets live in its result.
  const kitJob = d.kit ? obj(d.kit) : null;
  const kit = kitJob && isObj(kitJob.result) ? kitJob.result : null;
  const jobId = num(kitJob?.id);
  const kitDone = !!kitJob && tone(kitJob.status) === 'ok';
  const rawPosts = kit ? (kit.posts ?? kit.texts ?? kit.post) : null;
  const posts: { label: string; text: string }[] = Array.isArray(rawPosts)
    ? rawPosts.map((p, i) => (isObj(p) ? { label: str(p.label ?? p.kind ?? p.platform, `Post ${i + 1}`), text: str(p.text ?? p.body ?? p.content) } : { label: `Post ${i + 1}`, text: str(p) }))
    : isObj(rawPosts) ? Object.entries(rawPosts).map(([k, v]) => ({ label: label(k), text: isObj(v) ? str(v.text) : str(v) })) : typeof rawPosts === 'string' ? [{ label: 'Post', text: rawPosts }] : [];
  const assets = Array.isArray(kit?.assets) ? (kit!.assets as unknown[]).map((a) => (isObj(a) ? a : { name: str(a) })) : [];
  const rest = kit ? Object.fromEntries(Object.entries(kit).filter(([k]) => !['posts', 'texts', 'post', 'assets'].includes(k))) : {};
  return (
    <>
      <Panel title="Game-day kit" right={<>
        <button className="adm-btn teal" disabled={isBusy('kit', id)} onClick={() => run({ action: 'kit', game_id: id })} data-testid="button-build-kit">{kit ? 'Rebuild kit' : 'Build kit'}</button>
        <ConfirmButton className="adm-btn pri" disabled={jobId === null || !kitDone || isBusy('posted', id)} title="Mark as posted" body="Records that this kit went out publicly. Use only after the post is live." onConfirm={() => run({ action: 'posted', game_id: id, job_id: jobId ?? undefined, confirmed: true })} testid="button-mark-posted"><Check size={13} />Mark posted</ConfirmButton>
      </>}>
        {kitJob && <div className="flex items-center gap-2 mb-2 text-[.74rem]"><span className="sl-mono">kit job #{str(kitJob.id)}</span><Pill v={str(kitJob.status, 'unknown')} />{kitJob.error ? <span className="adm-neg">{fmt(kitJob.error)}</span> : null}</div>}
        {!kit && <Empty title={kitJob ? 'Kit not ready' : 'No kit yet'}>{kitJob ? 'The kit job has no result yet.' : 'Build one after the final stage. Rendering runs as a background job.'}</Empty>}
        <div className="flex flex-col gap-3">
          {posts.map((p, i) => (
            <div key={i} className="sl-lean" data-testid={`card-post-${i}`}>
              <div className="flex items-center gap-2 mb-1"><span className="sl-label !mb-0 flex-1">{p.label}</span>
                <span className={`sl-mono text-[.66rem] ${p.text.length > 280 ? 'adm-neg' : ''}`} data-testid={`text-count-${i}`}>{p.text.length} chars</span>
                <button className="adm-btn sm" onClick={async () => { const ok = await copyText(p.text); if (ok) { setCopied(i); setTimeout(() => setCopied(null), 1500); } else flash('bad', 'Clipboard unavailable; select the text manually.'); }} data-testid={`button-copy-${i}`}>
                  {copied === i ? <Check size={12} /> : <Copy size={12} />}{copied === i ? 'Copied' : 'Copy'}</button></div>
              <p className="text-[.84rem] whitespace-pre-wrap">{p.text}</p>
            </div>
          ))}
        </div>
        {Object.keys(rest).length > 0 && <div className="mt-3"><DocView doc={rest} /></div>}
      </Panel>
      <KitProjection kit={kit} />
      <Panel title="Video & stills">
        {jobId !== null && assets.length ? (
          <div className="flex flex-wrap gap-2">
            {assets.map((a, i) => (
              <a key={i} className="adm-btn" href={getGetAdminAssetUrl(jobId, i)} target="_blank" rel="noreferrer" download data-testid={`link-asset-${i}`}>
                <Download size={13} />{str(a.name ?? a.label ?? a.kind ?? a.filename, `Asset ${i + 1}`)}
              </a>
            ))}
          </div>
        ) : <span className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>{kitJob && tone(kitJob.status) === 'run' ? 'Rendering...' : 'No rendered assets.'}</span>}
      </Panel>
    </>
  );
}

/* ---------------- Workflow ---------------- */
const STAGES: { s: AdminCommandStage; l: string }[] = [{ s: 'initial', l: 'Initial' }, { s: 'final', l: 'Final' }, { s: 'news', l: 'News' }, { s: 'game_day', l: 'Game day' }];

function WorkflowTab({ d, id }: { d: AdminGame; id: string }) {
  const { run, isBusy } = useRunCommand();
  return (
    <>
      <Panel title="Stages">
        <StageStrip stages={d.stages} />
        <div className="flex flex-wrap gap-2 mt-3">
          {STAGES.map(({ s, l }) => s === 'news' ? (
            <ConfirmButton key={s} className="adm-btn" disabled={isBusy('stage', id)} title="Run News stage" body="News stage reprocesses after late information and may change posted numbers. Confirm the news is real and sourced." onConfirm={() => run({ action: 'stage', game_id: id, stage: s, confirmed: true })} testid={`button-stage-${s}`}>{l}</ConfirmButton>
          ) : (
            <button key={s} className={`adm-btn ${s === 'final' ? 'pri' : ''}`} disabled={isBusy('stage', id)} onClick={() => run({ action: 'stage', game_id: id, stage: s })} data-testid={`button-stage-${s}`}>{l}</button>
          ))}
        </div>
        {Object.keys(obj(d.stages)).length > 0 && <div className="mt-3"><DocView doc={d.stages} testid="doc-stages" /></div>}
      </Panel>
      <Panel title="Publication timeline">
        <p className="text-sm mb-3">First sim after the prior week ends · Tuesday 8 AM CT publication · retained entry line until an authorized flip.</p>
        <AutoTable rows={arr(obj(d.publication_timeline).events).map(e => ({Event:str(e.event),Time:e.at ? when(e.at) : 'Awaiting source data',Status:str(e.status),Details:[...((Array.isArray(e.triggers) ? e.triggers : []).map(String)), ...['ats_pick','ou_pick','winner_pick'].map(k => str(obj(e.picks)[k])).filter(Boolean),str(e.message)].filter(Boolean).join(' · ')}))} testid="publication-timeline" />
        {!!obj(d.publication_timeline).first_summary && <DocView doc={obj(d.publication_timeline).first_summary} />}
        {!!obj(d.publication_timeline).first_job_id && <ConfirmButton className="adm-btn" disabled={!!obj(d.publication_timeline).already_published} title="Approve First candidate" body="Approve this saved First simulation for the Tuesday 8 AM publication. This does not lock a pick." onConfirm={() => run({action:'maintenance',game_id:id,confirmed:true,maintenance:{operation:'approve_first',job_id:obj(d.publication_timeline).first_job_id}})}>Approve First candidate</ConfirmButton>}
      </Panel>
      <Panel title="Changes">{d.changes && Object.keys(obj(d.changes)).length ? <DocView doc={d.changes} /> : <span className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>No changes reported.</span>}</Panel>
      <Panel title="Job history" right={arr(d.jobs).some(jobActive) ? <Pill v="live" t="run" /> : null}><JobsList jobs={arr(d.jobs)} testid="jobs-game" /></Panel>
    </>
  );
}
