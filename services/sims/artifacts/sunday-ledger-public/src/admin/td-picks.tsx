import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send, Trash2, TriangleAlert } from 'lucide-react';
import { getGetAdminRecordQueryKey } from '@workspace/sims-api-client-react';
// Not in the generated client; the same module instance carries the admin session.
import { customFetch } from '../../../../lib/api-client-react/src/custom-fetch';
import { TeamLogo } from '@/components/game-bits';
import { americanText, kickoffText, probText, resultOf, toProp, type PropRow } from '@/lib/props';
import { arr, errText, num, obj, str, useFlash } from './lib';
import { ConfirmButton, Empty, LoadState, Panel, Pill } from './ui';

type Td = PropRow & { key: string; official: boolean; picked?: string; started: boolean; raw: string;
  ev: number | null; breaks: string[] };
const toTds = (v: unknown): Td[] => arr(v).flatMap((c) => {
  const r = toProp(c);
  return r ? [{ ...r, key: str(c.key), official: c.official === true, picked: str(c.picked), started: c.started === true,
    raw: str(c.result), ev: num(c.ev), breaks: Array.isArray(c.breaks) ? c.breaks.map(String) : [] }] : [];
});
const evText = (v: number | null) => (v === null ? '-' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);

/**
 * Hand-pick the week's top 10 anytime TD plays early (src/official_tds.py), like the props above.
 * A pick is frozen at the price shown and locks at its own game's kickoff; open slots are filled
 * automatically 24 hours before each day's first kickoff.
 */
export function TdPicks({ season, week }: { season: number | null; week: number | null }) {
  const qc = useQueryClient();
  const flash = useFlash();
  const ready = season !== null && week !== null;
  const key = ['admin-td-picks', season, week];
  const q = useQuery({ queryKey: key, enabled: ready, refetchInterval: 60_000,
    queryFn: () => customFetch(`/api/admin/td-picks?season=${season}&week=${week}`) });
  const doc = obj(q.data);
  const candidates = useMemo(() => toTds(doc.candidates), [doc.candidates]);
  const official = useMemo(() => toTds(doc.official), [doc.official]);
  const remaining = num(doc.remaining) ?? 0;
  const cap = num(doc.cap) ?? 10;
  const usedTeams = new Set(arr(doc.teams).map(String));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  // Plays the automatic fill would pass on (longshots, big gaps, no return, looks out) stay hidden unless asked for.
  const [showAll, setShowAll] = useState(false);
  const outside = candidates.filter((c) => !c.official && c.breaks.length).length;
  const open = candidates.filter((c) => !c.official && (showAll || !c.breaks.length));
  const byKey = useMemo(() => new Map(open.map((c) => [c.key, c])), [open]);
  const chosen = [...picked].map((k) => byKey.get(k)).filter((c): c is Td => !!c);
  const over = chosen.length > remaining;
  const needle = search.trim().toLowerCase();
  const rows = needle ? open.filter((r) => `${r.player_name} ${r.team} ${r.away_team} ${r.home_team}`.toLowerCase().includes(needle)) : open;
  const toggle = (c: Td) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(c.key)) n.delete(c.key);
    else if (n.size < remaining) n.add(c.key);
    else flash('warn', 'No TD slots left this week.');
    return n;
  });
  const done = () => { void qc.invalidateQueries({ queryKey: key }); void qc.invalidateQueries({ queryKey: getGetAdminRecordQueryKey() }); };
  const publish = useMutation({
    mutationFn: () => customFetch('/api/admin/td-picks', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ season, week, keys: chosen.map((c) => c.key) }) }),
    onSuccess: () => { flash('ok', `${chosen.length} TD play${chosen.length === 1 ? '' : 's'} published`); setPicked(new Set()); done(); },
    onError: (e) => { flash('bad', `Publish failed: ${errText(e)}`); done(); },
  });
  // The row leaves the list the moment Remove is confirmed; the server call and the refresh
  // follow in the background. If the server refuses, the row comes back with the reason.
  const remove = useMutation({
    mutationKey: ['remove-official-td'],
    mutationFn: (k: string) => customFetch('/api/admin/td-picks/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ season, week, keys: [k] }) }),
    onMutate: async (k: string) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData(key);
      qc.setQueryData(key, (old: unknown) => {
        if (!old || typeof old !== 'object') return old;
        const d = old as Record<string, unknown>;
        const gone = arr(d.official).find((r) => str(r.key) === k);
        return { ...d, official: arr(d.official).filter((r) => str(r.key) !== k), remaining: gone ? (num(d.remaining) ?? 0) + 1 : d.remaining };
      });
      return { before };
    },
    onSuccess: () => { flash('ok', 'TD play removed; the slot is open again'); },
    onError: (e, _k, ctx) => { if (ctx?.before !== undefined) qc.setQueryData(key, ctx.before); flash('bad', `Remove failed: ${errText(e)}`); },
    // Refresh once the last removal in a row has finished, so a quick second removal is not undone on screen.
    onSettled: () => { if (qc.isMutating({ mutationKey: ['remove-official-td'] }) <= 1) { done(); } },
  });
  if (!ready) return null;
  const used = cap - remaining;
  return (
    <>
      <Panel title="Pick this week's top 10 TDs" testid="panel-td-picks"
        right={<>
          <Pill v={`TDs ${used + chosen.length}/${cap}`} t={over ? 'bad' : chosen.length ? 'warn' : used >= cap ? 'ok' : ''} testid="status-td-count" />
          <ConfirmButton className="adm-btn pri" disabled={!chosen.length || over || publish.isPending}
            title={`Publish ${chosen.length} TD play${chosen.length === 1 ? '' : 's'}?`} confirmLabel="Publish"
            body={<>These become official at the price shown and count in the Top 10 TDs record. You can remove one until its game kicks off.<ul className="mt-2 text-[.78rem] list-disc pl-4">{chosen.map((c) => <li key={c.key}>{c.player_name} to score ({americanText(c.price)} {c.book ?? ''}){c.breaks.length ? ` · outside the auto rules: ${c.breaks.join(', ')}` : ''}</li>)}</ul></>}
            onConfirm={() => publish.mutate()} testid="button-publish-td-picks"><Send size={13} />{publish.isPending ? 'Publishing...' : `Publish selected (${chosen.length})`}</ConfirmButton>
        </>}>
        {!q.data ? <LoadState q={q} what="TD plays" /> : <>
          <p className="text-[.78rem] mb-3" style={{ color: 'var(--sl-muted)' }}>Tick up to {cap} anytime TD plays for the week, then publish. Listed by expected return at the best saved price (allowed books only), which is the price the play locks at. You can publish in batches. Each play locks at its own kickoff; games that have started are not listed. Slots you leave open are filled automatically 24 hours before each day's first kickoff, with fresh prices, one play per team, skipping teams you already picked.</p>
          <input className="adm-in w-full" placeholder="Search player or team" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-td-search" />
          {outside > 0 && <label className="flex items-center gap-2 mt-2 text-[.74rem]" style={{ color: 'var(--sl-muted)' }}>
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} data-testid="checkbox-td-show-all" />
            Show {outside} play{outside === 1 ? '' : 's'} the automatic fill would pass on (under {probText(num(doc.min_chance))} sim chance, more than {Math.round((num(doc.max_gap) ?? .1) * 100)} points above the price, no expected return, or the player looks out)
          </label>}
          {rows.length ? (
            <div className="adm-scroll overflow-x-auto mt-3"><table className="sl-table" data-testid="table-td-picks">
              <thead><tr><th></th><th>Player</th><th>Game</th><th>Price</th><th>Book</th><th>Sim</th><th>Return</th><th>Kickoff</th></tr></thead>
              <tbody>{rows.map((r) => {
                const on = picked.has(r.key);
                return (
                  <tr key={r.key} onClick={() => toggle(r)} className="cursor-pointer" style={on ? { background: '#e3efe6' } : undefined} data-testid={`row-td-pick-${r.key}`}>
                    <td><input type="checkbox" checked={on} onChange={() => toggle(r)} onClick={(e) => e.stopPropagation()} aria-label={`Select ${r.player_name} to score`} data-testid={`checkbox-td-pick-${r.key}`} /></td>
                    <td><div className="flex items-center gap-2"><TeamLogo team={r.team} size={20} /><div className="leading-tight">
                      <div className="font-semibold text-[.8rem]">{r.player_name}</div>
                      <div className="text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>{r.position ?? ''} · {r.team}{usedTeams.has(r.team) ? ' · team already has a TD play' : ''}</div>
                      {r.breaks.length > 0 && <div className="text-[.62rem] flex items-center gap-1" style={{ color: 'var(--sl-clay, #9a4826)' }} data-testid={`td-breaks-${r.key}`}><TriangleAlert size={10} />{r.breaks.join(' · ')}</div>}
                    </div></div></td>
                    <td>{r.away_team} @ {r.home_team}</td>
                    <td className="font-semibold">{americanText(r.price)}</td><td>{r.book ?? ''}</td>
                    <td>{probText(r.probability)}</td>
                    <td style={{ color: (r.ev ?? 0) > 0 ? 'var(--sl-teal)' : 'var(--sl-clay, #9a4826)' }}>{evText(r.ev)}</td>
                    <td>{kickoffText(r.kickoff)}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          ) : <div className="mt-3"><Empty title={open.length ? 'No TD plays match this search' : 'No TD plays to pick from yet'}>{open.length ? 'Clear the search.' : 'TD prices appear after a game is simmed and its player lines are pulled. Games that have started are not listed.'}</Empty></div>}
        </>}
      </Panel>
      <Panel title={`Official TD plays this week · ${official.length}`} testid="panel-official-tds">
        {official.length ? (
          <div className="adm-scroll overflow-x-auto"><table className="sl-table" data-testid="table-official-tds">
            <thead><tr><th>Player</th><th>Game</th><th>Price</th><th>Sim</th><th>Chosen</th><th>Result</th><th></th></tr></thead>
            <tbody>{official.map((r) => { const res = resultOf(r); const voided = r.raw.toLowerCase() === 'v'; return (
              <tr key={r.key} data-testid={`row-official-td-${r.key}`}>
                <td className="font-semibold">{r.player_name}</td><td>{r.away_team} @ {r.home_team}</td>
                <td>{americanText(r.price)} {r.book ?? ''}</td><td>{probText(r.probability)}</td>
                <td>{r.picked === 'hand' ? 'By you' : 'Automatic'}</td>
                <td>{voided ? <Pill v="Void: did not play" /> : res ? <Pill v={res === 'W' ? 'Hit' : 'Miss'} t={res === 'W' ? 'ok' : 'bad'} /> : r.started ? 'In play' : 'Pending'}</td>
                <td className="text-right">{!r.started && <ConfirmButton className="adm-btn sm" title={`Remove ${r.player_name}?`} confirmLabel="Remove" body={<>This takes <b>{r.player_name} to score</b> off the official TD list before kickoff and frees the slot. It will not count in the record.</>} onConfirm={() => remove.mutate(r.key)} testid={`button-remove-td-${r.key}`}><Trash2 size={12} />Remove</ConfirmButton>}</td>
              </tr>); })}</tbody>
          </table></div>
        ) : <Empty title="No official TD plays yet">Pick some above, or wait for the automatic fill 24 hours before kickoff.</Empty>}
        <p className="mt-2 text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>A TD play can be removed until its game kicks off. After kickoff it is final; if the player does not play it is voided and does not count.</p>
      </Panel>
    </>
  );
}
