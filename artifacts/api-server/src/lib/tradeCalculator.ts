import { getLeagueOverview } from "./leagueOverview";
import { getPersistedMarketValuesForPowerRankings } from "./marketValues";
import { leagueAdjustedValues } from "./valuation/leagueValues";
import { applyUserRanking, rankingOrderFor } from "./valuation/calculator";
import { optimizeStartingLineup } from "./powerRankingsOptimizer";
import { LeagueDomainError } from "./leagueFoundation";

type Overview = Awaited<ReturnType<typeof getLeagueOverview>>;
type Player = Overview["rosters"][number]["players"][number];
type Roster = Overview["rosters"][number];

/** Market value always dominates; fit is a bounded, slot-aware correction. */
export const TRADE_WEIGHTS = { raw: 0.75, fit: 0.25 } as const;
export interface TradeWeights { raw: number; fit: number }
export function configuredTradeWeights(configured = process.env.LEAGUE_TRADE_RAW_WEIGHT): TradeWeights {
  if (configured === undefined) return TRADE_WEIGHTS;
  const raw = Number(configured);
  if (!configured.trim() || !Number.isFinite(raw) || raw < 0.7 || raw > 0.8)
    throw new Error("LEAGUE_TRADE_RAW_WEIGHT must be a number between 0.70 and 0.80.");
  return { raw, fit: round(1 - raw) };
}
export interface TradeInput {
  teamAId: string;
  teamBId: string;
  teamAGives: string[];
  teamBGives: string[];
}

const round = (number: number) => Math.round(number * 100) / 100 || 0;
const active = (player: Player) => typeof player.rosterStatus === "string" &&
  ["STARTER", "BENCH"].includes(player.rosterStatus.toUpperCase());
const position = (player: Player) => typeof player.position === "string" ? player.position.trim().toUpperCase() : "";
const idOf = (player: Player) => typeof player.canonicalPlayerId === "string" ? player.canonicalPlayerId : "";
const usableQuote = (quote: number | undefined): quote is number =>
  typeof quote === "number" && Number.isFinite(quote) && quote >= 0;

export function calculateTrade(
  overview: Overview,
  values: ReadonlyMap<string, number> | undefined,
  input: TradeInput,
  weights: TradeWeights = TRADE_WEIGHTS,
  marketPositions?: ReadonlyMap<string, string>,
) {
  if (!Number.isFinite(weights.raw) || !Number.isFinite(weights.fit) ||
      weights.raw < 0.7 || weights.raw > 0.8 || round(weights.raw + weights.fit) !== 1) {
    throw new Error("Trade weights must total 1 with raw value between 0.70 and 0.80.");
  }
  const fail = (message: string) => { throw new LeagueDomainError(message, 400, "INVALID_TRADE"); };
  if (input.teamAId === input.teamBId) fail("Choose two different teams.");
  if (!input.teamAGives.length || !input.teamBGives.length ||
      input.teamAGives.length > 12 || input.teamBGives.length > 12) fail("Select 1–12 outgoing players on each side.");
  const ids = [...input.teamAGives, ...input.teamBGives];
  if (new Set(ids).size !== ids.length) fail("A player can appear only once in a trade.");
  const rosterA = overview.rosters.find(roster => roster.teamId === input.teamAId);
  const rosterB = overview.rosters.find(roster => roster.teamId === input.teamBId);
  if (!overview.teams.some(team => team.id === input.teamAId) ||
      !overview.teams.some(team => team.id === input.teamBId) || !rosterA || !rosterB) fail("Both teams need synchronized rosters.");
  // TS cannot narrow via a throwing callback.
  const a = rosterA!;
  const b = rosterB!;
  const resolve = (roster: Roster, selected: string[]) => selected.map(id => {
    const matches = roster.players.filter(p => p.canonicalPlayerId === id && active(p));
    if (matches.length !== 1) fail(`Selected player ${id} is not uniquely owned by the selected team.`);
    return matches[0]!;
  });
  const sentA = resolve(a, input.teamAGives);
  const sentB = resolve(b, input.teamBGives);
  if (ids.some(id => overview.rosters.reduce((count, roster) =>
    count + roster.players.filter(p => active(p) && p.canonicalPlayerId === id).length, 0) !== 1))
    fail("A selected asset is not uniquely owned across league rosters.");
  const warnings: string[] = [];
  if (!values) warnings.push("Compatible selected-format Stats Guy Fantasy market snapshot unavailable; market-linked values, raw impact and roster fit cannot be calculated. No independent numerical League Hub value source is available.");
  if (overview.teams.length !== overview.league.settings.teamCount)
    warnings.push("The synchronized team population is incomplete; team roster context may not represent the full league.");
  if (overview.rosters.length !== overview.teams.length)
    warnings.push("Some league rosters are missing; team roster context may be incomplete.");
  const settings = overview.league.settings;
  const all = overview.rosters.flatMap(r => r.players).filter(active);
  const quoted = (id: string) => usableQuote(values?.get(id));
  const cohortReady = overview.teams.length === settings.teamCount &&
    overview.rosters.length === overview.teams.length &&
    all.every(p => !!idOf(p) && (p.marketValueStatus === "NON_FACTOR" ||
      p.marketValueStatus === "EXCLUDED_POSITION" ||
      (p.marketValueStatus === "VALUE" && quoted(idOf(p)))));
  if (!cohortReady) warnings.push("League roster/value coverage is incomplete; selected-roster fit requires usable values, and roster observations do not establish free-agent availability.");
  const supported = new Set(["QB", "RB", "WR", "TE"]);
  const hasDuplicateActiveIds = (roster: Roster) => {
    const ids = roster.players.filter(active).map(idOf);
    return new Set(ids).size !== ids.length;
  };
  const selectedRosterDuplicates = hasDuplicateActiveIds(a) || hasDuplicateActiveIds(b);
  if (selectedRosterDuplicates)
    warnings.push("A selected roster contains duplicate active player rows; roster fit is withheld until roster identity is resolved.");
  const missing = [...a.players, ...b.players].filter(active).filter(p =>
    !p.canonicalPlayerId || (p.marketValueStatus !== "NON_FACTOR" &&
      p.marketValueStatus !== "EXCLUDED_POSITION" &&
      (p.marketValueStatus !== "VALUE" || !quoted(idOf(p)))));
  if (missing.length) {
    warnings.push(`${missing.length} active players on the selected rosters lack usable identities or selected-format values; roster fit is unavailable.`);
    for (const p of missing) {
      const label = p.displayName ?? p.providerPlayerId ?? p.id;
      if (!idOf(p)) warnings.push(`${label}: identity unavailable - no canonical player association; roster fit cannot use this player.`);
      else if (!values) warnings.push(`${label}: market snapshot unavailable - no compatible selected-format quote can be checked.`);
      else if (p.marketValueStatus === "EXCLUDED_POSITION") continue;
      else if (p.marketValueStatus === "NON_FACTOR") continue;
      else warnings.push(`${label}: value unavailable - canonical identity ${idOf(p)} is known, but no compatible selected-format market quote is available${p.marketValueStatus && p.marketValueStatus !== "VALUE" ? ` (status: ${p.marketValueStatus})` : ""}.`);
    }
  }
  for (const p of [...sentA, ...sentB]) {
    if (p.marketValueStatus === "EXCLUDED_POSITION") continue;
    if (!values) continue;
    if (p.marketValueStatus !== "NON_FACTOR" && !quoted(idOf(p)))
      warnings.push(`${p.displayName ?? idOf(p)}: selected trade asset has no selected-format market quote; raw and overall impact are unavailable.`);
  }
  if ([...sentA, ...sentB].some(p => !supported.has(position(p))))
    warnings.push("Trade assets outside QB/RB/WR/TE are not valued in the current market snapshot.");
  const observedPositions = new Map(all.filter(p => idOf(p)).map(p => [idOf(p), position(p)]));
  // The persisted selected-format snapshot contains the entire valued market,
  // not just the observed (often shallow) league rosters. Never add the same
  // canonical player twice merely because they occur in both sources.
  const poolPositions = marketPositions ?? observedPositions;
  if (!marketPositions) warnings.push("Full canonical market position coverage is unavailable; replacement estimates use only observed roster positions.");
  if (observedPositions.size !== all.filter(p => idOf(p)).length)
    warnings.push("The observed league pool contains duplicate active canonical players; replacement estimates deduplicate those identities.");
  const positions = ["QB", "RB", "WR", "TE"];
  const leagueSize = settings.teamCount;
  const demand: Record<string, number> = {
    QB: settings.qbSlots, RB: settings.rbSlots + settings.flexSlots / 3,
    WR: settings.wrSlots + settings.flexSlots / 3,
    TE: settings.teSlots + settings.flexSlots / 3,
  };
  // Normalize in exactly the same way as the lineup optimizer. A boolean
  // superflex flag cannot establish its slot count; never assume it means one.
  const rawSettings = settings as Record<string, unknown>;
  const savedValues = settings.values && typeof settings.values === "object" && !Array.isArray(settings.values)
    ? settings.values as Record<string, unknown> : {};
  const rawPositions = rawSettings.rawRosterPositions ?? rawSettings.raw_roster_positions ??
    rawSettings.rosterPositions ?? rawSettings.roster_positions ??
    savedValues.rawRosterPositions ?? savedValues.raw_roster_positions ??
    savedValues.rosterPositions ?? savedValues.roster_positions;
  if (Array.isArray(rawPositions)) {
    for (const p of positions) demand[p] = rawPositions.filter(slot =>
      typeof slot === "string" && slot.trim().toUpperCase() === p).length;
    const flexEligibility: Record<string, string[]> = {
      FLEX: ["RB", "WR", "TE"], "W/R/T": ["RB", "WR", "TE"], W_R_T: ["RB", "WR", "TE"],
      WRRB_FLEX: ["RB", "WR"], WRRB: ["RB", "WR"],
      REC_FLEX: ["WR", "TE"], REC: ["WR", "TE"],
      SUPER_FLEX: positions, SUPERFLEX: positions, OP: positions,
      "Q/R/W/T": positions, Q_R_W_T: positions,
    };
    for (const slot of rawPositions) {
      const name = String(slot).trim().toUpperCase().replace(/-/g, "_");
      const eligible = flexEligibility[name];
      if (eligible) for (const p of eligible) demand[p] += 1 / eligible.length;
    }
  } else if (settings.superflex) {
    const nested = [savedValues.settings, savedValues.providerSettings]
      .filter((value): value is Record<string, unknown> =>
        !!value && typeof value === "object" && !Array.isArray(value));
    const persisted = [rawSettings, savedValues, ...nested].map(source =>
      source.superflexSlots ?? source.superFlexSlots ?? source.super_flex_slots ??
      source.superflexCount ?? source.superFlexCount ?? source.super_flex_count ??
      source.sfSlots ?? source.sf_slots ?? source.super_flex).find(value => value !== undefined && value !== null);
    if (typeof persisted === "number" && Number.isInteger(persisted) && persisted > 0)
      for (const p of positions) demand[p] += persisted / positions.length;
    else warnings.push("Superflex count is not persisted; replacement demand and roster fit cannot be inferred from a boolean flag.");
  }
  const replacement = new Map<string, number>();
  const requiredPositions = positions.filter(p => demand[p] > 0 ||
    [...sentA, ...sentB].some(player => position(player) === p));
  warnings.push(`Replacement thresholds are estimates from ${marketPositions ? "the full compatible selected-format market" : "observed roster positions only"} and configured starter/bench demand; exact free-agent availability is not known.`);
  for (const p of requiredPositions) {
    const ordered = [...poolPositions].filter(([id, pos]) => pos === p && values?.has(id))
      .map(([id]) => values!.get(id)!).filter(v => Number.isFinite(v) && v >= 0).sort((x, y) => y - x);
    // Demand is a 1-based replacement rank; convert it to a zero-based array index.
    const index = Math.max(0, Math.ceil(leagueSize * (demand[p] + Math.min(settings.benchSpots / 4, 0.5))) - 1);
    if (!Number.isInteger(leagueSize) || leagueSize < 2 || !ordered.length || ordered.length <= index)
      warnings.push(`A sufficient ${p} selected-format market pool is unavailable; no ${p} replacement estimate is used.`);
    else replacement.set(p, ordered[index]!);
  }
  const value = (p: Player): number | null => {
    if (!values || p.marketValueStatus === "EXCLUDED_POSITION") return null;
    if (p.marketValueStatus === "NON_FACTOR") return 0;
    if (p.marketValueStatus !== "VALUE") return null;
    const quote = values.get(idOf(p));
    return usableQuote(quote) ? quote : null;
  };
  const details = (players: Player[]) => players.map(player => ({
    id: player.canonicalPlayerId!,
    name: player.displayName ?? player.canonicalPlayerId ?? "Unresolved player",
    position: player.position ?? "Unknown",
    value: value(player),
    // League market ranks are computed from this exact compatible snapshot,
    // not from a different scoring/season ranking set.
    overallRank: value(player) === null ? null : [...values!.values()].filter(v => usableQuote(v) && v > value(player)!).length + 1,
    positionRank: value(player) === null ? null : [...values!.entries()].filter(([id, v]) =>
       usableQuote(v) && v > value(player)! && poolPositions.get(id) === position(player)).length + 1,
    tier: null as number | null,
  }));
  warnings.push("Custom League Hub ranking-set tiers are not linked to this league's selected-format market snapshot; trade tiers are unavailable rather than inferred.");
  warnings.push("Overall quote rank compares valued IDs in this entire compatible market snapshot (not an official League Hub ranking-set rank); positional market ranks use available canonical market positions.");
  const rawA = values && [...sentA, ...sentB].every(p => value(p) !== null) ?
    sentB.reduce((sum, p) => sum + value(p)!, 0) - sentA.reduce((sum, p) => sum + value(p)!, 0) : null;
  const canFit = !!values && !selectedRosterDuplicates && !missing.length &&
    requiredPositions.every(p => replacement.has(p));
  if (!canFit) warnings.push("Roster fit requires complete selected-roster values, exact legal starting slots and sufficient selected-format replacement coverage; no fit is fabricated.");
  const evaluate = (before: Roster, outgoing: Player[], incoming: Player[]) => {
    if (!canFit) return { fit: null, starterDelta: null, benchDelta: null, reasons: [] as string[] };
    const synthetic = new Map(values);
    const virtuals: Player[] = [];
    for (const p of requiredPositions) {
      // Same position-local threshold for every virtual slot; optimizer
      // assigns these across dedicated, flex and superflex slots.
      for (let i = 0; i < 20; i++) {
        const id = `trade-replacement:${p}:${i}`;
        synthetic.set(id, replacement.get(p)!);
        virtuals.push({
          ...before.players[0]!,
          id, canonicalPlayerId: id, providerPlayerId: id, displayName: `${p} replacement`,
          position: p, eligiblePositions: [p], rosterStatus: "BENCH",
        });
      }
    }
    let afterPlayers = before.players.filter(p => !outgoing.some(o => o.canonicalPlayerId === p.canonicalPlayerId))
      .concat(incoming);
    const run = (players: Player[]) => optimizeStartingLineup(settings, { ...before, players: [...players, ...virtuals] }, synthetic);
    const pre = run(before.players);
    let post = run(afterPlayers);
    const capacity = Array.isArray(rawPositions) ? rawPositions.filter(slot =>
      !["IR", "TAXI", "RESERVE"].includes(String(slot).toUpperCase())).length : null;
    const dropped: Player[] = [];
    if (capacity !== null) {
      while (afterPlayers.filter(active).length > capacity && post.status === "READY") {
        // The optimizer excludes K/DEF from its *valued* bench output, not
        // from the real active roster. They remain legal zero-value cuts.
        const starters = new Set(post.starters.map(s => s.canonicalPlayerId));
        const cutValue = (p: Player) => value(p) ??
          (p.marketValueStatus === "EXCLUDED_POSITION" ? 0 : null);
        const eligible = afterPlayers.filter(p => active(p) && !starters.has(idOf(p)) && cutValue(p) !== null)
          .sort((x, y) => cutValue(x)! - cutValue(y)! || idOf(x).localeCompare(idOf(y)));
        const cut = eligible[0];
        if (!cut) break;
        dropped.push(cut);
        afterPlayers = afterPlayers.filter(p => idOf(p) !== idOf(cut));
        post = run(afterPlayers);
      }
    } else if (incoming.length > outgoing.length) {
      warnings.push("Roster capacity is unavailable; a multi-player acquisition may require an unmodeled bench cut.");
    }
    if (dropped.some(p => incoming.some(acquired => idOf(acquired) === idOf(p))))
      warnings.push("An incoming player is projected to be cut to satisfy roster capacity; the raw contract value still includes that asset.");
    if (capacity !== null && afterPlayers.filter(active).length > capacity) {
      warnings.push("No eligible bench cut can satisfy the configured roster capacity; roster fit is unavailable.");
      return { fit: null, starterDelta: null, benchDelta: null, reasons: [] as string[] };
    }
    if (pre.status !== "READY" || post.status !== "READY" || pre.startingValue === null || post.startingValue === null) {
      warnings.push(...[...pre.reasons, ...post.reasons].map(reason => `Lineup unavailable: ${reason}`));
      return { fit: null, starterDelta: null, benchDelta: null, reasons: [] as string[] };
    }
    const starterDelta = post.startingValue - pre.startingValue;
    // Fit compares startable utility above replacement with a small, capped
    // bench-depth contribution. Raw value already accounts for all assets.
    // Virtual replacement players fill lineup vacancies only: they are not
    // owned bench assets and must not contribute to either depth total.
    const realBench = (result: typeof pre, players: Player[]) => {
      const benchIds = new Set(result.benchPlayerIds);
      return players.filter(p => benchIds.has(idOf(p)))
        .reduce((total, p) => total + (value(p) ?? 0), 0);
    };
    const benchDelta = realBench(post, afterPlayers) - realBench(pre, before.players);
    const utilityDelta = starterDelta + Math.max(-Math.abs(starterDelta) * 0.25, Math.min(Math.abs(starterDelta) * 0.25, benchDelta * 0.1));
    const raw = incoming.reduce((sum, p) => sum + value(p)!, 0) - outgoing.reduce((sum, p) => sum + value(p)!, 0);
    const scale = Math.max(1, ...[...outgoing, ...incoming].map(p => value(p)!));
    // Bound context by the traded assets' scale, never allowing it to reverse
    // a major raw deficit.
    const fit = Math.max(-scale * 0.25, Math.min(scale * 0.25, utilityDelta - raw));
    const beforeIds = new Set(pre.starters.map(s => s.canonicalPlayerId));
    const afterIds = new Set(post.starters.map(s => s.canonicalPlayerId));
    const virtualId = (id: string) => id.startsWith("trade-replacement:");
    const role = (result: typeof pre, p: Player) => {
      const slot = result.starters.find(s => s.canonicalPlayerId === idOf(p));
      return slot ? `${slot.slotName} starter` : "bench depth";
    };
    const incumbent = (result: typeof pre, playerId: string) => {
      if (virtualId(playerId)) return "a replacement-level player";
      const found = [...before.players, ...incoming].find(p => idOf(p) === playerId);
      return found?.displayName ?? playerId;
    };
    const roleChange = (p: Player, from: typeof pre, to: typeof post) => {
      const slot = to.starters.find(s => s.canonicalPlayerId === idOf(p));
      if (!slot) return `remains ${role(to, p)}`;
      const prior = from.starters.find(s => s.slotIndex === slot.slotIndex);
      return `${role(to, p)}, displacing ${prior ? incumbent(from, prior.canonicalPlayerId) : "an unfilled slot"}`;
    };
    const depth = (players: Player[], p: string) =>
      players.filter(player => active(player) && position(player) === p &&
        (value(player) ?? 0) > (replacement.get(p) ?? Infinity)).length;
    const strength = (count: number, p: string) => {
      if (demand[p] === 0) return "no configured startable slots";
      const startersNeeded = Math.ceil(demand[p]);
      if (count < startersNeeded) return "critically lacking usable depth";
      if (count === startersNeeded) return "weak depth";
      if (count >= startersNeeded + 2) return "strong depth";
      return "average depth";
    };
    const reasons = [
      ...incoming.map(p => `${p.displayName ?? p.canonicalPlayerId} (${position(p)}) ${
        dropped.some(cut => idOf(cut) === idOf(p)) ? "is cut to meet roster capacity" :
        afterIds.has(idOf(p)) ? `enters a starting slot (${roleChange(p, pre, post)})` : "adds bench depth"
      }; ${position(p)} replacement value ${replacement.get(position(p)) ?? "unavailable"}.`),
      ...outgoing.map(p => {
        const previous = pre.starters.find(s => s.canonicalPlayerId === idOf(p));
        const next = previous && post.starters.find(s => s.slotIndex === previous.slotIndex);
        return `${p.displayName ?? p.canonicalPlayerId} (${position(p)}) ${
          beforeIds.has(idOf(p)) ? `leaves a starting slot (${role(pre, p)}; replaced by ${next ? incumbent(post, next.canonicalPlayerId) : "an unfilled slot"})` :
          "leaves bench depth"}.`;
      }),
      ...dropped.map(p => `${p.displayName ?? p.canonicalPlayerId} is the lowest-valued nonstarter cut to meet the ${capacity}-spot active roster limit.`),
      ...[...new Set([...outgoing, ...incoming].map(position))].filter(p => replacement.has(p))
        .map(p => {
          const beforeCount = depth(before.players, p);
          const afterCount = depth(afterPlayers, p);
          return `${p} usable depth above estimated replacement (${replacement.get(p)}) changes from ${beforeCount} (${strength(beforeCount, p)}) to ${afterCount} (${strength(afterCount, p)}); configured starting demand ${round(demand[p])}.`;
        }),
    ];
    return { fit: round(fit), starterDelta: round(starterDelta), benchDelta: round(benchDelta), reasons };
  };
  const resultA = evaluate(a, sentA, sentB);
  const resultB = evaluate(b, sentB, sentA);
  const summarize = (teamId: string, sent: Player[], received: Player[], raw: number | null, fit: ReturnType<typeof evaluate>) => {
    const overall = raw === null || fit.fit === null ? null : round(weights.raw * raw + weights.fit * fit.fit);
    return {
      teamId, gives: details(sent), gets: details(received),
      valueSent: sent.every(p => value(p) !== null) ? round(sent.reduce((s, p) => s + value(p)!, 0)) : null,
      valueReceived: received.every(p => value(p) !== null) ? round(received.reduce((s, p) => s + value(p)!, 0)) : null,
      raw: raw === null ? null : round(raw), rosterFit: fit.fit, overall,
      impact: overall === null ? "Unavailable" : overall > 0 ? "Positive" : overall < 0 ? "Negative" : "Even",
      starterDelta: fit.starterDelta, benchDelta: fit.benchDelta, explanations: fit.reasons,
    };
  };
  return {
    teamA: summarize(input.teamAId, sentA, sentB, rawA, resultA),
    teamB: summarize(input.teamBId, sentB, sentA, rawA === null ? null : -rawA, resultB),
    weights, warnings: [...new Set(warnings)],
    source: {
      provider: "Stats Guy Fantasy", snapshotId: null as string | null,
      scoringFormat: settings.scoringFormat, pprValue: settings.pprValue,
      teamCount: settings.teamCount, benchSpots: settings.benchSpots,
      tePremium: null as number | null,
    },
  };
}

/**
 * The values every League Hub tool prices with: market values re-priced for the league (redraft),
 * then, when a premium user asks, re-ordered by their own rankings position by position.
 */
export async function leaguePricing(userId: string, leagueId: string, rankingSetId?: string | null) {
  // Checked first so a locked or missing ranking set fails before any pricing work.
  const rankedIds = await rankingOrderFor(userId, rankingSetId);
  const overview = await getLeagueOverview(userId, leagueId);
  const market = await getPersistedMarketValuesForPowerRankings(userId, leagueId, overview);
  // Redraft leagues: re-price the market for this league's scoring, size and lineup, starting from the
  // quotes without the flat tight-end multiplier, so a TE premium is earned through replacement value.
  // Dynasty leagues keep the existing values for now.
  let values = market.values;
  let leagueNote: string | null = null;
  const context = market.metadata.context;
  if (market.providerValues && context && !context.isDynasty) {
    const league = await leagueAdjustedValues({ marketValues: market.providerValues, positions: market.positions, settings: overview.league.settings, format: context.format, season: context.season });
    if (league.adjusted > 0) {
      values = league.values;
      leagueNote = `Values are market values re-priced for this league's scoring, size and starting lineup, by each player's points over a replacement player (${league.statsSeason} stat lines).`;
    } else {
      leagueNote = "Player stat lines are not available yet, so values are market values without this league's scoring applied.";
    }
  }
  if (rankedIds && values) values = applyUserRanking(values, rankedIds, market.positions);
  return { overview, market, values, leagueNote, rankedIds };
}

export async function getTradeEvaluation(userId: string, leagueId: string, input: TradeInput, rankingSetId?: string | null) {
  const { overview, market, values, leagueNote, rankedIds } = await leaguePricing(userId, leagueId, rankingSetId);
  const result = calculateTrade(overview, values, input, configuredTradeWeights(), market.positions);
  return {
    ...result,
    leagueAdjusted: values !== market.values,
    valuedBy: rankedIds && values ? "MY_RANKINGS" as const : "MARKET" as const,
    source: { ...result.source, snapshotId: market.metadata.snapshotId,
      tePremium: market.metadata.context?.tep ?? null,
      providerValueAsOf: market.metadata.providerValueAsOf, isStale: market.metadata.isStale },
    warnings: [...(leagueNote ? [leagueNote] : []), ...result.warnings, ...market.metadata.warnings,
      ...(market.metadata.isStale ? ["Market values are stale; this evaluation uses the last compatible snapshot."] : [])],
  };
}