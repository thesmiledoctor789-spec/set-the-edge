import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, Plus, Trash2 } from "lucide-react";
import { League } from "@/lib/league";
import { PlayerSeed, rosterSpotsPerTeam } from "@/lib/draft/models";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

// ── Setup state ────────────────────────────────────────────────────────────────

export interface KeeperRow {
  /** 1-based draft slot of the keeping team. */
  slot: number;
  playerId: string | null;
  round: number;
}

export interface DraftSetup {
  /** Team names in draft order (index 0 = slot 1). */
  teamNames: string[];
  /** 1-based draft slot of the user's team. */
  userSlot: number;
  keepers: KeeperRow[];
}

export function defaultDraftSetup(league: League): DraftSetup {
  return {
    teamNames: Array.from({ length: league.size }, (_, i) =>
      i === 0 ? "Your Team" : `Team ${i + 1}`,
    ),
    userSlot: 1,
    keepers: [],
  };
}

/** Validation errors, empty when the setup is ready to start. */
export function validateDraftSetup(setup: DraftSetup, league: League): string[] {
  const errors: string[] = [];
  const maxRound = rosterSpotsPerTeam(league);
  const seenPlayers = new Set<string>();
  const seenPicks = new Set<string>();
  setup.keepers.forEach((k, i) => {
    if (!k.playerId) {
      errors.push(`Keeper ${i + 1}: select a player.`);
      return;
    }
    if (seenPlayers.has(k.playerId)) {
      errors.push(`Keeper ${i + 1}: that player is already kept.`);
    }
    seenPlayers.add(k.playerId);
    if (!Number.isInteger(k.round) || k.round < 1 || k.round > maxRound) {
      errors.push(
        `Keeper ${i + 1}: round must be a whole number between 1 and ${maxRound}.`,
      );
    }
    const pickKey = `${k.slot}-${k.round}`;
    if (seenPicks.has(pickKey)) {
      errors.push(
        `Keeper ${i + 1}: that team already uses its round ${k.round} pick for a keeper.`,
      );
    }
    seenPicks.add(pickKey);
  });
  return errors;
}

// ── Searchable dropdown ────────────────────────────────────────────────────────

interface SearchOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface SearchableSelectProps {
  options: SearchOption[];
  value: string | null;
  onSelect: (value: string) => void;
  placeholder: string;
  searchPlaceholder: string;
  testId?: string;
}

/**
 * Combobox that always drops DOWN, with a search box and a scrollable list.
 * Options are rendered in the order given (players are pre-sorted by ADP).
 */
function SearchableSelect({
  options,
  value,
  onSelect,
  placeholder,
  searchPlaceholder,
  testId,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const selected = options.find((o) => o.value === value) ?? null;
  const filtered = query.trim()
    ? options.filter((o) =>
        o.label.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : options;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-9 w-full justify-between font-normal"
          data-testid={testId}
        >
          <span className={cn("truncate", !selected && "text-muted-foreground")}>
            {selected ? selected.label : placeholder}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[--radix-popover-trigger-width] min-w-[260px] p-0"
        align="start"
        side="bottom"
        avoidCollisions={false}
      >
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={searchPlaceholder}
            value={query}
            onValueChange={setQuery}
            data-testid={testId ? `${testId}-search` : undefined}
          />
          <CommandList className="max-h-[260px]">
            <CommandEmpty>No matches.</CommandEmpty>
            {filtered.map((option) => (
              <CommandItem
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                onSelect={() => {
                  onSelect(option.value);
                  setOpen(false);
                  setQuery("");
                }}
              >
                <Check
                  className={cn(
                    "h-4 w-4 shrink-0",
                    option.value === value ? "opacity-100" : "opacity-0",
                  )}
                />
                <span className="truncate">{option.label}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ── Component ──────────────────────────────────────────────────────────────────

interface DraftSetupPanelProps {
  league: League;
  players: PlayerSeed[];
  setup: DraftSetup;
  onChange: (setup: DraftSetup) => void;
  /** Manager display names by draft slot (1-based), from a linked/imported
   *  platform league. Restored from a saved snapshot on Open League so the
   *  member mapping survives a reload. */
  managerNames?: (string | null)[];
}

export function DraftSetupPanel({
  league,
  players,
  setup,
  onChange,
  managerNames,
}: DraftSetupPanelProps) {
  const maxRound = rosterSpotsPerTeam(league);
  const errors = validateDraftSetup(setup, league);
  const sortedPlayers = useMemo(
    () => [...players].sort((a, b) => a.adp - b.adp),
    [players],
  );

  const moveTeam = (index: number, delta: -1 | 1) => {
    const j = index + delta;
    if (j < 0 || j >= setup.teamNames.length) return;
    const teamNames = [...setup.teamNames];
    [teamNames[index], teamNames[j]] = [teamNames[j], teamNames[index]];
    // Keepers and the "your team" marker follow their team when it moves.
    const swapSlot = (slot: number) =>
      slot === index + 1 ? j + 1 : slot === j + 1 ? index + 1 : slot;
    onChange({
      teamNames,
      userSlot: swapSlot(setup.userSlot),
      keepers: setup.keepers.map((k) => ({ ...k, slot: swapSlot(k.slot) })),
    });
  };

  const renameTeam = (index: number, name: string) => {
    const teamNames = [...setup.teamNames];
    teamNames[index] = name;
    onChange({ ...setup, teamNames });
  };

  const updateKeeper = (index: number, patch: Partial<KeeperRow>) => {
    const keepers = setup.keepers.map((k, i) =>
      i === index ? { ...k, ...patch } : k,
    );
    onChange({ ...setup, keepers });
  };

  const keptPlayerIds = new Set(
    setup.keepers.map((k) => k.playerId).filter(Boolean) as string[],
  );

  const teamOptions: SearchOption[] = setup.teamNames.map((name, ti) => ({
    value: String(ti + 1),
    label: `${name || `Team ${ti + 1}`} (slot ${ti + 1})`,
  }));

  return (
    <div className="w-full flex flex-col gap-8 rounded-xl border border-border/50 glass-panel p-6">
      {/* Teams & draft order */}
      <section className="space-y-4">
        <div>
          <h3 className="font-display font-bold text-lg">Teams & Draft Order</h3>
          <p className="text-sm text-muted-foreground">
            Rename teams and arrange them in draft order (top picks first).
            Mark which team is yours.
          </p>
        </div>
        <div className="space-y-2">
          {setup.teamNames.map((name, i) => {
            const slot = i + 1;
            const isUser = setup.userSlot === slot;
            return (
              <div
                key={slot}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${
                  isUser ? "border-primary/60 bg-primary/5" : "border-border/50"
                }`}
                data-testid={`team-row-${slot}`}
              >
                <span className="w-8 shrink-0 text-center font-mono text-sm text-muted-foreground">
                  {slot}
                </span>
                <div className="flex flex-1 flex-col gap-0.5">
                  <Input
                    value={name}
                    onChange={(e) => renameTeam(i, e.target.value)}
                    placeholder={`Team ${slot}`}
                    className="h-9"
                    data-testid={`team-name-${slot}`}
                  />
                  {managerNames?.[i] && (
                    <span
                      className="pl-1 text-[11px] text-muted-foreground truncate"
                      data-testid={`manager-name-${slot}`}
                    >
                      Manager: {managerNames[i]}
                    </span>
                  )}
                </div>
                <Button
                  type="button"
                  variant={isUser ? "default" : "outline"}
                  size="sm"
                  className="shrink-0 w-24"
                  onClick={() => onChange({ ...setup, userSlot: slot })}
                  data-testid={`your-team-${slot}`}
                >
                  {isUser ? "Your Team" : "Set as You"}
                </Button>
                <div className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={i === 0}
                    onClick={() => moveTeam(i, -1)}
                    aria-label={`Move ${name || `Team ${slot}`} up`}
                    data-testid={`move-up-${slot}`}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={i === setup.teamNames.length - 1}
                    onClick={() => moveTeam(i, 1)}
                    aria-label={`Move ${name || `Team ${slot}`} down`}
                    data-testid={`move-down-${slot}`}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Keepers */}
      <section className="space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display font-bold text-lg">Keepers</h3>
            <p className="text-sm text-muted-foreground">
              Assign kept players to teams and the round whose pick they use.
              Keepers are applied automatically when the draft reaches that pick.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() =>
              onChange({
                ...setup,
                keepers: [
                  ...setup.keepers,
                  { slot: 1, playerId: null, round: 1 },
                ],
              })
            }
            data-testid="add-keeper"
          >
            <Plus className="h-4 w-4 mr-1" /> Add Keeper
          </Button>
        </div>

        {setup.keepers.length === 0 ? (
          <p className="text-sm text-muted-foreground italic">No keepers.</p>
        ) : (
          <div className="space-y-2">
            {setup.keepers.map((keeper, i) => (
              <div
                key={i}
                className="flex flex-wrap items-end gap-3 rounded-lg border border-border/50 px-3 py-3"
                data-testid={`keeper-row-${i}`}
              >
                <div className="flex flex-col gap-1 min-w-[160px] flex-1">
                  <Label className="text-xs text-muted-foreground">Team</Label>
                  <SearchableSelect
                    options={teamOptions}
                    value={String(keeper.slot)}
                    onSelect={(v) => updateKeeper(i, { slot: Number(v) })}
                    placeholder="Select team…"
                    searchPlaceholder="Search teams…"
                    testId={`keeper-team-${i}`}
                  />
                </div>
                <div className="flex flex-col gap-1 min-w-[220px] flex-[2]">
                  <Label className="text-xs text-muted-foreground">Player</Label>
                  <SearchableSelect
                    options={sortedPlayers.map((p) => ({
                      value: p.playerId,
                      label: `${p.name} · ${p.position} ${p.nflTeam} · ADP ${p.adp.toFixed(1)}`,
                      disabled:
                        keptPlayerIds.has(p.playerId) &&
                        keeper.playerId !== p.playerId,
                    }))}
                    value={keeper.playerId}
                    onSelect={(v) => updateKeeper(i, { playerId: v })}
                    placeholder="Select player…"
                    searchPlaceholder="Search players…"
                    testId={`keeper-player-${i}`}
                  />
                </div>
                <div className="flex flex-col gap-1 w-24">
                  <Label className="text-xs text-muted-foreground">Round</Label>
                  <Input
                    type="number"
                    min={1}
                    max={maxRound}
                    step={1}
                    value={keeper.round}
                    onChange={(e) =>
                      updateKeeper(i, {
                        round: Math.trunc(Number(e.target.value)),
                      })
                    }
                    className="h-9"
                    data-testid={`keeper-round-${i}`}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 text-muted-foreground hover:text-destructive"
                  onClick={() =>
                    onChange({
                      ...setup,
                      keepers: setup.keepers.filter((_, ki) => ki !== i),
                    })
                  }
                  aria-label="Remove keeper"
                  data-testid={`remove-keeper-${i}`}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        )}

        {errors.length > 0 && (
          <ul className="space-y-1 text-sm text-destructive" data-testid="setup-errors">
            {errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
