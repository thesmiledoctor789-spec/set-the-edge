import { useListRankingSets, getListRankingSetsQueryKey } from "@workspace/api-client-react";
import { PremiumBadge, useEntitlements } from "@workspace/access";
import { PillSelect } from "@/components/league/LeagueUi";

/** "" grades by market values; a ranking set id grades by the user's own rankings. */
export function ValuesSource({ value, onChange }: { value: string; onChange: (rankingSetId: string) => void }) {
  const { isPremium } = useEntitlements();
  const { data } = useListRankingSets({ query: { queryKey: getListRankingSetsQueryKey(), staleTime: 60_000, enabled: isPremium } });
  const sets = data?.sets ?? [];
  const mine = value !== "";
  const pick = (useMine: boolean) => onChange(useMine ? sets[0]?.id ?? "" : "");
  const tab = (active: boolean) => `h-8 rounded-full px-3.5 text-sm font-medium transition-colors ${active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="values-source">
      <div className="inline-flex items-center rounded-full border border-border bg-card p-0.5" role="group" aria-label="Grade trades by">
        <button type="button" className={tab(!mine)} aria-pressed={!mine} onClick={() => pick(false)}>Market</button>
        {isPremium ? (
          <button type="button" className={`${tab(mine)} disabled:opacity-50`} aria-pressed={mine} disabled={!sets.length} title={sets.length ? undefined : "Create a ranking set in Rankings first"}
            onClick={() => pick(true)}>My rankings</button>
        ) : (
          <a href="/pricing" className={`${tab(false)} inline-flex items-center gap-1.5`} data-testid="values-source-locked">My rankings <PremiumBadge /></a>
        )}
      </div>
      {mine && sets.length > 1 && (
        <PillSelect label="Ranking set" value={value} onChange={onChange} testId="values-source-set">
          {sets.map((set) => <option key={set.id} value={set.id}>{set.name}</option>)}
        </PillSelect>
      )}
    </div>
  );
}
