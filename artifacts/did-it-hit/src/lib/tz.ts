// DST-safe timezone helpers built on Intl (no extra deps).
export const CENTRAL = "America/Chicago";

type Parts = { y: number; m: number; d: number; h: number; min: number; wd: number };

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function zoneParts(date: Date, tz: string): Parts {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(date)) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, wd: WD[p.weekday] ?? 0 };
}

function offsetMs(date: Date, tz: string) {
  const p = zoneParts(date, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
  return asUtc - Math.floor(date.getTime() / 60000) * 60000;
}

/** Wall-clock time in `tz` to a real instant. Re-checks the offset so DST transitions resolve correctly. */
export function zonedToUtc(y: number, m: number, d: number, h: number, min: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, h, min);
  let t = guess - offsetMs(new Date(guess), tz);
  t = guess - offsetMs(new Date(t), tz);
  return new Date(t);
}

/** Next occurrence (strictly after `from`) of weekday at hour:00 in tz. */
export function nextWeekdayAt(weekday: number, hour: number, from: Date, tz: string): Date {
  const p = zoneParts(from, tz);
  for (let add = 0; add < 8; add++) {
    const base = new Date(Date.UTC(p.y, p.m - 1, p.d + add));
    if (base.getUTCDay() !== weekday) continue;
    const c = zonedToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), hour, 0, tz);
    if (c.getTime() > from.getTime()) return c;
  }
  return from;
}

/** "YYYY-MM-DDTHH:mm" wall time in tz -> Date */
export function localInputToDate(v: string, tz: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  return zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], tz);
}

export function dateToLocalInput(d: Date, tz: string) {
  const p = zoneParts(d, tz);
  const z = (n: number) => String(n).padStart(2, "0");
  return `${p.y}-${z(p.m)}-${z(p.d)}T${z(p.h)}:${z(p.min)}`;
}

export function shortWhen(iso: string | Date, tz: string) {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" }).format(d).replace(":00", "");
}

export function tzAbbr(d: Date, tz: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(d).find((x) => x.type === "timeZoneName")?.value ?? "";
}
