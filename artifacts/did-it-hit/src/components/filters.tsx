import { X } from "lucide-react";
import { useGetConfig } from "@workspace/dih-api-client-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BET_TYPES, BET_TYPE_LABEL, LEAGUES, seasonOptions } from "@/lib/format";

export type Filters = {
  league: string;
  season: string;
  season_type: string;
  bet_type: string;
  timeframe: string;
};

export const EMPTY_FILTERS: Filters = { league: "all", season: "all", season_type: "all", bet_type: "all", timeframe: "all" };

export function toParams(f: Filters) {
  const out: Record<string, string> = {};
  (Object.keys(f) as (keyof Filters)[]).forEach((k) => {
    if (f[k] && f[k] !== "all") out[k] = f[k];
  });
  return out;
}

function Pick({
  label,
  value,
  onChange,
  options,
  testId,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  testId: string;
}) {
  const active = value !== "all";
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        data-testid={testId}
        className={`num h-8 w-auto min-w-[6.5rem] gap-2 rounded-[4px] text-[11px] font-semibold uppercase tracking-wider ${active ? "border-primary text-primary" : ""}`}
      >
        <span className="text-muted-foreground">{label}</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function FilterBar({ value, onChange }: { value: Filters; onChange: (f: Filters) => void }) {
  const { data: config } = useGetConfig();
  const seasons = seasonOptions(config?.leagues);
  const set = (k: keyof Filters) => (v: string) => onChange({ ...value, [k]: v });
  const dirty = (Object.keys(value) as (keyof Filters)[]).some((k) => value[k] !== "all");
  const leagues = config?.leagues?.length ? config.leagues.map((l) => l.code) : [...LEAGUES];
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="filter-bar">
      <Pick label="Lg" testId="select-league" value={value.league} onChange={set("league")} options={leagues.map((l) => ({ value: l, label: l }))} />
      <Pick label="Szn" testId="select-season" value={value.season} onChange={set("season")} options={seasons.map((s) => ({ value: s, label: s }))} />
      <Pick
        label="Phase"
        testId="select-season-type"
        value={value.season_type}
        onChange={set("season_type")}
        options={[
          { value: "regular", label: "Regular" },
          { value: "postseason", label: "Postseason" },
        ]}
      />
      <Pick label="Type" testId="select-bet-type" value={value.bet_type} onChange={set("bet_type")} options={BET_TYPES.map((t) => ({ value: t, label: BET_TYPE_LABEL[t] }))} />
      <Pick
        label="Span"
        testId="select-timeframe"
        value={value.timeframe}
        onChange={set("timeframe")}
        options={[
          { value: "7d", label: "7 days" },
          { value: "30d", label: "30 days" },
          { value: "90d", label: "90 days" },
        ]}
      />
      {dirty && (
        <button
          onClick={() => onChange(EMPTY_FILTERS)}
          data-testid="button-clear-filters"
          className="inline-flex h-8 items-center gap-1 rounded-[4px] px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
        >
          <X className="h-3 w-3" /> Reset
        </button>
      )}
    </div>
  );
}
