// DraftForecastEngine v1.0 — shared model types.
//
// The Forecast object is designed as a set of independent "forecast
// products" (players / positions / teams / meta) so future products
// (Expected Value Lost, Tier Survival Probability, Position Cliff
// Probability, Market Pressure, Recommendation Confidence, ...) can be
// added as NEW fields without changing any existing API.

/** One player's forecast between now and the user's next pick. */
export interface PlayerForecast {
  playerId: string;
  name: string;
  position: string;
  /** Market ADP (the market's expectation). */
  adp: number;
  /** 0–1 chance the player is still available at the user's next pick. */
  chanceAvailable: number;
  /** 0–1 chance the player is drafted before the user's next pick. */
  chanceDraftedBeforeUserPick: number;
  /** Availability % (chanceAvailable × 100, for display). */
  availabilityPct: number;
  timesAvailable: number;
  timesDrafted: number;
  /** Stats over simulated draft positions (null when never drafted). */
  avgPick: number | null;
  medianPick: number | null;
  earliestPick: number | null;
  latestPick: number | null;
  stdDev: number | null;
  /** avgPick − ADP (negative = goes earlier than market). */
  diffFromAdp: number | null;
  /**
   * Distribution of simulated draft positions within the forecast window:
   * overall pick → % of simulations (0–100). Powers histograms.
   */
  pickDistribution: { pick: number; pct: number; count: number }[];
}

/** Aggregate positional outlook at the user's next pick. */
export interface PositionForecast {
  position: string;
  /** Expected number of players remaining at the user's next pick. */
  expectedRemaining: number;
  /** Expected remaining among the top 120 ADP players. */
  expectedRemainingTop120: number;
  /** Average number drafted at this position inside the window. */
  avgDraftedInWindow: number;
  /**
   * Position runs inside the window: average length of the longest
   * consecutive same-position streak, and its volatility (std dev).
   */
  avgLongestRun: number;
  runVolatility: number;
}

/** Average roster construction of one opponent at the user's next pick. */
export interface TeamForecast {
  teamId: string;
  teamName: string;
  draftSlot: number;
  isUserTeam: boolean;
  /** Average position counts at the user's next pick (e.g. RB: 2.4). */
  avgCounts: Record<string, number>;
  /**
   * Most common roster construction across simulations, as an ordered
   * pick-sequence signature (e.g. "RB-RB-WR" for the first three picks).
   */
  mostCommonConstruction: string;
  /** Share of simulations with that construction (0–1). */
  constructionShare: number;
}

/** A single simulated pick inside the forecast window (raw record). */
export interface ForecastPickRecord {
  sim: number;
  overallPick: number;
  teamId: string;
  playerId: string;
  position: string;
}

export interface Forecast {
  /** Overall pick the forecast starts from (the current state). */
  fromOverallPick: number;
  /** The user's next overall pick (null → user never picks again). */
  userNextOverallPick: number | null;
  /** Number of CPU picks simulated per run inside the window. */
  windowSize: number;
  simulations: number;
  seed: number;
  /**
   * True when the user was on the clock at forecast time; their current
   * pick was simulated with market behavior as a proxy so the window could
   * reach their NEXT pick. Consumers should surface this caveat.
   */
  userProxyPickIncluded: boolean;
  players: PlayerForecast[];
  positions: PositionForecast[];
  teams: TeamForecast[];
  /** Raw window picks for future forecast products / debugging. */
  records: ForecastPickRecord[];
}

export interface ForecastOptions {
  /** Seed for deterministic, reproducible forecasts. */
  seed?: number;
  onProgress?: (completed: number, total: number) => void;
}
