import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, ImagePlus, CheckCheck, Send } from 'lucide-react';
import { useGetAdminRecord, getGetAdminRecordQueryKey, useGetAdminPropSlates, getGetAdminPropSlatesQueryKey, usePublishAdminPropSlate } from '@workspace/sims-api-client-react';
// Recap endpoints are not in the generated client; same module instance carries the admin CSRF token.
import { customFetch } from '../../../../lib/api-client-react/src/custom-fetch';
import { PropsTable } from '@/components/props-table';
import { EMPTY_FILTER, PropFilters, applyFilter, type PropFilter } from '@/components/prop-filters';
import { ROLE_RULE, fixedSegments, hitRate, isLotto, roiText, tallyProps, toProps, unitsText, wlp, type PropRow, type Seg } from '@/lib/props';
import { arr, errText, num, obj, str, useAdminState, useFlash, when } from './lib';
import { ConfirmButton, Empty, LoadState, PageHead, Panel, Pill, Stat } from './ui';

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
      <PropSlates season={slSeason} week={slWeek} />
      {q.isLoading || q.isError || !q.data ? <LoadState q={q} what="props" /> : !cands.length && !priv.length && !pub.length ? (
        <Empty title="No prop candidates yet">Prop candidates appear after the player layer runs and book quotes are pulled.</Empty>
      ) : <>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat k="Candidates" v={inWeek.length} sub={`${qual} qualified · ${inWeek.length - qual} sub-threshold`} testid="stat-prop-candidates" />
          <Stat k="Public record" v={wlp(tp)} sub={`${hitRate(tp)} · ${unitsText(tp)} · last pre-KO publication`} testid="stat-prop-public" />
          <Stat k="Private record" v={wlp(tv)} sub={`${hitRate(tv)} · ${unitsText(tv)} · all qualifying pre-KO`} testid="stat-prop-private" />
          <Stat k="TD lottos (public)" v={wlp(tallyProps('td', pubWk.filter((r) => isLotto(r.stat))))} testid="stat-prop-td" />
        </div>
        <Panel title="Filters" right={<label className="flex items-center gap-1.5 text-[.72rem]"><input type="checkbox" checked={dedupe} onChange={(e) => setDedupe(e.target.checked)} data-testid="checkbox-dedupe" />Best book only</label>}>
          <PropFilters rows={inWeek} f={f} set={setF} cls="adm-in w-full" admin />
          <p className="mt-2 text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>{ROLE_RULE} Missing role shows Unknown. Shadow probability is admin-only.</p>
        </Panel>
        <Panel title={`Candidates · ${rows.length}`} testid="panel-admin-props">
          {rows.length ? <PropsTable rows={rows} idPrefix="admin-prop" admin /> : <Empty title="No candidates match">Clear a filter or change week.</Empty>}
        </Panel>
        <div className="grid lg:grid-cols-2 gap-3">
          <Panel title="Public segments (frozen pre-KO)">{pubWk.length ? <SegTable segs={fixedSegments(pubWk)} testid="table-admin-pub-segments" /> : <Empty title="Nothing graded">No public prop rows for this week.</Empty>}</Panel>
          <Panel title="Private evaluation (all qualifying)">{privWk.length ? <SegTable segs={fixedSegments(privWk)} testid="table-admin-priv-segments" /> : <Empty title="Nothing graded">No private prop rows for this week.</Empty>}</Panel>
        </div>
      </>}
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
    <Panel title="Official prop slates" testid="panel-prop-slates" right={<span className="text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>Separate from pick publication · auto-publishes 1 hour before first kickoff</span>}>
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

const SCOPES = ['thursday', 'sunday', 'monday', 'week'] as const;

export function RecapsPage() {
  const q = useRecord();
  const qc = useQueryClient();
  const flash = useFlash();
  const recaps = useMemo(() => arr(obj(q.data).recaps).sort((a, b) => str(b.generated_at).localeCompare(str(a.generated_at))), [q.data]);
  const [showHistory, setShowHistory] = useState(false);
  const visibleRecaps = showHistory ? recaps.flatMap(r => [r, ...arr(r.history)]) : recaps;
  const [form, setForm] = useState({ season: '', week: '', scope: 'week' });
  const refresh = () => qc.invalidateQueries({ queryKey: getGetAdminRecordQueryKey() });
  const gen = useMutation({
    mutationFn: (b: { season: number; week: number; scope: string }) => customFetch('/api/admin/recaps', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }),
    onSuccess: () => { flash('ok', 'Recap generation accepted'); void refresh(); },
    onError: (e) => flash('bad', `Recap failed: ${errText(e)}`),
  });
  const posted = useMutation({
    mutationFn: (id: string) => customFetch(`/api/admin/recaps/${encodeURIComponent(id)}/posted`, { method: 'POST' }),
    onSuccess: () => { flash('ok', 'Marked as posted'); void refresh(); },
    onError: (e) => flash('bad', `Mark posted failed: ${errText(e)}`),
  });
  const s = num(form.season), w = num(form.week);
  return (
    <div className="flex flex-col gap-4">
      <PageHead kicker="Weekly graphics" title="Recaps" />
      <label className="text-sm"><input type="checkbox" checked={showHistory} onChange={e => setShowHistory(e.target.checked)} /> Show version history</label>
      <Panel title="Generate cards">
        <form className="grid grid-cols-2 md:grid-cols-4 gap-2 items-end" onSubmit={(e) => { e.preventDefault(); if (s !== null && w !== null) gen.mutate({ season: s, week: w, scope: form.scope }); }}>
          <label><span className="sl-label">Season</span><input className="adm-in w-full" type="number" value={form.season} onChange={(e) => setForm({ ...form, season: e.target.value })} data-testid="input-recap-season" /></label>
          <label><span className="sl-label">Week</span><input className="adm-in w-full" type="number" min={1} max={22} value={form.week} onChange={(e) => setForm({ ...form, week: e.target.value })} data-testid="input-recap-week" /></label>
          <label><span className="sl-label">Scope</span><select className="adm-in w-full" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} data-testid="select-recap-scope">{SCOPES.map((x) => <option key={x} value={x}>{x === 'week' ? 'Full week' : x[0].toUpperCase() + x.slice(1)}</option>)}</select></label>
          <button className="adm-btn pri" disabled={s === null || w === null || gen.isPending} data-testid="button-generate-recap"><ImagePlus size={13} />{gen.isPending ? 'Generating...' : 'Generate'}</button>
        </form>
        <p className="mt-2 text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>Cards also generate automatically after score grading. Posting stays manual: download, post, then mark posted.</p>
      </Panel>
      {q.isLoading || q.isError || !q.data ? <LoadState q={q} what="recaps" /> : !recaps.length ? (
        <Empty title="No recaps generated">Generate a set above, or wait for the next graded slate.</Empty>
      ) : visibleRecaps.map((r) => {
        const id = str(r.id), assets = (r.ready || showHistory ? arr(r.assets) : []).filter(a => num(a.height) === 1350);
        const latest = recaps.some(x => x.id === r.id);
        return (
          <Panel key={id} testid={`panel-recap-${id}`} title={`${str(r.season)} · Week ${str(r.week)} · ${str(r.scope)}`}
            right={<>
              <span className="sl-mono text-[.64rem]" style={{ color: 'var(--sl-muted)' }}>generated {when(r.generated_at)}</span>
              {r.posted_at ? <Pill v={`posted ${when(r.posted_at)}`} t="ok" testid={`status-recap-posted-${id}`} /> : <Pill v="not posted" t="warn" />}
              {!latest && <Pill v="previous version" />}
              {!r.ready && <Pill v="regeneration required" t="warn" />}
              {latest && r.ready === true && !r.posted_at && <ConfirmButton className="adm-btn sm teal" title="Mark recap as posted?" body="Confirms you posted these cards manually. This is recorded with a timestamp." onConfirm={() => posted.mutate(id)} disabled={posted.isPending} testid={`button-recap-posted-${id}`}><CheckCheck size={12} />Mark posted</ConfirmButton>}
            </>}>
            {assets.length ? (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{assets.map((a, i) => (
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
