import { type ReactNode } from "react";
import { useGetConfig } from "@workspace/dih-api-client-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BET_TYPES, BET_TYPE_LABEL, LEAGUES, MARKET_SUGGESTIONS, RESULTS, seasonFloorOk } from "@/lib/format";
import { seasonHint, type LegDraft } from "@/lib/admin";
import { cn } from "@/lib/utils";

export function F({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{label}</Label>
      {children}
      {hint && <div className="text-[11px] leading-snug text-muted-foreground">{hint}</div>}
    </div>
  );
}

export function Sel({ value, onChange, options, testId }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; testId: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="num h-9" data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function LegFields({
  value,
  onChange,
  idx = 0,
  showResult = true,
  allowParlayType = false,
  priceMode = "manual",
}: {
  value: LegDraft;
  onChange: (d: LegDraft) => void;
  idx?: number;
  showResult?: boolean;
  allowParlayType?: boolean;
  /** hidden: new picks (server looks up). manual: editable manual price. locked: API-managed, read-only. */
  priceMode?: "hidden" | "manual" | "locked";
}) {
  const { data: config } = useGetConfig();
  const { lg, derived } = seasonHint(config, value);
  const set = (k: keyof LegDraft) => (v: string) => {
    const next = { ...value, [k]: v };
    if (k === "league" || k === "commence_time") {
      const h = seasonHint(config, next);
      if (h.derived) next.season = h.derived;
    }
    if (k === "bet_type") next.market_key = MARKET_SUGGESTIONS[v]?.[0] ?? next.market_key;
    onChange(next);
  };
  const floorBad = !!value.season && !seasonFloorOk(lg, value.season);
  const t = `leg-${idx}`;
  const types = BET_TYPES.filter((b) => allowParlayType || b !== "parlay");
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <F label="League">
          <Sel testId={`${t}-league`} value={value.league} onChange={set("league")} options={LEAGUES.map((l) => ({ value: l, label: l }))} />
        </F>
        <F label="Event start (UTC)" className="col-span-2 sm:col-span-2">
          <Input type="datetime-local" className="num h-9" value={value.commence_time} onChange={(e) => set("commence_time")(e.target.value)} data-testid={`${t}-commence`} />
        </F>
        <F label="Phase">
          <Sel testId={`${t}-season-type`} value={value.season_type} onChange={set("season_type")} options={[{ value: "regular", label: "Regular" }, { value: "postseason", label: "Postseason" }]} />
        </F>
      </div>
      <F
        label="Season"
        hint={
          floorBad ? (
            <span className="text-loss">
              {value.league} tracking starts at {lg?.earliest_season}. {value.season} cannot be recorded.
            </span>
          ) : (
            <>
              {derived ? `From the start time this looks like the ${derived} season.` : "Set the start time to derive the season."} Earliest allowed: {lg?.earliest_season ?? "2026"}.
              {value.league === "NFL" && " Jan/Feb playoff games belong to the prior year's season."}
              {(value.league === "NBA" || value.league === "NHL") && " Two-year seasons like 2026-27."}
            </>
          )
        }
      >
        <Input className={cn("num h-9", floorBad && "border-loss")} value={value.season} onChange={(e) => onChange({ ...value, season: e.target.value })} placeholder={lg?.earliest_season} data-testid={`${t}-season`} />
      </F>
      <F label="Event">
        <Input value={value.event_name} onChange={(e) => set("event_name")(e.target.value)} placeholder="Away Team at Home Team" data-testid={`${t}-event`} />
      </F>
      <div className="grid grid-cols-2 gap-3">
        <F label="Bet type">
          <Sel testId={`${t}-bet-type`} value={value.bet_type} onChange={set("bet_type")} options={types.map((b) => ({ value: b, label: BET_TYPE_LABEL[b] }))} />
        </F>
        <F label="Market key">
          <Input className="num h-9" list={`mk-${t}`} value={value.market_key} onChange={(e) => set("market_key")(e.target.value)} data-testid={`${t}-market`} />
          <datalist id={`mk-${t}`}>
            {(MARKET_SUGGESTIONS[value.bet_type] ?? []).map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </F>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <F label="Selection" className="col-span-2">
          <Input value={value.selection} onChange={(e) => set("selection")(e.target.value)} placeholder="Team or Over/Under" data-testid={`${t}-selection`} />
        </F>
        <F label="Line">
          <Input className="num h-9" inputMode="decimal" value={value.line_point} onChange={(e) => set("line_point")(e.target.value)} placeholder="-3.5" data-testid={`${t}-line`} />
        </F>
        <F label="Side">
          <Input value={value.side} onChange={(e) => set("side")(e.target.value)} placeholder="home / over" data-testid={`${t}-side`} />
        </F>
      </div>
      {value.bet_type === "player_prop" && (
        <F label="Player">
          <Input value={value.player_name} onChange={(e) => set("player_name")(e.target.value)} data-testid={`${t}-player`} />
        </F>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {priceMode === "manual" && (
          <F label="Manual price" hint="Unverified · no units">
            <Input className="num h-9 font-bold" inputMode="numeric" value={value.verified_odds} onChange={(e) => set("verified_odds")(e.target.value)} placeholder="optional" data-testid={`${t}-odds`} />
          </F>
        )}
        {priceMode === "locked" && (
          <F label="Price" hint="Managed by lookup">
            <div className="num flex h-9 items-center rounded-md border border-dashed px-3 text-sm text-muted-foreground" data-testid={`${t}-odds-locked`}>{value.verified_odds || "awaiting lookup"}</div>
          </F>
        )}
        {showResult && (
          <F label="Result">
            <Sel testId={`${t}-result`} value={value.result} onChange={set("result")} options={RESULTS.map((r) => ({ value: r, label: r === "pending" ? "Open" : r[0].toUpperCase() + r.slice(1) }))} />
          </F>
        )}
      </div>
    </div>
  );
}
