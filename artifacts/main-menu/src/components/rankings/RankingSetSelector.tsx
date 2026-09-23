import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { RankingSetMetadata } from "@workspace/api-client-react";

interface RankingSetSelectorProps {
  sets: RankingSetMetadata[];
  activeSetId: string | null;
  onChange: (id: string) => void;
}

export function RankingSetSelector({ sets, activeSetId, onChange }: RankingSetSelectorProps) {
  if (!activeSetId) return null;

  return (
    <Select value={activeSetId} onValueChange={onChange}>
      <SelectTrigger className="w-full sm:w-[240px]">
        <SelectValue placeholder="Select a ranking set" />
      </SelectTrigger>
      <SelectContent>
        {sets.map((set) => (
          <SelectItem key={set.id} value={set.id}>
            {set.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
