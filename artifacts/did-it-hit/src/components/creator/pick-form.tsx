import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronsUpDown, Lock, Send, ShieldCheck, X } from "lucide-react";
import {
  getGetCreatorRosterQueryKey,
  getGetCreatorScheduleQueryKey,
  useGetCreatorRoster,
  useGetCreatorSchedule,
  usePostCreatorPick,
  type EntryGame,
  type EntryOption,
} from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { ErrorState } from "@/components/bits";
import { usePrefs } from "@/components/prefs";
import { invalidateAll } from "@/lib/admin";
import { errMsg, odds as fmtOdds } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CENTRAL, dateToLocalInput, localInputToDate, nextWeekdayAt, shortWhen, tzAbbr } from "@/lib/tz";

const BOOK_KEY = "receipts.lastBook";
const UNIT_PRESETS = [0.5, 1, 1.5, 2, 3];
const SKILL = ["QB", "RB", "WR", "TE", "FB"];
type Release = "now" | "wed" | "fri" | "sat" | "kickoff" | "custom";
const RELEASES: { key: Release; label: string; wd?: number }[] = [
  { key: "now", label: "Now" },
  { key: "wed", label: "Wed 9 AM", wd: 3 },
  { key: "fri", label: "Fri 9 AM", wd: 5 },
  { key: "sat", label: "Sat 9 AM", wd: 6 },
  { key: "kickoff", label: "At kickoff" },
  { key: "custom", label: "Custom" },
];

const kind = (key: string) => {
  const k = key.toLowerCase();
  if (k.includes("anytime")) return "yes";
  if (k === "h2h" || k.includes("moneyline")) return "ml";
  if (k.includes("team_total")) return "teamtotal";
  if (k.includes("spread")) return "spread";
  return "ou";
};
const isGameMarket = (key: string) => /^(h2h|moneyline|spreads?|totals?|team_totals?|alternate_team_totals)$/i.test(key);

export function PickForm({ creatorId, creatorName }: { creatorId?: number; creatorName: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { timezone } = usePrefs();
  const [week, setWeek] = useState<number | undefined>(undefined);
  const params = week ? { week } : undefined;
  const sched = useGetCreatorSchedule(params, { query: { queryKey: getGetCreatorScheduleQueryKey(params), refetchInterval: 60_000 } });
  const s = sched.data;

  const [gameId, setGameId] = useState("");
  const [mode, setMode] = useState<"player" | "game">("player");
  const [player, setPlayer] = useState("");
  const [market, setMarket] = useState("");
  const [line, setLine] = useState("");
  const [side, setSide] = useState("");
  const [team, setTeam] = useState("");
  const [book, setBook] = useState(() => localStorage.getItem(BOOK_KEY) ?? "");
  const [oddsText, setOddsText] = useState("");
  const [units, setUnits] = useState(1);
  const [unitsText, setUnitsText] = useState("");
  const [release, setRelease] = useState<Release>("kickoff");
  const [custom, setCustom] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const post = usePostCreatorPick();
  const oddsRef = useRef<HTMLInputElement>(null);

  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);

  const games = useMemo(() => [...(s?.games ?? [])].sort((a, b) => a.kickoff.localeCompare(b.kickoff)), [s]);
  const game = games.find((g) => g.id === gameId);
  const kickoff = game ? new Date(game.kickoff) : null;
  const markets = useMemo(() => (s?.markets ?? []).filter((m) => (mode === "game") === isGameMarket(m.key)), [s, mode]);
  const mk = market ? kind(market) : null;
  const marketLabel = s?.markets.find((m) => m.key === market)?.label ?? market;
  const bookLabel = s?.books.find((b) => b.key === book)?.label ?? book;

  useEffect(() => { if (s && week === undefined) setWeek(s.current_week); }, [s, week]);
  useEffect(() => { if (s && book && !s.books.some((b) => b.key === book)) setBook(""); }, [s, book]);
  useEffect(() => { if (markets.length && !markets.some((m) => m.key === market)) setMarket(markets[0].key); }, [markets, market]);
  useEffect(() => { setSide(mk === "yes" ? "Yes" : ""); setTeam(""); if (mk === "yes" || mk === "ml") setLine(""); }, [mk]);
  useEffect(() => { setConfirming(false); setError(null); }, [gameId, player, market, line, side, team, book, oddsText, units, release, custom]);

  const releaseAt = (r: Release): Date | null => {
    if (!kickoff) return null;
    if (r === "now") return now;
    if (r === "kickoff") return kickoff;
    if (r === "custom") return custom ? localInputToDate(custom, CENTRAL) : null;
    const wd = RELEASES.find((x) => x.key === r)?.wd ?? 0;
    return nextWeekdayAt(wd, 9, now, CENTRAL);
  };
  const releaseOk = (r: Release) => { const d = releaseAt(r); return !!d && !!kickoff && d.getTime() <= kickoff.getTime() && (r === "now" || d.getTime() >= now.getTime() - 60_000); };
  useEffect(() => { if (release !== "custom" && release !== "kickoff" && !releaseOk(release)) setRelease("kickoff"); });

  const finalSide = mk === "teamtotal" ? (team && side && game ? `${team === game.home ? "home" : "away"}_${side.toLowerCase()}` : "") : mk === "ml" || mk === "spread" ? (team && game ? team === game.home ? "home" : "away" : "") : side;
  const needsLine = mk !== "yes" && mk !== "ml";
  const oddsNum = Number(oddsText.replace(/[^\d.-]/g, ""));
  const oddsValid = /^[+-]?\d{3,5}$/.test(oddsText.trim()) && Math.abs(oddsNum) >= 100;
  const unitsValid = units >= 0.1 && units <= 10 && Math.round(units * 10) === units * 10;

  const missing: string[] = [];
  if (!game) missing.push("game");
  if (mode === "player" && !player) missing.push("player");
  if (!market) missing.push("market");
  if (needsLine && line.trim() === "") missing.push("line");
  if (!finalSide) missing.push("side");
  if (!book) missing.push("book");
  if (!oddsValid) missing.push("odds");
  if (!unitsValid) missing.push("units");
  if (!releaseOk(release)) missing.push("release time");

  const rel = releaseAt(release);
  const relLabel = release === "now" ? "now" : release === "kickoff" ? "at kickoff" : rel ? `${shortWhen(rel, CENTRAL)} ${tzAbbr(rel, CENTRAL)}` : "";
  const subject = mode === "player" ? player : game ? `${game.away} @ ${game.home}` : "";
  const lineTxt = needsLine && line ? (mk === "spread" && Number(line) > 0 ? `+${Number(line)}` : String(Number(line))) : "";
  const sideTxt = mk === "spread" ? `${team} ${lineTxt}` : mk === "ml" ? `${team} ML` : mk === "teamtotal" ? `${team} ${side} ${lineTxt}` : `${side}${lineTxt ? ` ${lineTxt}` : ""}`;
  const confirmLine = `${subject} ${marketLabel} ${sideTxt.trim()} ${oddsValid ? fmtOdds(oddsNum).replace("\u2212", "-") : ""} @ ${bookLabel} · ${units}u, public ${relLabel}.`;

  const submit = () => {
    setError(null);
    if (missing.length) return setError(`Still needed: ${missing.join(", ")}.`);
    if (!confirming) return setConfirming(true);
    localStorage.setItem(BOOK_KEY, book);
    post.mutate(
      {
        data: {
          ...(creatorId ? { creator_id: creatorId } : {}),
          game_id: gameId,
          market_key: market,
          ...(mode === "player" ? { player_name: player } : {}),
          side: finalSide,
          ...(needsLine ? { line_point: Number(line) } : {}),
          book,
          odds_taken: oddsNum,
          units,
          release_at: (release === "now" ? new Date() : rel!).toISOString(),
        },
      },
      {
        onSuccess: () => {
          invalidateAll(qc);
          qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith("/api/dih/creator") });
          toast({ title: "Pick posted", description: confirmLine });
          setPlayer(""); setLine(""); setOddsText(""); setConfirming(false);
          if (mk !== "yes") setSide("");
          setTeam("");
        },
        onError: (e) => { setConfirming(false); setError(errMsg(e)); },
      },
    );
  };

  if (sched.isError) return <ErrorState title="Schedule unavailable" message={errMsg(sched.error)} onRetry={() => sched.refetch()} />;

  return (
    <div className="overflow-hidden rounded-md border bg-card" data-testid="form-new-pick">
      <div className="flex items-center justify-between bg-primary px-5 py-3 text-primary-foreground">
        <span className="num min-w-0 truncate pr-3 text-[11px] font-bold uppercase tracking-[0.25em]">New pick · {creatorName}</span>
        <span className="num shrink-0 text-[10px] font-bold uppercase tracking-widest opacity-80">Locked on post</span>
      </div>
      <div className="perf bg-primary" />
      <div className="space-y-5 p-4 sm:p-6">
        {/* Week + league */}
        <div className="grid grid-cols-[1fr_auto] items-end gap-3">
          <Field label="Week">
            {!s ? <Skeleton className="h-11 w-full" /> : (
              <Select value={String(week ?? s.current_week)} onValueChange={(v) => { setWeek(Number(v)); setGameId(""); setPlayer(""); }}>
                <SelectTrigger className="num h-11" data-testid="select-week"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 22 }, (_, i) => i + 1).map((w) => (
                    <SelectItem key={w} value={String(w)}>Week {w}{w === s.current_week ? "  · current" : ""}{w > 18 ? " · playoffs" : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <div className="flex h-11 items-center rounded-[5px] border p-0.5" data-testid="switch-league">
            <span className="num rounded-[3px] bg-foreground px-2.5 py-1.5 text-[11px] font-bold text-background">NFL</span>
            <span className="num px-2 text-[10px] uppercase tracking-wider text-muted-foreground" title="More leagues later">more soon</span>
          </div>
        </div>

        {/* Game */}
        <Field label="Game" hint={kickoff ? `Event time set from schedule: ${shortWhen(kickoff, timezone)}` : undefined}>
          {sched.isLoading ? <Skeleton className="h-11 w-full" /> : (
            <Select value={gameId} onValueChange={(v) => { setGameId(v); setPlayer(""); setTeam(""); }}>
              <SelectTrigger className="num h-11" data-testid="select-game"><SelectValue placeholder={games.length ? "Choose a game" : "No games this week"} /></SelectTrigger>
              <SelectContent>
                {games.map((g) => (
                  <SelectItem key={g.id} value={g.id} disabled={g.started} data-testid={`option-game-${g.id}`}>
                    {gameLabel(g, timezone)}{g.started ? " · started" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>

        {/* Type */}
        <div className="grid grid-cols-2 gap-1 rounded-[6px] border bg-muted/40 p-1" data-testid="toggle-pick-type">
          {(["player", "game"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} data-testid={`button-type-${m}`} className={cn("h-10 rounded-[4px] text-sm font-semibold transition-all", mode === m ? "bg-card text-foreground shadow-sm ring-1 ring-primary/60" : "text-muted-foreground hover:text-foreground")}>
              {m === "player" ? "Player prop" : "Game line"}
            </button>
          ))}
        </div>

        {mode === "player" && (
          <Field label="Player">
            <PlayerPicker game={game} value={player} onChange={setPlayer} />
          </Field>
        )}

        <Field label="Market">
          <Select value={market} onValueChange={setMarket}>
            <SelectTrigger className="h-11" data-testid="select-market"><SelectValue placeholder="Market" /></SelectTrigger>
            <SelectContent>{markets.map((m) => <SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>)}</SelectContent>
          </Select>
        </Field>

        {/* Line + side */}
        <div className={cn("grid gap-3", needsLine ? "grid-cols-[minmax(0,7rem)_1fr]" : "grid-cols-1")}>
          {needsLine && (
            <Field label="Line">
              <Input inputMode="decimal" className="num h-11 text-lg font-bold" placeholder={mk === "spread" ? "-3.5" : "64.5"} value={line} onChange={(e) => setLine(e.target.value.replace(/[^\d.+-]/g, ""))} data-testid="input-line" />
            </Field>
          )}
          <Field label="Side">
            <div className="space-y-2">
              {(mk === "ml" || mk === "spread" || mk === "teamtotal") && (
                <Chips testId="team" value={team} onChange={setTeam} options={game ? [game.away, game.home] : []} empty="Pick a game first" />
              )}
              {(mk === "ou" || mk === "teamtotal") && <Chips testId="side" value={side} onChange={setSide} options={["Over", "Under"]} />}
              {mk === "yes" && <Chips testId="side" value="Yes" onChange={() => undefined} options={["Yes"]} />}
            </div>
          </Field>
        </div>

        <div className="grid grid-cols-[1fr_minmax(0,8rem)] gap-3">
          <Field label="Book">
            <Select value={book} onValueChange={setBook}>
              <SelectTrigger className="h-11" data-testid="select-book"><SelectValue placeholder="Book" /></SelectTrigger>
              <SelectContent>{(s?.books ?? []).map((b: EntryOption) => <SelectItem key={b.key} value={b.key}>{b.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Odds taken">
            <Input ref={oddsRef} inputMode="numeric" className={cn("num h-11 text-lg font-bold", oddsText && !oddsValid && "border-loss")} placeholder="+120" value={oddsText} onChange={(e) => setOddsText(e.target.value.replace(/[^\d+-]/g, "").slice(0, 6))} data-testid="input-odds" />
          </Field>
        </div>

        {/* Units */}
        <Field label="Units" hint="0.1 to 10, one decimal. Official record stays flat 1u; this drives the as-sized number.">
          <div className="flex flex-wrap items-center gap-1.5">
            {UNIT_PRESETS.map((u) => (
              <button key={u} type="button" onClick={() => { setUnits(u); setUnitsText(""); }} data-testid={`button-units-${u}`} className={cn("num h-10 min-w-[3.25rem] rounded-[4px] border px-3 text-sm font-bold transition-colors", units === u && !unitsText ? "border-primary bg-primary text-primary-foreground" : "hover:border-foreground/40")}>
                {u}u
              </button>
            ))}
            <Input inputMode="decimal" placeholder="Custom" value={unitsText} onChange={(e) => { const v = e.target.value.replace(/[^\d.]/g, "").slice(0, 4); setUnitsText(v); if (v) setUnits(Number(v)); else setUnits(1); }} className={cn("num h-10 w-24", unitsText && "border-primary", unitsText && !unitsValid && "border-loss")} data-testid="input-units-custom" />
          </div>
        </Field>

        {/* Release */}
        <Field label="Goes public" hint="Central time. Private until then; never later than kickoff.">
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
            {RELEASES.map((r) => {
              const ok = r.key === "custom" || (kickoff ? releaseOk(r.key) : r.key === "kickoff");
              return (
                <button key={r.key} type="button" disabled={!ok} onClick={() => { setRelease(r.key); if (r.key === "custom" && !custom && kickoff) setCustom(dateToLocalInput(kickoff, CENTRAL)); }} data-testid={`button-release-${r.key}`}
                  className={cn("h-10 rounded-[4px] border text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-35", release === r.key ? "border-primary bg-primary/15 text-primary" : "hover:border-foreground/40")}>
                  {r.label}
                </button>
              );
            })}
          </div>
          {release === "custom" && (
            <Input type="datetime-local" className="num mt-2 h-11" value={custom} max={kickoff ? dateToLocalInput(kickoff, CENTRAL) : undefined} onChange={(e) => setCustom(e.target.value)} data-testid="input-release-custom" />
          )}
          {kickoff && rel && (
            <div className={cn("num mt-2 flex items-center gap-1.5 text-[11px]", releaseOk(release) ? "text-muted-foreground" : "text-loss")} data-testid="text-release-preview">
              <Lock className="h-3 w-3" />
              {releaseOk(release) ? `Public ${release === "now" ? "immediately" : `${shortWhen(rel, timezone)} (${tzAbbr(rel, timezone)})`}` : "Must be between now and kickoff."}
            </div>
          )}
        </Field>

        {error && <p className="flex items-start gap-2 text-sm text-loss" data-testid="text-pick-error"><X className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}

        {confirming && (
          <div className="rise rounded-[5px] border-2 border-primary bg-primary/10 p-3" data-testid="text-confirm-line">
            <div className="num text-sm font-bold leading-snug">{confirmLine}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">Picks can't be edited after posting.</div>
          </div>
        )}

        <div className="flex gap-2">
          {confirming && <Button variant="outline" className="h-12" onClick={() => setConfirming(false)} data-testid="button-cancel-confirm">Back</Button>}
          <Button className="h-12 flex-1 text-base font-bold" disabled={post.isPending} onClick={submit} data-testid="button-post-pick">
            {post.isPending ? "Posting..." : confirming ? <><ShieldCheck className="mr-2 h-5 w-5" /> Confirm and post</> : <><Send className="mr-2 h-4 w-4" /> Post pick</>}
          </Button>
        </div>
        <p className="text-center text-[11px] text-muted-foreground">Server stamps the post time. Price is checked against the live market for your book.</p>
      </div>
    </div>
  );
}

function gameLabel(g: EntryGame, tz: string) {
  return `${g.away} @ ${g.home} · ${shortWhen(g.kickoff, tz)}`;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">{label}</div>
      {children}
      {hint && <div className="mt-1.5 text-[11px] leading-snug text-muted-foreground">{hint}</div>}
    </div>
  );
}

function Chips({ value, onChange, options, empty, testId }: { value: string; onChange: (v: string) => void; options: string[]; empty?: string; testId: string }) {
  if (!options.length) return <div className="flex h-11 items-center text-xs text-muted-foreground">{empty}</div>;
  return (
    <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}>
      {options.map((o) => (
        <button key={o} type="button" onClick={() => onChange(o)} data-testid={`button-${testId}-${o.toLowerCase()}`} className={cn("num h-11 rounded-[4px] border text-sm font-bold transition-colors", value === o ? "border-primary bg-primary text-primary-foreground" : "hover:border-foreground/40")}>
          {o}
        </button>
      ))}
    </div>
  );
}

function PlayerPicker({ game, value, onChange }: { game?: EntryGame; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const p = { game_id: game?.id ?? "" };
  const roster = useGetCreatorRoster(p, { query: { queryKey: getGetCreatorRosterQueryKey(p), enabled: !!game, staleTime: 10 * 60_000, refetchInterval: false } });
  const sorted = useMemo(() => {
    const rank = (pos: string) => { const i = SKILL.indexOf(pos.toUpperCase()); return i === -1 ? 99 : i; };
    return [...(roster.data ?? [])].sort((a, b) => rank(a.position) - rank(b.position) || a.name.localeCompare(b.name));
  }, [roster.data]);
  const teams = Array.from(new Set(sorted.map((r) => r.team)));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" disabled={!game} data-testid="button-player-picker" className="flex h-11 w-full items-center justify-between rounded-[5px] border bg-background px-3 text-left text-sm transition-colors hover:border-foreground/40 disabled:opacity-50">
          <span className={cn(!value && "text-muted-foreground")}>{value || (game ? "Search player" : "Pick a game first")}</span>
          <ChevronsUpDown className="h-4 w-4 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command>
          <CommandInput placeholder="Type a name: kit, St. Brown..." data-testid="input-player-search" />
          <CommandList className="max-h-72">
            {roster.isLoading ? <div className="space-y-2 p-3"><Skeleton className="h-6" /><Skeleton className="h-6" /><Skeleton className="h-6" /></div> : (
              <>
                <CommandEmpty>{roster.isError ? errMsg(roster.error) : "No player on these rosters."}</CommandEmpty>
                {teams.map((t) => (
                  <CommandGroup key={t} heading={t}>
                    {sorted.filter((r) => r.team === t).map((r) => (
                      <CommandItem key={`${r.team}-${r.name}`} value={`${r.name} ${r.team} ${r.position}`} onSelect={() => { onChange(r.name); setOpen(false); }} data-testid={`option-player-${r.name}`}>
                        <Check className={cn("mr-2 h-4 w-4", value === r.name ? "opacity-100 text-primary" : "opacity-0")} />
                        <span className="flex-1">{r.name}</span>
                        <span className="num text-[10px] text-muted-foreground">{r.position}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                ))}
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
