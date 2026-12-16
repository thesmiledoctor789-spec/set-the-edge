import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { obj, str, useRunCommand, type Doc } from './lib';
import { ConfirmButton } from './ui';

/* ---------------- Schedule (Operations) ---------------- */
type Sched = Record<string, string>;
const SCHED_FIELDS: { k: string; l: string; hint: string; type: 'time' | 'number' }[] = [
  { k: 'thursday_time', l: 'Thursday games: update run', hint: 'News, lines and re-sim on Wednesday at this time', type: 'time' },
  { k: 'sunday_time', l: 'Sunday games: update run', hint: 'Saturday at this time (includes international games)', type: 'time' },
  { k: 'monday_time', l: 'Monday games: update run', hint: 'Sunday at this time', type: 'time' },
  { k: 'freeze_hours', l: 'Freeze hours before kickoff', hint: 'Scheduled updates and line moves stop here. News re-sims and Re-run now keep working', type: 'number' },
  { k: 'news_cutoff_minutes', l: 'News cutoff: minutes before kickoff', hint: 'Last moment an injury, inactive or weather re-sim (or a re-run you start) can publish', type: 'number' },
  { k: 'availability_change', l: 'Availability index change', hint: 'Minimum unit-index change for a material injury trigger', type: 'number' },
  { k: 'wind_change_mph', l: 'Wind change in MPH', hint: 'Minimum change in forecast wind; roof changes always qualify', type: 'number' },
  { k: 'spread_flip_points', l: 'Spread flip edge', hint: 'Points toward the new side, plus a material trigger', type: 'number' },
  { k: 'total_flip_points', l: 'Total flip edge', hint: 'Points toward the new side, plus a material trigger', type: 'number' },
  { k: 'winner_flip_probability', l: 'Winner flip edge', hint: 'Probability fraction: 0.06 = 6 percentage points', type: 'number' },
  { k: 'game_day_hours', l: 'Game day: hours before kickoff', hint: 'Line update and post kit', type: 'number' },
  { k: 'early_cutoff', l: 'Early kickoff cutoff', hint: 'Kickoffs before this get kits the night before', type: 'time' },
  { k: 'early_kit_time', l: 'Early games: kit night before at', hint: 'For 9:30 AM international games', type: 'time' },
];
const toForm = (s: Doc): Sched => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, str(v)]));

export function ScheduleEditor({ schedule }: { schedule: unknown }) {
  const { run, isBusy } = useRunCommand();
  const server = obj(schedule);
  const sig = JSON.stringify(server);
  const [f, setF] = useState<Sched>(() => toForm(server));
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setF(toForm(JSON.parse(sig) as Doc)); }, [sig, dirty]);
  if (!Object.keys(server).length) return <div className="text-[.78rem]" style={{ color: 'var(--sl-muted)' }}>Schedule settings are not available from the server yet.</div>;
  const payload = (): Doc => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof server[k] === 'boolean' ? v === 'true' : typeof server[k] === 'number' ? Number(v) : v]));
  const valid = SCHED_FIELDS.every((x) => f[x.k] === undefined || (x.type === 'number' ? Number.isFinite(Number(f[x.k])) && Number(f[x.k]) >= 0 : /^\d{1,2}:\d{2}$/.test(f[x.k])));
  return (
    <div className="flex flex-col gap-3" data-testid="form-schedule">
      <div className="grid sm:grid-cols-2 gap-3">
        {SCHED_FIELDS.filter((x) => server[x.k] !== undefined).map((x) => (
          <label key={x.k} className="flex flex-col gap-0.5"><span className="sl-label !mb-0">{x.l}</span>
            <input className="adm-in" type={x.type} step={x.type === 'number' ? 'any' : undefined} min={0} value={f[x.k] ?? ''} onChange={(e) => { setF({ ...f, [x.k]: e.target.value }); setDirty(true); }} data-testid={`input-schedule-${x.k}`} />
            <span className="text-[.68rem]" style={{ color: 'var(--sl-muted)' }}>{x.hint}</span></label>
        ))}
      </div>
      <p className="text-[.74rem]" style={{ color: 'var(--sl-muted)' }}>All times Central. The first sims run and publish on their own once the prior week is final and its stats are in. A pick only changes side with real news and enough edge toward the other side.</p>
      <div className="flex gap-2 flex-wrap">
        <button className="adm-btn" disabled={!dirty} onClick={() => { setDirty(false); setF(toForm(server)); }} data-testid="button-schedule-discard">Discard</button>
        <ConfirmButton className="adm-btn pri" disabled={!dirty || !valid || isBusy('save_schedule')} title="Save schedule" confirmLabel="Save schedule"
          body="Future automatic runs move to these times. Runs already queued are not changed."
          onConfirm={async () => { const r = await run({ action: 'save_schedule', schedule: payload(), confirmed: true }, 'Schedule saved'); if (r) setDirty(false); }}
          testid="button-schedule-save"><Save size={13} />Save schedule</ConfirmButton>
      </div>
    </div>
  );
}
