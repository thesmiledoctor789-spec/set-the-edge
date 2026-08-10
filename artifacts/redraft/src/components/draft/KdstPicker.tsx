// Compact K / D-ST picker for the draft room.
//
// The recommendation/forecast engines stay QB/RB/WR/TE-only, so kickers and
// defenses aren't in the player pool. When the league configures K/DST slots
// this unobtrusive control lets the user draft a named K/DST via the Draft
// Engine's placeholder mechanism (the same path live-sync uses). Only shown
// when it's the user's turn, the league has K/DST slots, and options remain.
import { useMemo, useState } from "react";
import type { Draft } from "@/lib/draft/models";
import {
  availableKdst,
  DST_POSITION,
  isKdstPosition,
  KICKER_POSITION,
} from "@/lib/draft/kdstSeed";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";

interface KdstPickerProps {
  draft: Draft;
  isUserTurn: boolean;
  onDraftPlaceholder: (info: { name: string; position: string }) => void;
}

export function KdstPicker({
  draft,
  isUserTurn,
  onDraftPlaceholder,
}: KdstPickerProps) {
  const { kSlots, defSlots } = draft.leagueSettings;
  const hasK = kSlots > 0;
  const hasDst = defSlots > 0;

  // Names already taken across the whole draft (placeholder picks only).
  const takenNames = useMemo(() => {
    const set = new Set<string>();
    for (const pick of draft.draftHistory) {
      if (isKdstPosition(pick.player.position)) set.add(pick.player.name);
    }
    return set;
  }, [draft.draftHistory]);

  const kickers = useMemo(
    () => availableKdst(KICKER_POSITION, takenNames),
    [takenNames],
  );
  const defenses = useMemo(
    () => availableKdst(DST_POSITION, takenNames),
    [takenNames],
  );

  const [kName, setKName] = useState<string>("");
  const [dstName, setDstName] = useState<string>("");

  if (!hasK && !hasDst) return null;

  const disabled = !isUserTurn || draft.draftComplete;

  const draftK = () => {
    if (!kName) return;
    onDraftPlaceholder({ name: kName, position: KICKER_POSITION });
    setKName("");
  };
  const draftDst = () => {
    if (!dstName) return;
    onDraftPlaceholder({ name: dstName, position: DST_POSITION });
    setDstName("");
  };

  return (
    <div
      className="rounded-lg border border-border/50 bg-background/50 p-3 space-y-2"
      data-testid="kdst-picker"
    >
      <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        Draft K / D-ST
      </div>
      {hasK && (
        <div className="flex items-center gap-2">
          <Select value={kName} onValueChange={setKName} disabled={disabled}>
            <SelectTrigger className="h-8 text-xs" data-testid="kdst-k-select">
              <SelectValue placeholder="Select kicker" />
            </SelectTrigger>
            <SelectContent>
              {kickers.map((k) => (
                <SelectItem key={k.name} value={k.name}>
                  {k.name} · {k.nflTeam}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="secondary"
            className="h-8 shrink-0 text-xs font-bold"
            disabled={disabled || !kName}
            onClick={draftK}
            data-testid="kdst-k-draft"
          >
            Draft K
          </Button>
        </div>
      )}
      {hasDst && (
        <div className="flex items-center gap-2">
          <Select value={dstName} onValueChange={setDstName} disabled={disabled}>
            <SelectTrigger className="h-8 text-xs" data-testid="kdst-dst-select">
              <SelectValue placeholder="Select defense" />
            </SelectTrigger>
            <SelectContent>
              {defenses.map((d) => (
                <SelectItem key={d.name} value={d.name}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="secondary"
            className="h-8 shrink-0 text-xs font-bold"
            disabled={disabled || !dstName}
            onClick={draftDst}
            data-testid="kdst-dst-draft"
          >
            Draft D/ST
          </Button>
        </div>
      )}
      {!isUserTurn && !draft.draftComplete && (
        <p className="text-[10px] text-muted-foreground/70">
          Available on your pick.
        </p>
      )}
    </div>
  );
}
