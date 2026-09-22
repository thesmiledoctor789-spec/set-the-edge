import type { getLeagueOverview } from "./leagueOverview";
import { isMarketValueExcludedPosition } from "./marketValuePositions";
import {
  exactDecimalCosts,
  OptimizerFlowError,
  reconstructAugmentingPath,
  type FlowEdge,
} from "./optimizerFlow";

/**
 * The optimizer deliberately derives its public input types from the
 * authenticated overview projection.  The type-only import is important:
 * calculating a lineup must not pull in the database read layer at runtime.
 */
type LeagueOverview = Awaited<ReturnType<typeof getLeagueOverview>>;
export type PowerRankingsSettings = LeagueOverview["league"]["settings"];
export type PowerRankingsRoster = LeagueOverview["rosters"][number];

export type LineupOptimizationStatus = "READY" | "PARTIAL" | "NOT_READY";

export interface LineupOptimizationResult {
  status: LineupOptimizationStatus;
  startingValue: number | null;
  benchValue: number | null;
  starters: Array<{
    slotIndex: number;
    slotName: string;
    canonicalPlayerId: string;
    marketValue: number | null;
  }>;
  benchPlayerIds: string[];
  excludedPlayerIds: string[];
  missingPlayerIds: string[];
  reasons: string[];
}

type UnknownRecord = Record<string, unknown>;

interface OptimizerSlot {
  slotIndex: number;
  slotName: string;
  eligiblePositions: ReadonlySet<string>;
}

interface OptimizerPlayer {
  canonicalPlayerId: string;
  marketValue: number | null;
  marketValueExcluded: boolean;
  eligiblePositions: ReadonlySet<string>;
  status: "STARTER" | "BENCH" | "IR" | "TAXI";
}

interface ParsedSettings {
  slots: OptimizerSlot[];
}

interface Assignment {
  value: number;
  playerBySlot: Map<number, OptimizerPlayer>;
}

const ACTIVE_STATUSES = new Set(["STARTER", "BENCH"]);
const INACTIVE_STATUSES = new Set(["IR", "TAXI"]);

/*
 * Keep position names canonical internally.  This covers the position names
 * emitted by Sleeper and the common equivalents used by imported leagues,
 * while still rejecting an unknown slot rather than treating it as FLEX.
 */
const POSITION_ALIASES: Readonly<Record<string, string>> = {
  QB: "QB",
  RB: "RB",
  WR: "WR",
  TE: "TE",
  K: "K",
  PK: "K",
  DEF: "DEF",
  DST: "DEF",
  "D/ST": "DEF",
  IDP: "IDP",
  DL: "DL",
  DE: "DE",
  DT: "DT",
  LB: "LB",
  ILB: "LB",
  OLB: "LB",
  DB: "DB",
  CB: "CB",
  S: "S",
  SAF: "S",
  EDGE: "EDGE",
};

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function valueAt(record: UnknownRecord, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortedIds(ids: Iterable<string>): string[] {
  return [...new Set(ids)].sort(compareIds);
}

function normalizedName(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, "_");
}

function canonicalPosition(value: string): string | null {
  const normalized = normalizedName(value).replace(/-/g, "_");
  return POSITION_ALIASES[normalized.replace(/_+/g, "_")] ?? null;
}

function parsePositionString(value: string): {
  positions: Set<string>;
  unknown: string[];
} {
  const raw = value.trim();
  if (raw.length === 0) return { positions: new Set(), unknown: ["empty position"] };

  const direct = canonicalPosition(raw);
  if (direct !== null) return { positions: new Set([direct]), unknown: [] };

  const pieces = raw
    .toUpperCase()
    .split(/[\/,|;+&\s]+/)
    .map((piece) => piece.trim())
    .filter(Boolean);
  const positions = new Set<string>();
  const unknown: string[] = [];
  for (const piece of pieces) {
    const parsed = canonicalPosition(piece);
    if (parsed === null) unknown.push(piece);
    else positions.add(parsed);
  }
  return { positions, unknown };
}

function parsePositionValue(value: unknown): {
  positions: Set<string>;
  unknown: string[];
  present: boolean;
} {
  if (Array.isArray(value)) {
    const positions = new Set<string>();
    const unknown: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") {
        unknown.push(String(item));
        continue;
      }
      const parsed = parsePositionString(item);
      for (const position of parsed.positions) positions.add(position);
      unknown.push(...parsed.unknown);
    }
    return { positions, unknown, present: true };
  }
  if (typeof value === "string") {
    const parsed = parsePositionString(value);
    return { ...parsed, present: true };
  }
  return {
    positions: new Set(),
    unknown: [String(value)],
    present: true,
  };
}

function playerPositionData(player: UnknownRecord): {
  positions: Set<string>;
  unknown: string[];
} {
  /*
   * eligiblePositions is an explicit provider/read-model fact.  If it is
   * present, it wins over the primary position: fantasy providers can retain
   * RB/WR (and similar) eligibility that a singular position would lose.
   */
  const explicit = valueAt(player, "eligiblePositions");
  if (explicit !== undefined) {
    const parsed = parsePositionValue(explicit);
    return { positions: parsed.positions, unknown: parsed.unknown };
  }

  const candidates: unknown[] = [];
  const position = valueAt(player, "position");
  if (position !== undefined && position !== null) candidates.push(position);

  for (const metadataKey of ["rawMetadata", "metadata"]) {
    const metadata = valueAt(player, metadataKey);
    if (!isRecord(metadata)) continue;
    const providerPlayer = valueAt(metadata, "providerPlayer");
    if (isRecord(providerPlayer)) {
      const providerEligible = valueAt(providerPlayer, "eligiblePositions");
      if (providerEligible !== undefined) {
        const parsed = parsePositionValue(providerEligible);
        return { positions: parsed.positions, unknown: parsed.unknown };
      }
      const providerPosition = valueAt(providerPlayer, "position");
      if (providerPosition !== undefined && providerPosition !== null) {
        candidates.push(providerPosition);
      }
    }
  }

  const positions = new Set<string>();
  const unknown: string[] = [];
  for (const candidate of candidates) {
    const parsed = parsePositionValue(candidate);
    for (const item of parsed.positions) positions.add(item);
    unknown.push(...parsed.unknown);
  }
  return { positions, unknown };
}

function slotEligibility(rawSlotName: string): ReadonlySet<string> | null {
  const name = normalizedName(rawSlotName);
  switch (name) {
    case "QB":
    case "RB":
    case "WR":
    case "TE":
    case "K":
    case "PK":
    case "DEF":
    case "DST":
    case "D/ST":
    case "IDP":
    case "DL":
    case "DE":
    case "DT":
    case "LB":
    case "DB":
    case "CB":
    case "S":
    case "SAF":
    case "EDGE":
      return new Set([POSITION_ALIASES[name] ?? name]);
    case "FLEX":
    case "W/R/T":
    case "W_R_T":
      return new Set(["RB", "WR", "TE"]);
    case "WRRB_FLEX":
    case "WRRB":
      return new Set(["RB", "WR"]);
    case "REC_FLEX":
    case "REC":
      return new Set(["WR", "TE"]);
    case "SUPER_FLEX":
    case "SUPERFLEX":
    case "Q/R/W/T":
    case "Q_R_W_T":
    case "OP":
      return new Set(["QB", "RB", "WR", "TE"]);
    default:
      return null;
  }
}

function isNonStartingSlot(rawSlotName: string): boolean {
  return new Set([
    "BN",
    "BENCH",
    "IR",
    "TAXI",
    "RESERVE",
  ]).has(normalizedName(rawSlotName));
}

function settingsValues(settings: UnknownRecord): UnknownRecord {
  const values = valueAt(settings, "values");
  return isRecord(values) ? values : {};
}

function rawRosterPositions(settings: UnknownRecord): {
  present: boolean;
  value: unknown;
} {
  const values = settingsValues(settings);
  for (const source of [settings, values]) {
    for (const key of [
      "rawRosterPositions",
      "raw_roster_positions",
      "rosterPositions",
      "roster_positions",
    ]) {
      if (Object.prototype.hasOwnProperty.call(source, key)) {
        if (source[key] !== null && source[key] !== undefined) {
          return { present: true, value: source[key] };
        }
      }
    }
  }
  return { present: false, value: undefined };
}

function persistedSetting(
  settings: UnknownRecord,
  keys: readonly string[],
): { present: boolean; value: unknown } {
  const values = settingsValues(settings);
  const nestedValues = [
    valueAt(values, "settings"),
    valueAt(values, "providerSettings"),
  ].filter(isRecord);
  const sources = [settings, values, ...nestedValues];
  for (const source of sources) {
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(source, key)) {
        const value = source[key];
        if (value !== null && value !== undefined) {
          return { present: true, value };
        }
      }
    }
  }
  return { present: false, value: undefined };
}

function noStartingConfiguration(settings: UnknownRecord): {
  valid: boolean;
  enabled: boolean;
} {
  const field = persistedSetting(settings, [
    "noStartingLineup",
    "noStartingRoster",
    "noStart",
    "no_starting_lineup",
    "no_starting_roster",
  ]);
  if (!field.present) return { valid: true, enabled: false };
  return {
    valid: typeof field.value === "boolean",
    enabled: field.value === true,
  };
}

function nonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isReadonlyMarketValueMap(value: unknown): value is ReadonlyMap<string, number> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { has?: unknown }).has === "function" &&
    typeof (value as { get?: unknown }).get === "function"
  );
}

function inactiveExclusionIdentifier(player: UnknownRecord): string | null {
  const providerPlayerId = valueAt(player, "providerPlayerId");
  if (typeof providerPlayerId !== "string") return null;
  const trimmed = providerPlayerId.trim();
  if (trimmed.length === 0 || trimmed === "0") return null;
  // Keep a provider-scoped fallback visibly distinct from a canonical ID.
  // Provider projections that already carry a namespace retain it verbatim.
  return /^[A-Za-z][A-Za-z0-9_-]*:/.test(trimmed)
    ? trimmed
    : `provider:${trimmed}`;
}

function buildSettings(settings: PowerRankingsSettings): {
  parsed: ParsedSettings | null;
  reasons: string[];
} {
  const source = settings as unknown as UnknownRecord;
  const raw = rawRosterPositions(source);
  const reasons: string[] = [];

  if (raw.present) {
    if (!Array.isArray(raw.value) || !raw.value.every((item) => typeof item === "string")) {
      return {
        parsed: null,
        reasons: ["The league raw roster positions are not a string array."],
      };
    }

    const slots: OptimizerSlot[] = [];
    for (const [slotIndex, rawName] of raw.value.entries()) {
      const slotName = rawName.trim();
      if (slotName.length === 0) {
        reasons.push(`Unknown roster slot at index ${slotIndex}.`);
        continue;
      }
      if (isNonStartingSlot(slotName)) continue;
      const eligiblePositions = slotEligibility(slotName);
      if (eligiblePositions === null) {
        reasons.push(`Unknown roster slot "${slotName}" at index ${slotIndex}.`);
        continue;
      }
      slots.push({ slotIndex, slotName, eligiblePositions });
    }
    const noStarting = noStartingConfiguration(source);
    if (!noStarting.valid) {
      reasons.push("The no-starting-lineup setting is invalid.");
    } else if (slots.length === 0 && !noStarting.enabled) {
      reasons.push(
        "No starting roster positions were configured; an explicit no-starting-lineup setting is required.",
      );
    }
    return {
      parsed: reasons.length === 0 ? { slots } : null,
      reasons,
    };
  }

  const counts = [
    ["QB", valueAt(source, "qbSlots")],
    ["RB", valueAt(source, "rbSlots")],
    ["WR", valueAt(source, "wrSlots")],
    ["TE", valueAt(source, "teSlots")],
    ["FLEX", valueAt(source, "flexSlots")],
    ["K", valueAt(source, "kSlots")],
    ["DEF", valueAt(source, "defSlots")],
  ] as const;
  if (counts.some(([, value]) => !nonNegativeInteger(value))) {
    return {
      parsed: null,
      reasons: [
        "Normalized roster counts are incomplete or invalid; an exact lineup cannot be inferred.",
      ],
    };
  }
  const superflex = valueAt(source, "superflex");
  if (typeof superflex !== "boolean") {
    return {
      parsed: null,
      reasons: ["Normalized superflex setting is missing or invalid."],
    };
  }
  const persistedSuperflexCount = persistedSetting(source, [
    "superflexSlots",
    "superFlexSlots",
    "super_flex_slots",
    "superflexCount",
    "superFlexCount",
    "super_flex_count",
    "sfSlots",
    "sf_slots",
    // Some provider settings retain this count under the provider's
    // lower-case key while the normalized setting remains boolean.
    "super_flex",
  ]);
  if (
    persistedSuperflexCount.present &&
    !nonNegativeInteger(persistedSuperflexCount.value)
  ) {
    return {
      parsed: null,
      reasons: ["Persisted superflex slot count is invalid."],
    };
  }
  if (superflex && !persistedSuperflexCount.present) {
    return {
      parsed: null,
      reasons: [
        "Superflex is enabled but its persisted slot count is unavailable; normalized settings are ambiguous.",
      ],
    };
  }
  const superflexSlots = persistedSuperflexCount.present
    ? (persistedSuperflexCount.value as number)
    : 0;
  if ((superflex && superflexSlots === 0) || (!superflex && superflexSlots > 0)) {
    return {
      parsed: null,
      reasons: ["Normalized superflex flag conflicts with its persisted slot count."],
    };
  }

  const slots: OptimizerSlot[] = [];
  const append = (slotName: string, count: number) => {
    const eligiblePositions = slotEligibility(slotName);
    if (!eligiblePositions) {
      reasons.push(`Unknown normalized roster slot "${slotName}".`);
      return;
    }
    for (let index = 0; index < count; index += 1) {
      slots.push({
        slotIndex: slots.length,
        slotName,
        eligiblePositions,
      });
    }
  };
  append("QB", valueAt(source, "qbSlots") as number);
  append("SUPER_FLEX", superflexSlots);
  append("RB", valueAt(source, "rbSlots") as number);
  append("WR", valueAt(source, "wrSlots") as number);
  append("TE", valueAt(source, "teSlots") as number);
  append("FLEX", valueAt(source, "flexSlots") as number);
  append("K", valueAt(source, "kSlots") as number);
  append("DEF", valueAt(source, "defSlots") as number);

  const noStarting = noStartingConfiguration(source);
  if (!noStarting.valid) {
    reasons.push("The no-starting-lineup setting is invalid.");
  } else if (slots.length === 0 && !noStarting.enabled) {
    reasons.push(
      "No starting roster positions were configured; an explicit no-starting-lineup setting is required.",
    );
  }
  return {
    parsed: reasons.length === 0 ? { slots } : null,
    reasons,
  };
}

function addFlowEdge(
  graph: FlowEdge[][],
  from: number,
  to: number,
  capacity: number,
  cost: bigint,
): number {
  const forwardIndex = graph[from].length;
  const reverseIndex = graph[to].length;
  graph[from].push({ to, reverse: reverseIndex, capacity, cost });
  graph[to].push({ to: from, reverse: forwardIndex, capacity: 0, cost: -cost });
  return forwardIndex;
}

/**
 * Successive shortest augmenting paths solve the maximum-weight bipartite
 * assignment.  Costs are the negative externally supplied market values, so
 * every required slot is optimized together rather than in position order.
 */
function maximumAssignment(
  slots: readonly OptimizerSlot[],
  players: readonly OptimizerPlayer[],
): Assignment | null {
  if (slots.length === 0) {
    return { value: 0, playerBySlot: new Map() };
  }
  if (players.length < slots.length) return null;

  const source = 0;
  const firstPlayer = 1;
  const firstSlot = firstPlayer + players.length;
  const sink = firstSlot + slots.length;
  const nodeCount = sink + 1;
  const graph: FlowEdge[][] = Array.from({ length: nodeCount }, () => []);
  const playerEdges: Array<{ playerIndex: number; slotIndex: number; from: number; edgeIndex: number }> = [];
  const costs = exactDecimalCosts(players.map((player) => player.marketValue ?? 0));

  players.forEach((player, playerIndex) => {
    addFlowEdge(graph, source, firstPlayer + playerIndex, 1, 0n);
  });
  slots.forEach((_slot, slotIndex) => {
    addFlowEdge(graph, firstSlot + slotIndex, sink, 1, 0n);
  });
  players.forEach((player, playerIndex) => {
    for (const [slotIndex, slot] of slots.entries()) {
      const canFill = [...slot.eligiblePositions].some((position) =>
        player.eligiblePositions.has(position),
      );
      if (!canFill || player.marketValue === null) continue;
      const from = firstPlayer + playerIndex;
      const edgeIndex = addFlowEdge(
        graph,
        from,
        firstSlot + slotIndex,
        1,
        -costs[playerIndex],
      );
      playerEdges.push({ playerIndex, slotIndex, from, edgeIndex });
    }
  });

  let flow = 0;
  while (flow < slots.length) {
    const distances = Array<bigint | null>(nodeCount).fill(null);
    const previousNode = Array<number>(nodeCount).fill(-1);
    const previousEdge = Array<number>(nodeCount).fill(-1);
    distances[source] = 0n;

    // Bellman-Ford is small and straightforward here, and correctly handles
    // the negative value edges and their residual reverse edges.
    for (let iteration = 0; iteration < nodeCount - 1; iteration += 1) {
      let changed = false;
      for (let from = 0; from < nodeCount; from += 1) {
        const distance = distances[from];
        if (distance === null) continue;
        for (let edgeIndex = 0; edgeIndex < graph[from].length; edgeIndex += 1) {
          const edge = graph[from][edgeIndex];
          if (edge.capacity <= 0) continue;
          const candidate = distance + edge.cost;
          const priorDistance = distances[edge.to];
          if (priorDistance === null || candidate < priorDistance) {
            distances[edge.to] = candidate;
            previousNode[edge.to] = from;
            previousEdge[edge.to] = edgeIndex;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    if (distances[sink] === null) break;

    const path = reconstructAugmentingPath(graph, previousNode, previousEdge, source, sink);
    for (const { from, edgeIndex } of path) {
      const edge = graph[from][edgeIndex];
      edge.capacity -= 1;
      graph[edge.to][edge.reverse].capacity += 1;
    }
    flow += 1;
  }

  if (flow !== slots.length) return null;

  const playerBySlot = new Map<number, OptimizerPlayer>();
  for (const reference of playerEdges) {
    const edge = graph[reference.from][reference.edgeIndex];
    if (edge.capacity === 0) {
      playerBySlot.set(reference.slotIndex, players[reference.playerIndex]);
    }
  }
  if (playerBySlot.size !== slots.length) {
    throw new OptimizerFlowError("incomplete assignment");
  }

  let value = 0;
  for (const player of playerBySlot.values()) {
    if (player.marketValue === null) throw new OptimizerFlowError("missing assigned value");
    value += player.marketValue;
  }
  return { value, playerBySlot };
}

function emptyResult(
  status: LineupOptimizationStatus,
  reasons: readonly string[],
  options?: {
    starters?: LineupOptimizationResult["starters"];
    benchPlayerIds?: string[];
    excludedPlayerIds?: string[];
    missingPlayerIds?: string[];
  },
): LineupOptimizationResult {
  return {
    status,
    startingValue: null,
    benchValue: null,
    starters: options?.starters ?? [],
    benchPlayerIds: sortedIds(options?.benchPlayerIds ?? []),
    excludedPlayerIds: sortedIds(options?.excludedPlayerIds ?? []),
    missingPlayerIds: sortedIds(options?.missingPlayerIds ?? []),
    reasons: [...reasons],
  };
}

function rosterSlotReasons(
  roster: PowerRankingsRoster,
  configuredSlots: readonly OptimizerSlot[],
  players: readonly OptimizerPlayer[],
): string[] {
  const source = roster as unknown as UnknownRecord;
  const rawSlots = valueAt(source, "slots");
  if (rawSlots === undefined) return [];
  if (!Array.isArray(rawSlots)) return ["Roster slots are not a valid array."];

  const playersByProviderId = new Map<string, OptimizerPlayer>();
  const playersByRowId = new Map<string, OptimizerPlayer>();
  const playerRows = valueAt(source, "players");
  if (Array.isArray(playerRows)) {
    for (const row of playerRows) {
      if (!isRecord(row)) continue;
      const canonicalId = valueAt(row, "canonicalPlayerId");
      if (typeof canonicalId !== "string") continue;
      const player = players.find((item) => item.canonicalPlayerId === canonicalId);
      if (!player) continue;
      const providerId = valueAt(row, "providerPlayerId");
      if (typeof providerId === "string" && providerId.length > 0) {
        playersByProviderId.set(providerId, player);
      }
      const rowId = valueAt(row, "id");
      if (typeof rowId === "string" && rowId.length > 0) playersByRowId.set(rowId, player);
    }
  }

  const reasons: string[] = [];
  const occupied = new Map<string, number>();
  for (const slot of rawSlots) {
    if (!isRecord(slot)) {
      reasons.push("Roster contains an invalid slot record.");
      continue;
    }
    const slotIndex = valueAt(slot, "slotIndex");
    if (!Number.isInteger(slotIndex) || (slotIndex as number) < 0) {
      reasons.push("Roster contains a slot with an invalid index.");
      continue;
    }
    const slotName = valueAt(slot, "slotName");
    if (typeof slotName === "string" && slotName.trim().length > 0) {
      const actualEligibility = slotEligibility(slotName);
      if (!actualEligibility && !isNonStartingSlot(slotName)) {
        reasons.push(`Unknown roster slot "${slotName}".`);
      }
      const configured = configuredSlots.find((item) => item.slotIndex === slotIndex);
      if (
        actualEligibility &&
        configured &&
        [...actualEligibility].sort().join(",") !==
          [...configured.eligiblePositions].sort().join(",")
      ) {
        reasons.push(
          `Roster slot "${slotName}" conflicts with configured slot index ${slotIndex}.`,
        );
      }
    }
    const slotStatus = valueAt(slot, "slotStatus");
    if (
      slotStatus !== undefined &&
      slotStatus !== null &&
      (typeof slotStatus !== "string" ||
        !new Set(["STARTER", "EMPTY"]).has(normalizedName(slotStatus)))
    ) {
      reasons.push(`Unknown roster slot status "${String(slotStatus)}".`);
    }

    const providerPlayerId = valueAt(slot, "providerPlayerId");
    const playerId = valueAt(slot, "playerId");
    const player =
      (typeof providerPlayerId === "string" && playersByProviderId.get(providerPlayerId)) ||
      (typeof playerId === "string" && playersByRowId.get(playerId));
    if (player) {
      const priorIndex = occupied.get(player.canonicalPlayerId);
      if (priorIndex !== undefined && priorIndex !== slotIndex) {
        reasons.push(
          `Canonical player "${player.canonicalPlayerId}" is assigned to multiple roster slots.`,
        );
      }
      occupied.set(player.canonicalPlayerId, slotIndex as number);
    }
  }
  return reasons;
}

export function optimizeStartingLineup(
  settings: PowerRankingsSettings,
  roster: PowerRankingsRoster,
  marketValues?: ReadonlyMap<string, number>,
): LineupOptimizationResult {
  try {
    return optimizeStartingLineupInternal(settings, roster, marketValues);
  } catch (error) {
    if (!(error instanceof OptimizerFlowError)) throw error;
    return emptyResult("NOT_READY", [error.message]);
  }
}

function optimizeStartingLineupInternal(
  settings: PowerRankingsSettings,
  roster: PowerRankingsRoster,
  marketValues?: ReadonlyMap<string, number>,
): LineupOptimizationResult {
  const settingsResult = buildSettings(settings);
  if (!settingsResult.parsed) {
    return emptyResult("NOT_READY", settingsResult.reasons);
  }
  const parsedSettings = settingsResult.parsed;
  const source = roster as unknown as UnknownRecord;
  const rawPlayers = valueAt(source, "players");
  if (!Array.isArray(rawPlayers)) {
    return emptyResult("NOT_READY", ["Roster players are not a valid array."]);
  }
  if (marketValues !== undefined && !isReadonlyMarketValueMap(marketValues)) {
    return emptyResult("NOT_READY", ["Market values must be supplied as a ReadonlyMap."]);
  }

  const reasons: string[] = [];
  const playerByCanonicalId = new Map<string, OptimizerPlayer>();
  const excludedIds: string[] = [];
  const activePlayers: OptimizerPlayer[] = [];

  for (const rawPlayer of rawPlayers) {
    if (!isRecord(rawPlayer)) {
      reasons.push("Roster contains an invalid player record.");
      continue;
    }
    const statusValue = valueAt(rawPlayer, "rosterStatus");
    const status = typeof statusValue === "string" ? normalizedName(statusValue) : null;
    if (!status || (!ACTIVE_STATUSES.has(status) && !INACTIVE_STATUSES.has(status))) {
      const rawId = valueAt(rawPlayer, "canonicalPlayerId");
      const label =
        typeof rawId === "string" && rawId.trim().length > 0
          ? ` canonical player "${rawId.trim()}"`
          : " roster row";
      reasons.push(`Unknown roster status for${label}.`);
      continue;
    }
    const canonicalPlayerId = valueAt(rawPlayer, "canonicalPlayerId");
    if (typeof canonicalPlayerId !== "string" || canonicalPlayerId.trim().length === 0) {
      if (INACTIVE_STATUSES.has(status)) {
        const fallbackId = inactiveExclusionIdentifier(rawPlayer);
        if (fallbackId !== null) excludedIds.push(fallbackId);
        continue;
      }
      reasons.push("Roster contains an active player without a canonical player ID.");
      continue;
    }
    const id = canonicalPlayerId.trim();
    const positionData =
      status === "IR" || status === "TAXI"
        ? { positions: new Set<string>(), unknown: [] }
        : playerPositionData(rawPlayer);
    if (
      (status === "STARTER" || status === "BENCH") &&
      (positionData.unknown.length > 0 || positionData.positions.size === 0)
    ) {
      reasons.push(
        `Unknown eligible position for canonical player "${id}"${
          positionData.unknown.length > 0
            ? ` (${positionData.unknown.join(", ")})`
            : ""
        }.`,
      );
      continue;
    }
    /*
     * Use the parsed eligibility union for valuation exclusion only.  This
     * keeps lineup matching based on the same canonical positions as before,
     * while keeping aliases such as PK/DST equivalent to K/DEF. A mixed
     * eligibility union remains valued conservatively.
     */
    const rawPosition = valueAt(rawPlayer, "position");
    const marketValueExcluded =
      status === "STARTER" || status === "BENCH"
        ? isMarketValueExcludedPosition({
            position: typeof rawPosition === "string" ? rawPosition : null,
            eligiblePositions: [...positionData.positions],
          })
        : false;

    const candidate: OptimizerPlayer = {
      canonicalPlayerId: id,
      marketValue: null,
      marketValueExcluded,
      eligiblePositions: positionData.positions,
      status: status as OptimizerPlayer["status"],
    };
    const previous = playerByCanonicalId.get(id);
    if (previous) {
      const samePositions =
        [...previous.eligiblePositions].sort().join(",") ===
        [...candidate.eligiblePositions].sort().join(",");
      if (previous.status !== candidate.status || !samePositions) {
        reasons.push(`Conflicting duplicate canonical player "${id}".`);
      }
      continue;
    }
    playerByCanonicalId.set(id, candidate);
    if (status === "IR" || status === "TAXI") excludedIds.push(id);
    else {
      activePlayers.push(candidate);
      if (marketValueExcluded) excludedIds.push(id);
    }
  }

  reasons.push(...rosterSlotReasons(roster, parsedSettings.slots, [
    ...playerByCanonicalId.values(),
  ]));
  if (reasons.length > 0) {
    return emptyResult("NOT_READY", sortedReasons(reasons), {
      excludedPlayerIds: excludedIds,
    });
  }

  const missingIds: string[] = [];
  const invalidIds: string[] = [];
  for (const player of activePlayers) {
    if (player.marketValueExcluded) {
      /*
       * K/DEF are legal lineup players but outside the valuation component.
       * Zero is an internal optimization contribution only; the API emits
       * null for selected excluded starters.
       */
      player.marketValue = 0;
      continue;
    }
    /*
     * A supplied market-value map is a selected-format calculation snapshot.
     * A player omitted from that snapshot (or represented by an explicit null)
     * is intentionally a non-factor, not an incomplete input.  Keep the
     * undefined-map distinction: that means no compatible provider snapshot
     * exists at all and must remain NOT_READY.
     */
    if (marketValues === undefined) {
      missingIds.push(player.canonicalPlayerId);
      continue;
    }
    const hasValue = marketValues.has(player.canonicalPlayerId);
    const value = hasValue ? marketValues.get(player.canonicalPlayerId) : undefined;
    if (!hasValue || value === null || value === undefined) {
      player.marketValue = 0;
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      invalidIds.push(player.canonicalPlayerId);
      continue;
    }
    player.marketValue = value;
  }
  if (missingIds.length > 0 || invalidIds.length > 0) {
    const valueReasons = [
      ...missingIds.map(
        (id) => `Missing market value for potential starter or bench player "${id}".`,
      ),
      ...invalidIds.map((id) => `Invalid market value for canonical player "${id}".`),
    ];
    return emptyResult("NOT_READY", sortedReasons(valueReasons), {
      excludedPlayerIds: excludedIds,
      missingPlayerIds: missingIds,
    });
  }

  const sortedActivePlayers = [...activePlayers].sort((left, right) =>
    compareIds(left.canonicalPlayerId, right.canonicalPlayerId),
  );
  const maximum = maximumAssignment(parsedSettings.slots, sortedActivePlayers);
  if (!maximum) {
    const reasonsForPartial = parsedSettings.slots.map((slot) => {
      const hasEligiblePlayer = activePlayers.some((player) =>
        [...slot.eligiblePositions].some((position) =>
          player.eligiblePositions.has(position),
        ),
      );
      return hasEligiblePlayer
        ? `Required roster slot "${slot.slotName}" cannot be filled uniquely.`
        : `Required roster slot "${slot.slotName}" has no eligible active player.`;
    });
    return emptyResult("PARTIAL", sortedReasons(reasonsForPartial), {
      benchPlayerIds: sortedActivePlayers.map((player) => player.canonicalPlayerId),
      excludedPlayerIds: excludedIds,
    });
  }

  const assignment = maximum;
  const starters = parsedSettings.slots.map((slot, slotIndex) => {
    const player = assignment.playerBySlot.get(slotIndex);
    // maximumAssignment only returns a full assignment.  Keeping this guard
    // makes an accidental future matching change fail closed.
    if (!player || player.marketValue === null) {
      throw new OptimizerFlowError("incomplete assignment");
    }
    return {
      slotIndex: slot.slotIndex,
      slotName: slot.slotName,
      canonicalPlayerId: player.canonicalPlayerId,
      marketValue: player.marketValueExcluded ? null : player.marketValue,
    };
  });
  const starterIds = new Set(starters.map((starter) => starter.canonicalPlayerId));
  const benchPlayers = activePlayers.filter(
    (player) =>
      !starterIds.has(player.canonicalPlayerId) && !player.marketValueExcluded,
  );
  let startingValue = 0;
  for (const player of assignment.playerBySlot.values()) {
    startingValue += player.marketValue ?? 0;
  }
  let benchValue = 0;
  for (const player of [...benchPlayers].sort((left, right) =>
    compareIds(left.canonicalPlayerId, right.canonicalPlayerId),
  )) {
    benchValue += player.marketValue ?? 0;
  }

  if (!Number.isFinite(startingValue) || !Number.isFinite(benchValue)) {
    return emptyResult("NOT_READY", ["Market-value aggregates exceed the finite numeric range."], {
      excludedPlayerIds: excludedIds,
    });
  }

  return {
    status: "READY",
    startingValue,
    benchValue,
    starters,
    benchPlayerIds: sortedIds(benchPlayers.map((player) => player.canonicalPlayerId)),
    excludedPlayerIds: sortedIds(excludedIds),
    missingPlayerIds: [],
    reasons:
      settingsResult.reasons.length > 0 ? settingsResult.reasons : [],
  };
}

function sortedReasons(reasons: readonly string[]): string[] {
  return [...new Set(reasons)].sort(compareIds);
}