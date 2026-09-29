import React from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@clerk/react";
import { getListLeaguesQueryKey, useListLeagues } from "@workspace/api-client-react";
import { Loader2 } from "lucide-react";
import { userQueryKey } from "@/lib/query-keys";

interface LeagueSelectorProps {
  value?: string;
  onValueChange?: (value: string) => void;
  className?: string;
}

export function LeagueSelector({ value, onValueChange, className }: LeagueSelectorProps) {
  const { userId, isLoaded } = useAuth();
  const { data, isLoading, error, refetch, isFetching } = useListLeagues({
    query: {
      enabled: isLoaded && !!userId,
      queryKey: userQueryKey(userId, getListLeaguesQueryKey()),
    },
  });
  const leagues = data?.leagues;

  if (error) {
    return (
      <div role="alert" className={`flex items-center gap-2 rounded-md border border-destructive/40 px-3 py-2 text-sm ${className ?? ""}`}>
        Could not load leagues.
        <button type="button" className="underline" disabled={isFetching} onClick={() => void refetch()}>
          {isFetching ? "Retrying…" : "Try again"}
        </button>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className={`flex items-center gap-2 px-3 py-2 border rounded-md bg-muted/50 ${className}`}>
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">Loading leagues...</span>
      </div>
    );
  }

  if (!leagues || leagues.length === 0) {
    return (
      <Select disabled>
        <SelectTrigger aria-label="League" className={className}>
          <SelectValue placeholder="No leagues available" />
        </SelectTrigger>
      </Select>
    );
  }

  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger aria-label="League" className={className}>
        <SelectValue placeholder="Select a league" />
      </SelectTrigger>
      <SelectContent>
        {leagues.map((league) => (
          <SelectItem key={league.id} value={league.id}>
            {league.name} ({league.season} · {league.provider})
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
