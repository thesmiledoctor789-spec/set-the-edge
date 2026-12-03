export interface LeagueConfig {
  code: string;
  sport_key: string;
  earliest_season: string;
  earliest_season_start_date: string;
  season_start_month: number;
  season_end_month: number;
}
export interface SeasonInput {
  league: string;
  season: string;
  season_type: string;
  commence_time: string | Date;
  posted_at: string | Date;
}
export class InputError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

// Manual calendar attribution, not a substitute for an authoritative event feed.
// NFL/NBA/NHL cross calendar years. Offseason/preseason games are unsupported.
export function validateSeason(input: SeasonInput, config: LeagueConfig) {
  const commence = new Date(input.commence_time);
  const posted = new Date(input.posted_at);
  if (!Number.isFinite(+commence) || !Number.isFinite(+posted)) throw new InputError("Enter valid posted and game times, including a timezone.");
  if (+posted >= +commence) throw new InputError("The pick must be posted before the game starts.");
  const month = commence.getUTCMonth() + 1;
  const year = commence.getUTCFullYear();
  const crossYear = config.season_start_month > config.season_end_month;
  const inSeason = crossYear
    ? month >= config.season_start_month || month <= config.season_end_month
    : month >= config.season_start_month && month <= config.season_end_month;
  if (!inSeason) throw new InputError(`${config.code}: this game date falls outside the supported regular/postseason window. Preseason and offseason events are not supported.`);
  const startYear = crossYear && month <= config.season_end_month ? year - 1 : year;
  const expected = config.code === "NBA" || config.code === "NHL"
    ? `${startYear}-${String(startYear + 1).slice(-2)}` : String(startYear);
  if (startYear < Number(config.earliest_season.slice(0, 4)) || +commence < +new Date(`${config.earliest_season_start_date}T00:00:00Z`)) {
    throw new InputError(`${config.code}: only seasons starting in 2026 or later are allowed (earliest ${config.earliest_season}). This game belongs to ${expected}.`);
  }
  if (input.season !== expected) throw new InputError(`${config.code}: this game belongs to season ${expected}, not ${input.season}. Season is determined by the game, not the posting date.`);
  if (!["regular", "postseason"].includes(input.season_type)) throw new InputError("Season type must be regular or postseason.");
  const postseason = input.season_type === "postseason";
  if (config.code === "NFL" && (postseason ? month > 2 : month === 2)) {
    throw new InputError("NFL postseason games must be in January/February of the following year; February cannot be regular season.");
  }
  if ((config.code === "NBA" || config.code === "NHL") && (postseason ? month < 4 || month > 6 : month === 5 || month === 6)) {
    throw new InputError(`${config.code}: postseason is April–June; May/June games cannot be regular season.`);
  }
  if ((config.code === "MLB" || config.code === "WNBA") && (postseason ? month < 9 : month === 11)) {
    throw new InputError(`${config.code}: postseason is September–November; November games cannot be regular season.`);
  }
  return { season: expected, sport_key: config.sport_key };
}
