import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, ImagePlus, CheckCheck, Send } from 'lucide-react';
import { useGetAdminRecord, getGetAdminRecordQueryKey, useGetAdminPropSlates, getGetAdminPropSlatesQueryKey, usePublishAdminPropSlate } from '@workspace/sims-api-client-react';
// Recap endpoints are not in the generated client; same module instance carries the admin CSRF token.
import { customFetch } from '../../../../lib/api-client-react/src/custom-fetch';
import { PropsTable } from '@/components/props-table';
import { EMPTY_FILTER, PropFilters, applyFilter, type PropFilter } from '@/components/prop-filters';
import { ROLE_RULE, fixedSegments, hitRate, isLotto, roiText, tallyProps, toProps, unitsText, wlp, type PropRow, type Seg } from '@/lib/props';
import { arr, errText, num, obj, str, useAdminState, useFlash, when } from './lib';
import { ConfirmButton, Empty, Fold, LoadState, PageHead, Panel, Pill, Stat } from './ui';
import { PropPicks } from './prop-picks';
import { TdPicks } from './td-picks';

const useRecord = () => useGetAdminRecord({ query: { queryKey: getGetAdminRecordQueryKey(), refetchInterval: 30_000 } });
const wkKey = (r: PropRow) => `${r.season}-${r.week}`;

function SegTable({ segs, testid }: { segs: Seg[]; testid: string }) {
  return (
    <div className="adm-scroll overflow-x-auto"><table className="sl-table" data-testid={testid}>
      <thead><tr><th>Segment</th><th>W-L-P</th><th>Hit</th><th>Units</th><th>ROI</th><th>Pending</th></tr></thead>
      <tbody>{segs.map((s) => <tr key={s.label}><td>{s.label}</td><td>{wlp(s)}</td><td>{hitRate(s)}</td><td>{unitsText(s)}</td><td>{roiText(s)}</td><td>{s.pending || '–'}</td></tr>)}</tbody>
    </table></div>
  );
}

export function AdminPropsPage() {
  const q = useRecord();
  const doc = obj(q.data);
  const cands = useMemo(() => toProps(doc.props), [doc.props]);
  const priv = useMemo(() => toProps(doc.private_prop_record), [doc.private_prop_record]);
  const pub = useMemo(() => toProps(doc.public_prop_record), [doc.public_prop_record]);
  const weeks = useMemo(() => [...new Set([...cands, ...priv, ...pub].map(wkKey))].sort((a, b) => {
    const [as, aw] = a.split('-').map(Number), [bs, bw] = b.split('-').map(Number); return bs - as || bw - aw;
  }), [cands, priv, pub]);
  const [week, setWeek] = useState('');
  const [f, setF] = useState<PropFilter>({ ...EMPTY_FILTER });
  const [dedupe, setDedupe] = useState(true);
  const wk = week || weeks[0] || '';
  const inWeek = cands.filter((r) => wkKey(r) === wk);
  const rows = applyFilter(inWeek, f, dedupe);
  const qual = inWeek.filter((r) => r.qualified !== false).length;
  const pubWk = pub.filter((r) => wkKey(r) === wk), privWk = priv.filter((r) => wkKey(r) === wk);
  const st = obj(useAdminState().data);
  const slSeason = num(wk.split('-')[0]) ?? num(st.selected_season), slWeek = num(wk.split('-')[1]) ?? num(st.selected_week);
  const tp = tallyProps('pub', pubWk.filter((r) => !isLotto(r.stat))), tv = tallyProps('priv', privWk.filter((r) => !isLotto(r.stat)));

  return (
    <div className="flex flex-col gap-4">
      <PageHead kicker="Player layer" title="Props" right={weeks.length > 0 && (
        <select className="adm-in" value={wk} onChange={(e) => { setWeek(e.target.value); setF({ ...EMPTY_FILTER }); }} data-testid="select-admin-prop-week">
          {weeks.map((w) => { const [s, n] = w.split('-'); return <option key={w} value={w}>{s} · Week {n}</option>; })}
        </select>)} />
      <PropPicks season={slSeason} week={slWeek} />
      <TdPicks season={slSeason} week={slWeek} />
      <Fold id="auto-fill" title="Automatic fill" summary="What publishes on its own for slots you leave open">{() => <PropSlates season={slSeason} week={slWeek} />}</Fold>
      <Fold id="prop-record" title="Props record" summary={`Public ${wlp(tp)} · ${unitsText(tp)}`}>{() => !q.data ? <LoadState q={q} what="props" /> : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            <Stat k="Public record" v={wlp(tp)} sub={`${hitRate(tp)} · ${unitsText(tp)}`} testid="stat-prop-public" />
            <Stat k="All qualifying props" v={wlp(tv)} sub={`${hitRate(tv)} · ${unitsText(tv)} · private`} testid="stat-prop-private" />
            <Stat k="Candidates this week" v={inWeek.length} sub={`${qual} qualified`} testid="stat-prop-candidates" />
          </div>
          <Panel title="Public segments">{pubWk.length ? <SegTable segs={fixedSegments(pubWk)} testid="table-admin-pub-segments" /> : <Empty title="Nothing graded">No public prop rows for this week.</Empty>}</Panel>
          <Panel title="Every candidate (all books)" right={<label className="flex items-center gap-1.5 text-[.72rem]"><input type="checkbox" checked={dedupe} onChange={(e) => setDedupe(e.target.checked)} data-testid="checkbox-dedupe" />Best book only</label>}>
            <PropFilters rows={inWeek} f={f} set={setF} cls="adm-in w-full" admin />
            <div className="mt-3">{rows.length ? <PropsTable rows={rows} idPrefix="admin-prop" admin /> : <Empty title="No candidates match">Clear a filter or change week.</Empty>}</div>
          </Panel>
        </div>)}</Fold>
    </div>
  );
}

/* ---------------- Separate prop slate publication ---------------- */
type Slate = { id: string; label: string; first_kickoff: string | null; auto_publish_at: string | null; starter_slots: number; backup_slots: number; published_at: string | null; rows: unknown[]; shortfall: { Starter: number; Backup: number }; can_publish: boolean };
const toSlates = (v: unknown): Slate[] => arr(obj(v).slates).map((x) => ({
  id: str(x.id), label: str(x.label, str(x.id)), first_kickoff: x.first_kickoff ? str(x.first_kickoff) : null, auto_publish_at: x.auto_publish_at ? str(x.auto_publish_at) : null,
  starter_slots: num(x.starter_slots) ?? 0, backup_slots: num(x.backup_slots) ?? 0, published_at: x.published_at ? str(x.published_at) : null,
  rows: Array.isArray(x.rows) ? x.rows : [], shortfall: { Starter: num(obj(x.shortfall).Starter) ?? 0, Backup: num(obj(x.shortfall).Backup) ?? 0 }, can_publish: x.can_publish === true,
}));

function PropSlates({ season, week }: { season: number | null; week: number | null }) {
  const qc = useQueryClient();
  const flash = useFlash();
  const params = { season: season ?? 0, week: week ?? 0 };
  const key = getGetAdminPropSlatesQueryKey(params);
  const q = useGetAdminPropSlates(params, { query: { queryKey: key, enabled: season !== null && week !== null, refetchInterval: 60_000 } });
  const slates = useMemo(() => toSlates(q.data), [q.data]);
  const pub = usePublishAdminPropSlate({ mutation: {
    onSuccess: (_r, v) => { flash('ok', `Slate ${v.identifier} published (official)`); void qc.invalidateQueries({ queryKey: key }); void qc.invalidateQueries({ queryKey: getGetAdminRecordQueryKey() }); },
    onError: (e) => flash('bad', `Slate publish failed: ${errText(e)}`),
  } });
  const doPublish = (id: string) => { if (season !== null && week !== null) pub.mutate({ identifier: id, data: { season, week, confirmed: true } }); };
  return (
    <Panel title="Automatic fill by day" testid="panel-prop-slates" right={<span className="text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>Fills open slots 1 hour before each day's first kickoff</span>}>
      {season === null || week === null ? <Empty title="Pick a week">Choose a week above to see its slates.</Empty>
        : q.isLoading || q.isError ? <LoadState q={q} what="prop slates" /> : !slates.length ? <Empty title="No slates for this week">Slates appear once the schedule for this week is loaded.</Empty> : (
        <div className="flex flex-col gap-3">{slates.map((sl) => {
          const rows = toProps(sl.rows);
          const short = sl.shortfall.Starter + sl.shortfall.Backup;
          const started = sl.first_kickoff ? new Date(sl.first_kickoff).getTime() <= Date.now() : false;
          return (
            <div key={sl.id} className="rounded-md border p-3" style={{ borderColor: 'var(--sl-line)' }} data-testid={`card-slate-${sl.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div>
                  <div className="font-semibold text-[.9rem]">{sl.label} <span className="sl-mono text-[.66rem]" style={{ color: 'var(--sl-muted)' }}>{sl.id}</span></div>
                  <div className="sl-mono text-[.66rem]" style={{ color: 'var(--sl-muted)' }}>First kickoff {when(sl.first_kickoff)} · auto {when(sl.auto_publish_at)} · slots {sl.starter_slots} starter + {sl.backup_slots} backup</div>
                </div>
                <div className="flex items-center gap-2">
                  {short > 0 && <Pill v={`short ${sl.shortfall.Starter}S / ${sl.shortfall.Backup}B`} t="warn" testid={`status-slate-short-${sl.id}`} />}
                  {sl.published_at ? <Pill v={`published ${when(sl.published_at)}`} t="ok" testid={`status-slate-published-${sl.id}`} />
                    : started ? <Pill v="slate started, not published" t="bad" testid={`status-slate-missed-${sl.id}`} />
                    : <ConfirmButton className="adm-btn sm rust" disabled={!sl.can_publish || pub.isPending} title={`Publish ${sl.label} props (official)?`}
                        body={<>Freezes these {rows.length} selections as the official props for this slate. Started games are excluded. This must happen before the slate's first kickoff and cannot be undone.{short > 0 ? ` Shortfall: ${sl.shortfall.Starter} starter, ${sl.shortfall.Backup} backup slots unfilled.` : ''}</>}
                        requireText="PUBLISH" confirmLabel="Publish slate (official)" onConfirm={() => doPublish(sl.id)} testid={`button-publish-slate-${sl.id}`}><Send size={12} />{pub.isPending && pub.variables?.identifier === sl.id ? 'Publishing...' : 'Publish slate (official)'}</ConfirmButton>}
                </div>
              </div>
              {rows.length ? <PropsTable rows={rows} idPrefix={`slate-${sl.id}`} admin /> : <span className="text-[.74rem]" style={{ color: 'var(--sl-muted)' }}>No selections for this slate yet.</span>}
            </div>
          );
        })}</div>
      )}
    </Panel>
  );
}

type Play = { id: string; group: string; text: string; meta: string; price: number | null; result: string; units: number | null; kickoff: string | null };
const PLAY_GROUPS: [string, string][] = [['game', 'Game picks'], ['prop', 'Player props'], ['td', 'TD scorers']];
const CARD_ROWS = 16;

/** Tick any graded plays, name the card, download it. Nothing is stored. */
function CustomRecap({ season, week }: { season: number | null; week: number | null }) {
  const flash = useFlash();
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [card, setCard] = useState<{ url: string; name: string } | null>(null);
  const q = useQuery({
    queryKey: ['custom-recap-plays', season, week], enabled: season !== null && week !== null,
    queryFn: () => customFetch<{ plays: Play[] }>(`/api/admin/recaps/custom/plays?season=${season}&week=${week}`),
  });
  const plays = q.data?.plays ?? [];
  const day = (p: Play) => (p.kickoff ? new Date(p.kickoff).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/Chicago' }) : '');
  const days = [...new Set(plays.map(day).filter(Boolean))];
  const choose = (keep: (p: Play) => boolean) => { setPicked(new Set(plays.filter(keep).map((p) => p.id))); setCard(null); };
  const toggle = (id: string) => { const next = new Set(picked); if (next.has(id)) next.delete(id); else next.add(id); setPicked(next); setCard(null); };
  const chosen = plays.filter((p) => picked.has(p.id));
  const wins = chosen.filter((p) => p.result === 'W').length, losses = chosen.filter((p) => p.result === 'L').length;
  const units = chosen.reduce((n, p) => n + (p.units ?? 0), 0);
  const make = useMutation({
    mutationFn: () => customFetch<Blob>('/api/admin/recaps/custom', { method: 'POST', responseType: 'blob', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ season, week, ids: [...picked], title }) }),
    onSuccess: (blob) => { if (card) URL.revokeObjectURL(card.url); setCard({ url: URL.createObjectURL(blob), name: `week${week}-${(title || 'recap').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png` }); },
    onError: (e) => flash('bad', `Card failed: ${errText(e)}`),
  });
  return (
    <Panel title="Custom recap card" testid="panel-custom-recap" right={<span className="sl-mono text-[.66rem]" style={{ color: 'var(--sl-muted)' }}>{chosen.length ? `${chosen.length} ticked · ${wins}-${losses} · ${units >= 0 ? '+' : ''}${units.toFixed(2)}u` : `${plays.length} graded plays`}</span>}>
      {season === null || week === null ? <Empty title="Pick a week">Set the season and week above.</Empty>
        : q.isLoading ? <p className="text-[.8rem]" style={{ color: 'var(--sl-muted)' }}>Loading graded plays...</p>
        : !plays.length ? <Empty title={`Nothing graded in week ${week} yet`}>Plays appear here as games go final.</Empty> : (
        <div className="grid md:grid-cols-[1fr_300px] gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-1.5 mb-2">
              <input className="adm-in" style={{ minWidth: 220 }} maxLength={40} placeholder={`Week ${week} recap`} value={title} onChange={(e) => { setTitle(e.target.value); setCard(null); }} data-testid="input-custom-recap-title" />
              <button className="adm-btn sm" onClick={() => choose(() => true)}>All</button>
              <button className="adm-btn sm" onClick={() => choose((p) => p.result === 'W')}>Wins</button>
              {PLAY_GROUPS.filter(([g]) => plays.some((p) => p.group === g)).map(([g, name]) => <button key={g} className="adm-btn sm" onClick={() => choose((p) => p.group === g)}>{name}</button>)}
              {days.length > 1 && days.map((d) => <button key={d} className="adm-btn sm" onClick={() => choose((p) => day(p) === d)}>{d}</button>)}
              <button className="adm-btn sm" onClick={() => choose(() => false)}>Clear</button>
            </div>
            <div className="flex flex-col gap-3" style={{ maxHeight: 460, overflowY: 'auto' }}>
              {PLAY_GROUPS.map(([g, name]) => { const rows = plays.filter((p) => p.group === g); return rows.length ? (
                <div key={g}><div className="sl-label">{name}</div>
                  {rows.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 py-1 text-[.8rem] cursor-pointer" style={{ borderTop: '1px solid var(--sl-line)' }} data-testid={`row-custom-recap-${p.id}`}>
                      <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
                      <span className="flex-1 min-w-0 truncate"><b>{p.text}</b> <span style={{ color: 'var(--sl-muted)' }}>{p.meta}</span></span>
                      <span className="sl-mono text-[.72rem]">{p.price ? `${p.price > 0 ? '+' : ''}${Math.round(p.price)}` : ''}</span>
                      <Pill v={p.result} t={p.result === 'W' ? 'ok' : p.result === 'L' ? 'bad' : undefined} />
                    </label>
                  ))}</div>) : null; })}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <button className="adm-btn pri" disabled={!chosen.length || chosen.length > CARD_ROWS || make.isPending} onClick={() => make.mutate()} data-testid="button-make-custom-recap"><ImagePlus size={13} />{make.isPending ? 'Drawing...' : 'Make card'}</button>
            {chosen.length > CARD_ROWS && <p className="text-[.72rem]" style={{ color: 'var(--sl-bad, #8a3418)' }}>One card holds {CARD_ROWS} plays; {chosen.length} are ticked.</p>}
            {card ? <>
              <a href={card.url} download={card.name} className="block rounded-md overflow-hidden border" style={{ borderColor: 'var(--sl-line)' }}><img src={card.url} alt="Custom recap card" className="w-full" data-testid="img-custom-recap" /></a>
              <a href={card.url} download={card.name} className="adm-btn sm self-start" data-testid="button-download-custom-recap"><Download size={11} />Download</a>
            </> : <p className="text-[.72rem]" style={{ color: 'var(--sl-muted)' }}>Tick plays, name the card and press Make card. The card states how many of the week's graded plays it shows.</p>}
          </div>
        </div>
      )}
    </Panel>
  );
}

export function RecapsPage() {
  // Only the saved card sets. The full Record is slow to build and this page shows none of it.
  const q = useQuery({ queryKey: ['admin-recaps'], queryFn: () => customFetch<{ recaps: unknown[] }>('/api/admin/recaps'), refetchInterval: 30_000 });
  const qc = useQueryClient();
  const flash = useFlash();
  // One set of cards per week. Older day-by-day sets are not listed.
  const recaps = useMemo(() => arr(obj(q.data).recaps).filter((r) => str(r.scope) === 'week').sort((a, b) => (num(b.season) ?? 0) - (num(a.season) ?? 0) || (num(b.week) ?? 0) - (num(a.week) ?? 0)), [q.data]);
  const showHistory = false;
  const visibleRecaps = recaps;
  const st = obj(useAdminState().data);
  const [form, setForm] = useState({ season: '', week: '' });
  const refresh = () => { void qc.invalidateQueries({ queryKey: getGetAdminRecordQueryKey() }); return qc.invalidateQueries({ queryKey: ['admin-recaps'] }); };
  const gen = useMutation({
    mutationFn: (b: { season: number; week: number; scope: string }) => customFetch('/api/admin/recaps', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }),
    onSuccess: () => { flash('ok', 'Recap cards generated'); void refresh(); },
    onError: (e) => flash('bad', `Recap failed: ${errText(e)}`),
  });
  const posted = useMutation({
    mutationFn: (id: string) => customFetch(`/api/admin/recaps/${encodeURIComponent(id)}/posted`, { method: 'POST' }),
    onSuccess: () => { flash('ok', 'Marked as posted'); void refresh(); },
    onError: (e) => flash('bad', `Mark posted failed: ${errText(e)}`),
  });
  const s = num(form.season) ?? num(st.selected_season), w = num(form.week) ?? num(st.selected_week);
  return (
    <div className="flex flex-col gap-4">
      <PageHead kicker="Weekly graphics" title="Recaps" />
      <Panel title="Generate this week's cards">
        <form className="grid grid-cols-2 md:grid-cols-4 gap-2 items-end" onSubmit={(e) => { e.preventDefault(); if (s !== null && w !== null) gen.mutate({ season: s, week: w, scope: 'week' }); }}>
          <label><span className="sl-label">Season</span><input className="adm-in w-full" type="number" placeholder={str(st.selected_season)} value={form.season} onChange={(e) => setForm({ ...form, season: e.target.value })} data-testid="input-recap-season" /></label>
          <label><span className="sl-label">Week</span><input className="adm-in w-full" type="number" min={1} max={22} placeholder={str(st.selected_week)} value={form.week} onChange={(e) => setForm({ ...form, week: e.target.value })} data-testid="input-recap-week" /></label>
          <button className="adm-btn pri" disabled={s === null || w === null || gen.isPending} data-testid="button-generate-recap"><ImagePlus size={13} />{gen.isPending ? 'Generating...' : `Generate week ${w ?? ''}`}</button>
        </form>
        <p className="mt-2 text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>1080x1350 cards: game picks, the top 10 player props, the top 10 TDs, the week's report card and the season to date. The prop and TD cards carry the season record so far. A week that had backup props also gets their card. They also generate on their own after grading. Generating again replaces the set.</p>
      </Panel>
      <CustomRecap season={s} week={w} />
      {!q.data ? <LoadState q={q} what="recaps" /> : !recaps.length ? (
        <Empty title="No recaps generated">Generate a set above, or wait for the next graded slate.</Empty>
      ) : visibleRecaps.map((r) => {
        const id = str(r.id), assets = (r.ready || showHistory ? arr(r.assets) : []).filter(a => num(a.height) === 1350);
        const latest = recaps.some(x => x.id === r.id);
        return (
          <Panel key={id} testid={`panel-recap-${id}`} title={`${str(r.season)} · Week ${str(r.week)}`}
            right={<>
              <span className="sl-mono text-[.64rem]" style={{ color: 'var(--sl-muted)' }}>generated {when(r.generated_at)}</span>
              {r.posted_at ? <Pill v={`posted ${when(r.posted_at)}`} t="ok" testid={`status-recap-posted-${id}`} /> : <Pill v="not posted" t="warn" />}
              {!latest && <Pill v="previous version" />}
              {!r.ready && <Pill v="regeneration required" t="warn" />}
              {latest && r.ready === true && !r.posted_at && <ConfirmButton className="adm-btn sm teal" title="Mark recap as posted?" body="Confirms you posted these cards manually. This is recorded with a timestamp." onConfirm={() => posted.mutate(id)} disabled={posted.isPending} testid={`button-recap-posted-${id}`}><CheckCheck size={12} />Mark posted</ConfirmButton>}
            </>}>
            {assets.length ? (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{assets.map((a, i) => (
                <figure key={i} className="flex flex-col gap-1.5" data-testid={`img-recap-${id}-${i}`}>
                  <a href={str(a.url)} target="_blank" rel="noreferrer" className="block rounded-md overflow-hidden border" style={{ borderColor: 'var(--sl-line)', aspectRatio: `${num(a.width) ?? 1080} / ${num(a.height) ?? 1350}`, background: '#efe9da' }}>
                    <img src={str(a.url)} alt={str(a.name)} loading="lazy" className="w-full h-full object-contain" />
                  </a>
                  <figcaption className="flex items-center justify-between gap-1 text-[.66rem] sl-mono"><span className="truncate">{str(a.name)} · {str(a.width)}x{str(a.height)}</span>
                    <a href={str(a.url)} download={str(a.name)} className="adm-btn sm" data-testid={`button-recap-download-${id}-${i}`}><Download size={11} /></a></figcaption>
                </figure>
              ))}</div>
            ) : <Empty title="Regeneration required">Generate this scope again to replace the legacy set with verified portrait cards.</Empty>}
          </Panel>
        );
      })}
    </div>
  );
}
