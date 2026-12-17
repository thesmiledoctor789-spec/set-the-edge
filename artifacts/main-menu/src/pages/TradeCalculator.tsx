import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { customFetch } from "@workspace/api-client-react";
import { LeagueAuthBoundary } from "@/components/leagues/LeagueAuthBoundary";
import { Panel, PillSelect, ValuesCredit } from "@/components/league/LeagueUi";
import { ValuesSource } from "@/components/trade/ValuesSource";

interface Player { id: string; name: string; position: string; team: string | null; value: number }
interface Board { players: Player[]; freeAgentValue: number }
type Side = "A" | "B";
const MAX_PER_SIDE = 6;
const EVEN_BAND = 0.08;

const DEFAULTS = { scoring: "PPR", teams: "12", qb: "1", rb: "2", wr: "2", te: "1", flex: "1", superflex: "false", tePremium: "0" };
type Settings = typeof DEFAULTS;
const FIELDS: Array<{ key: keyof Settings; label: string; options: Array<[string, string]> }> = [
  { key: "scoring", label: "Scoring", options: [["PPR", "PPR"], ["HALF_PPR", "Half PPR"], ["STANDARD", "Standard"]] },
  { key: "teams", label: "Teams", options: ["8", "10", "12", "14", "16"].map((n) => [n, `${n} teams`]) },
  { key: "qb", label: "Quarterbacks", options: [["1", "1 QB"], ["2", "2 QB"]] },
  { key: "superflex", label: "Superflex", options: [["false", "No superflex"], ["true", "Superflex"]] },
  { key: "rb", label: "Running backs", options: ["1", "2", "3"].map((n) => [n, `${n} RB`]) },
  { key: "wr", label: "Wide receivers", options: ["1", "2", "3", "4"].map((n) => [n, `${n} WR`]) },
  { key: "te", label: "Tight ends", options: [["1", "1 TE"], ["2", "2 TE"]] },
  { key: "flex", label: "Flex spots", options: ["0", "1", "2", "3"].map((n) => [n, `${n} flex`]) },
  { key: "tePremium", label: "Tight end premium", options: [["0", "No TE premium"], ["0.5", "TE premium +0.5"], ["1", "TE premium +1"]] },
];

const whole = (n: number) => Math.round(n).toLocaleString();

/** Same judgement the server makes: each side's value above what a free agent would give. */
export function judge(board: Board, a: Player[], b: Player[]) {
  const side = (players: Player[]) => {
    const value = players.reduce((sum, p) => sum + p.value, 0);
    return { value, above: players.reduce((sum, p) => sum + Math.max(0, p.value - board.freeAgentValue), 0) };
  };
  const [sa, sb] = [side(a), side(b)];
  const larger = Math.max(sa.above, sb.above);
  const gap = larger > 0 ? Math.abs(sa.above - sb.above) / larger : 0;
  return { a: sa, b: sb, gap, winner: gap <= EVEN_BAND ? null : sa.above > sb.above ? ("A" as const) : ("B" as const) };
}

function SidePicker({ side, board, picked, taken, onToggle }: { side: Side; board: Board; picked: Player[]; taken: Set<string>; onToggle: (player: Player) => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !open) return [];
    return board.players.filter((p) => !taken.has(p.id) && p.name.toLowerCase().includes(q)).slice(0, 7);
  }, [board, query, taken, open]);
  return (
    <Panel className="p-5">
      <div data-testid={`calc-side-${side}`}>
        <h2 className="font-display text-base font-bold text-foreground">Side {side} gets</h2>
        <ul className="mt-3 space-y-1.5">
          {picked.map((player) => (
            <li key={player.id} className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
              <span className="min-w-0 truncate font-medium text-foreground">{player.name} <span className="text-xs font-normal text-muted-foreground">{player.position}{player.team ? ` · ${player.team}` : ""}</span></span>
              <span className="flex shrink-0 items-center gap-2 tabular-nums text-muted-foreground">
                {whole(player.value)}
                <button type="button" aria-label={`Remove ${player.name}`} onClick={() => onToggle(player)} className="rounded-full p-0.5 hover:bg-border hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
              </span>
            </li>
          ))}
        </ul>
        {picked.length < MAX_PER_SIDE && (
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input value={query} onChange={(event) => { setQuery(event.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} placeholder="Add a player" aria-label={`Add a player to side ${side}`}
              className="h-9 w-full rounded-full border border-border bg-card pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary" />
            {matches.length > 0 && (
              <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-border bg-card shadow-lg">
                {matches.map((player) => (
                  <li key={player.id}>
                    <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { onToggle(player); setQuery(""); }} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted">
                      <span className="min-w-0 truncate text-foreground">{player.name} <span className="text-xs text-muted-foreground">{player.position}{player.team ? ` · ${player.team}` : ""}</span></span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{whole(player.value)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}

export function TradeCalculatorExperience() {
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [rankingSetId, setRankingSetId] = useState("");
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);
  const [ids, setIds] = useState<Record<Side, string[]>>({ A: [], B: [] });

  useEffect(() => {
    let current = true;
    setFailed(false);
    const query = new URLSearchParams({ ...settings, ...(rankingSetId ? { rankingSetId } : {}) });
    void customFetch<Board>(`/api/trade-calculator/players?${query}`, { method: "GET" })
      .then((data) => { if (current) setBoard(data); })
      .catch(() => { if (current) { setFailed(true); if (rankingSetId) setRankingSetId(""); } });
    return () => { current = false; };
  }, [settings, rankingSetId]);

  const byId = useMemo(() => new Map((board?.players ?? []).map((p) => [p.id, p])), [board]);
  const picked = (side: Side) => ids[side].map((id) => byId.get(id)).filter((p): p is Player => !!p);
  const taken = useMemo(() => new Set([...ids.A, ...ids.B]), [ids]);
  const toggle = (side: Side) => (player: Player) => setIds((now) => ({
    ...now, [side]: now[side].includes(player.id) ? now[side].filter((id) => id !== player.id) : [...now[side], player.id].slice(0, MAX_PER_SIDE),
  }));
  const [a, b] = [picked("A"), picked("B")];
  const result = board && a.length && b.length ? judge(board, a, b) : null;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-4 py-8 sm:px-6" data-testid="trade-calculator-page">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">Trade Calculator</h1>
        <ValuesSource value={rankingSetId} onChange={setRankingSetId} />
      </div>
      <div className="flex flex-wrap gap-2" data-testid="calc-settings">
        {FIELDS.map((field) => (
          <PillSelect key={field.key} label={field.label} value={settings[field.key]} testId={`calc-${field.key}`} onChange={(value) => setSettings((now) => ({ ...now, [field.key]: value }))}>
            {field.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </PillSelect>
        ))}
      </div>

      {!board ? (
        <Panel className="p-8 text-center text-sm text-muted-foreground">{failed ? "Player values are unavailable right now." : "Loading player values…"}</Panel>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <SidePicker side="A" board={board} picked={a} taken={taken} onToggle={toggle("A")} />
            <SidePicker side="B" board={board} picked={b} taken={taken} onToggle={toggle("B")} />
          </div>
          {result && (
            <Panel className="p-5">
              <div data-testid="calc-result" className="flex flex-wrap items-center justify-between gap-4">
                <p className="font-display text-xl font-bold text-foreground">
                  {result.winner ? <>Side {result.winner} wins <span className="text-primary">by {Math.round(result.gap * 100)}%</span></> : "Even trade"}
                </p>
                <dl className="flex gap-6 text-sm">
                  {(["a", "b"] as const).map((key) => (
                    <div key={key}>
                      <dt className="text-xs uppercase tracking-wider text-muted-foreground">Side {key.toUpperCase()}</dt>
                      <dd className="font-semibold tabular-nums text-foreground">{whole(result[key].value)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </Panel>
          )}
        </>
      )}
      <ValuesCredit />
    </div>
  );
}

export function TradeCalculator() {
  return (
    <LeagueAuthBoundary title="Sign in to the Trade Calculator" description="Sign in to price any trade for your league's scoring and lineup.">
      <TradeCalculatorExperience />
    </LeagueAuthBoundary>
  );
}
