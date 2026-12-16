import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send, Trash2, TriangleAlert } from 'lucide-react';
import { getGetAdminRecordQueryKey } from '@workspace/sims-api-client-react';
// Not in the generated client; the same module instance carries the admin session.
import { customFetch } from '../../../../lib/api-client-react/src/custom-fetch';
import { TeamLogo } from '@/components/game-bits';
import { EMPTY_FILTER, PropFilters, applyFilter, type PropFilter } from '@/components/prop-filters';
import { americanText, edgeText, kickoffText, lineText, probText, resultOf, roleOf, statLabel, toProp, type PropRow } from '@/lib/props';
import { arr, errText, num, obj, str, useFlash } from './lib';
import { ConfirmButton, Empty, LoadState, Panel, Pill } from './ui';

type Pick = PropRow & { key: string; official: boolean; picked?: string; suspect: boolean; started: boolean; raw: string };
const toPicks = (v: unknown): Pick[] => arr(v).flatMap((c) => {
  const r = toProp(c);
  return r ? [{ ...r, key: str(c.key), official: c.official === true, picked: str(c.picked), suspect: c.suspect === true, started: c.started === true, raw: str(c.result) }] : [];
});

/**
 * Hand-pick the week's official props: up to 10 starters (backups are no longer picked).
 * A published prop is final and locks at its own game's kickoff.
 */
export function PropPicks({ season, week }: { season: number | null; week: number | null }) {
  const qc = useQueryClient();
  const flash = useFlash();
  const ready = season !== null && week !== null;
  const key = ['admin-prop-picks', season, week];
  const q = useQuery({ queryKey: key, enabled: ready, refetchInterval: 60_000,
    queryFn: () => customFetch(`/api/admin/prop-picks?season=${season}&week=${week}`) });
  const doc = obj(q.data);
  const candidates = useMemo(() => toPicks(doc.candidates), [doc.candidates]);
  const official = useMemo(() => toPicks(doc.official), [doc.official]);
  const remaining = { Starter: num(obj(doc.remaining).Starter) ?? 0, Backup: num(obj(doc.remaining).Backup) ?? 0 };
  const cap = num(doc.cap) ?? 10;
  // Games whose player lines the books have not posted yet: they are checked again every few hours.
  const waiting = arr(doc.waiting).map((g) => `${str(g.away_team)} @ ${str(g.home_team)}`);
  const [f, setF] = useState<PropFilter>({ ...EMPTY_FILTER });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Plays the model flags as "likely out or limited" (an edge over 30 points, or under a quarter
  // of the snaps) are almost always a stale book line, so they stay out of the list unless asked for.
  const [showFlagged, setShowFlagged] = useState(false);
  const flagged = candidates.filter((c) => !c.official && c.suspect).length;
  const open = candidates.filter((c) => !c.official && (showFlagged || !c.suspect));
  const byKey = useMemo(() => new Map(open.map((c) => [c.key, c])), [open]);
  // Selections that vanished (game started, already official) drop out on their own.
  const chosen = [...picked].map((k) => byKey.get(k)).filter((c): c is Pick => !!c);
  const count = (role: string) => chosen.filter((c) => roleOf(c) === role).length;
  const over = { Starter: count('Starter') > remaining.Starter, Backup: count('Backup') > remaining.Backup };
  const rows = applyFilter(open, f, false) as Pick[];
  const toggle = (c: Pick) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(c.key)) n.delete(c.key);
    else if (count(roleOf(c)) < remaining[roleOf(c) as 'Starter' | 'Backup']) n.add(c.key);
    else flash('warn', `No ${roleOf(c).toLowerCase()} slots left this week.`);
    return n;
  });
  const publish = useMutation({
    mutationFn: () => customFetch('/api/admin/prop-picks', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ season, week, keys: chosen.map((c) => c.key) }) }),
    onSuccess: () => { flash('ok', `${chosen.length} props published`); setPicked(new Set()); void qc.invalidateQueries({ queryKey: key }); void qc.invalidateQueries({ queryKey: getGetAdminRecordQueryKey() }); void qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).includes('prop-slates') }); },
    onError: (e) => { flash('bad', `Publish failed: ${errText(e)}`); void qc.invalidateQueries({ queryKey: key }); },
  });
  // The row leaves the list the moment Remove is confirmed; the server call and the refresh
  // follow in the background. If the server refuses, the row comes back with the reason.
  const remove = useMutation({
    mutationKey: ['remove-official-prop'],
    mutationFn: (k: string) => customFetch('/api/admin/prop-picks/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ season, week, keys: [k] }) }),
    onMutate: async (k: string) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData(key);
      qc.setQueryData(key, (old: unknown) => {
        if (!old || typeof old !== 'object') return old;
        const d = old as Record<string, unknown>;
        const gone = arr(d.official).find((r) => str(r.key) === k);
        const role = str(obj(gone).role, 'Starter'); const left = obj(d.remaining);
        return { ...d, official: arr(d.official).filter((r) => str(r.key) !== k), remaining: gone ? { ...left, [role]: (num(left[role]) ?? 0) + 1 } : left };
      });
      return { before };
    },
    onSuccess: () => { flash('ok', 'Prop removed; the slot is open again'); },
    onError: (e, _k, ctx) => { if (ctx?.before !== undefined) qc.setQueryData(key, ctx.before); flash('bad', `Remove failed: ${errText(e)}`); },
    // Refresh once the last removal in a row has finished, so a quick second removal is not undone on screen.
    onSettled: () => { if (qc.isMutating({ mutationKey: ['remove-official-prop'] }) <= 1) { void qc.invalidateQueries({ queryKey: key }); void qc.invalidateQueries({ queryKey: getGetAdminRecordQueryKey() }); } },
  });
  if (!ready) return null;
  const used = (role: 'Starter' | 'Backup') => cap - remaining[role];
  const backupsOn = !Array.isArray(doc.roles) || doc.roles.includes('Backup');
  return (
    <>
      <Panel title="Pick this week's official props" testid="panel-prop-picks"
        right={<>
          <Pill v={`Starters ${used('Starter') + count('Starter')}/${cap}`} t={over.Starter ? 'bad' : count('Starter') ? 'warn' : used('Starter') >= cap ? 'ok' : ''} testid="status-starter-count" />
          {backupsOn && <Pill v={`Backups ${used('Backup') + count('Backup')}/${cap}`} t={over.Backup ? 'bad' : count('Backup') ? 'warn' : used('Backup') >= cap ? 'ok' : ''} testid="status-backup-count" />}
          <ConfirmButton className="adm-btn pri" disabled={!chosen.length || over.Starter || over.Backup || publish.isPending}
            title={`Publish ${chosen.length} props?`} confirmLabel="Publish"
            body={<>These become official and count in the public record. They cannot be changed or removed afterwards.<ul className="mt-2 text-[.78rem] list-disc pl-4">{chosen.map((c) => <li key={c.key}>{c.player_name} · {statLabel(c.stat)} {lineText(c)} ({americanText(c.price)})</li>)}</ul></>}
            onConfirm={() => publish.mutate()} testid="button-publish-picks"><Send size={13} />{publish.isPending ? 'Publishing...' : `Publish selected (${chosen.length})`}</ConfirmButton>
        </>}>
        {!q.data ? <LoadState q={q} what="props" /> : <>
          <p className="text-[.78rem] mb-3" style={{ color: 'var(--sl-muted)' }}>Tick up to {cap} starters{backupsOn ? ` and ${cap} backups` : ''} for the week, then publish. They are listed by expected return at the best price. You can publish in batches (Thursday first, Sunday later). Each prop locks at its own kickoff; games that have started are not listed. Any slots you leave open are filled automatically with the highest-edge props one hour before each day's first kickoff; the automatic fill skips players who look out or limited.</p>
          {waiting.length > 0 && <p className="text-[.78rem] mb-3" style={{ color: 'var(--sl-muted)' }} data-testid="text-waiting-lines">
            <b>No player lines yet for {waiting.length} game{waiting.length === 1 ? '' : 's'}:</b> {waiting.join(', ')}. The books post most Sunday games' props midweek. These are checked again every few hours and show up here on their own once the lines are up.
          </p>}
          <PropFilters rows={open} f={f} set={setF} cls="adm-in w-full" />
          {flagged > 0 && <label className="flex items-center gap-2 mt-2 text-[.74rem]" style={{ color: 'var(--sl-muted)' }}>
            <input type="checkbox" checked={showFlagged} onChange={(e) => setShowFlagged(e.target.checked)} data-testid="checkbox-show-flagged" />
            Show {flagged} play{flagged === 1 ? '' : 's'} left out because the player looks out or limited
          </label>}
          {rows.length ? (
            <div className="adm-scroll overflow-x-auto mt-3"><table className="sl-table" data-testid="table-prop-picks">
              <thead><tr><th></th><th>Player</th><th>Game</th><th>Prop</th><th>Price</th><th>Book</th><th>Model</th><th>Edge</th><th>Kickoff</th></tr></thead>
              <tbody>{rows.map((r) => {
                const on = picked.has(r.key);
                return (
                  <tr key={r.key} onClick={() => toggle(r)} className="cursor-pointer" style={on ? { background: '#e3efe6' } : undefined} data-testid={`row-pick-${r.key}`}>
                    <td><input type="checkbox" checked={on} onChange={() => toggle(r)} onClick={(e) => e.stopPropagation()} aria-label={`Select ${r.player_name} ${statLabel(r.stat)}`} data-testid={`checkbox-pick-${r.key}`} /></td>
                    <td><div className="flex items-center gap-2"><TeamLogo team={r.team} size={20} /><div className="leading-tight"><div className="font-semibold text-[.8rem]">{r.player_name}</div><div className="text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>{r.position ?? ''} · {roleOf(r)}</div>{r.suspect && <div className="text-[.62rem] flex items-center gap-1" style={{ color: 'var(--sl-clay, #9a4826)' }} data-testid={`suspect-${r.key}`}><TriangleAlert size={10} />Check he is playing: edge this big usually means out or limited</div>}</div></div></td>
                    <td>{r.away_team} @ {r.home_team}</td>
                    <td className="font-semibold">{statLabel(r.stat)} {lineText(r)}</td>
                    <td>{americanText(r.price)}</td><td>{r.book ?? ''}</td>
                    <td>{probText(r.probability)}</td>
                    <td style={{ color: 'var(--sl-teal)' }}>{edgeText(r.probability_edge)}</td>
                    <td>{kickoffText(r.kickoff)}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          ) : <div className="mt-3"><Empty title={open.length ? 'No props match these filters' : 'No props to pick from yet'}>{open.length ? 'Clear a filter.' : 'Props appear after a game is simmed and its player lines are pulled. Games that have started are not listed.'}</Empty></div>}
        </>}
      </Panel>
      <Panel title={`Official props this week · ${official.length}`} testid="panel-official-props">
        {official.length ? (
          <div className="adm-scroll overflow-x-auto"><table className="sl-table" data-testid="table-official-props">
            <thead><tr><th>Player</th><th>Game</th><th>Prop</th><th>Price</th><th>Role</th><th>Chosen</th><th>Result</th><th></th></tr></thead>
            <tbody>{official.map((r) => { const res = resultOf(r); const voided = r.raw.toLowerCase() === 'v'; return (
              <tr key={r.key} data-testid={`row-official-${r.key}`}>
                <td className="font-semibold">{r.player_name}</td><td>{r.away_team} @ {r.home_team}</td>
                <td>{statLabel(r.stat)} {lineText(r)}</td><td>{americanText(r.price)}</td><td>{roleOf(r)}</td>
                <td>{r.picked === 'hand' ? 'By you' : 'Automatic'}</td>
                <td>{voided ? <Pill v="Void: did not play" /> : res ? <Pill v={res === 'W' ? 'Hit' : res === 'L' ? 'Miss' : 'Push'} t={res === 'W' ? 'ok' : res === 'L' ? 'bad' : ''} /> : r.started ? 'In play' : 'Pending'}</td>
                <td className="text-right">{!r.started && <ConfirmButton className="adm-btn sm" title={`Remove ${r.player_name}?`} confirmLabel="Remove" body={<>This takes <b>{r.player_name} · {statLabel(r.stat)} {lineText(r)}</b> off the official list before kickoff and frees the slot. It will not count in the record.</>} onConfirm={() => remove.mutate(r.key)} testid={`button-remove-${r.key}`}><Trash2 size={12} />Remove</ConfirmButton>}</td>
              </tr>); })}</tbody>
          </table></div>
        ) : <Empty title="No official props yet">Pick some above, or wait for the automatic fill before kickoff.</Empty>}
        <p className="mt-2 text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>A prop can be removed until its game kicks off. After kickoff it is final; if the player does not play it is voided and does not count.</p>
      </Panel>
    </>
  );
}
