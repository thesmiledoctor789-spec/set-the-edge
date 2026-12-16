import type { PowerRankingsResponse } from "@workspace/api-client-react";
import {
  makeMarketValuesMetadata,
  makePowerRankingComponent,
  makePowerRankingTeam,
  makePowerRankingsResponse,
} from "./power-rankings-fixtures";

/**
 * Minimized projection of the independently captured Phase 8 Iron Throne
 * response. Values are copied from /tmp/phase8-power-rankings-actual-response.json;
 * this fixture intentionally does not derive scores or normalized values.
 */
const actualRows = [
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_503db554ad325f1059e6", "Roster 14", 1, 82.45839061220859, 1, 0, 0, 1, 25586, 5425, 147.04, 145.42, 145.42, [87.40097112190135, 100, 87.43914313534565, 85.46738072054525, 14.53261927945475, 89.57620426428007]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_027047b02f45c7a73b11", "Roster 12", 2, 74.67345885907115, 1, 0, 0, 1, 24762, 4544, 157.36, 126.7, 126.7, [66.34295936621518, 100, 100, 62.68257059396299, 37.31742940603701, 66.38589102395368]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_b17569103587e6889361", "Joe Pickem", 3, 68.29667066334525, 1, 0, 0, 1, 24832, 4254, 138.26, 75.2, 75.2, [68.13186813186813, 100, 76.75267770204476, 0, 100, 58.75230323769413]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_eb895174b6657f822a33", "Professional Fanatics", 4, 62.155163174824196, 1, 0, 0, 1, 23891, 3890, 134.46, 131.86, 131.86, [44.08382315359059, 100, 72.12755598831548, 68.96299902629018, 31.037000973709823, 49.17083443011319]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_d3a07b5daba9429f5efc", "Roster 2", 5, 59.018987341772146, 0, 1, 0, 1, 26079, 5821, 108.6, 123.2, 123.2, [100, 0, 40.652385589094436, 58.422590068159685, 41.577409931840315, 100]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_3dc2433496f1fb18baf4", "Roster 6", 6, 58.01586238124266, 0, 1, 0, 1, 25747, 3702, 131.16, 133.66, 133.66, [91.51546128290315, 0, 68.11100292112948, 71.15384615384613, 28.846153846153868, 44.22216372729666]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_39580228a5e583d17fd9", "Chaos Is Olave", 7, 52.44182268965471, 1, 0, 0, 1, 23007, 5155, 123.2, 108.6, 108.6, [21.49246102734475, 100, 58.422590068159685, 40.652385589094436, 59.347614410905564, 82.46907080810739]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_894ccbc297cb820ef96a", "Nice & Blunt", 8, 46.38777983428615, 1, 0, 0, 1, 22555, 3983, 118.66, 114.52, 114.52, [9.941221569128546, 100, 52.89678675754623, 47.85783836416746, 52.14216163583254, 51.618847065017114]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_b092db52f9e3ad6379cc", "Roster 13", 9, 45.708003220752246, 1, 0, 0, 1, 22166, 3260, 133.66, 131.16, 131.16, [0, 100, 71.15384615384613, 68.11100292112948, 31.888997078870517, 32.58752303237694]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_bf260f6727d696a0a878", "Hoohames", 10, 43.233506768549084, 0, 1, 0, 1, 23719, 3656, 145.42, 147.04, 147.04, [39.6882187579862, 0, 85.46738072054525, 87.43914313534565, 12.560856864654355, 43.01131876809687]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_84118839d33128d6df92", "☣️The Toxic Tower🗼", 11, 43.052495414506005, 0, 1, 0, 1, 24763, 2022, 114.52, 118.66, 118.66, [66.3685152057245, 0, 47.85783836416746, 52.89678675754623, 47.10321324245377, 0]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_1da690904da20df51f2e", "Average Fantasy Team", 12, 38.05911149229441, 0, 1, 0, 1, 23316, 4926, 131.86, 134.46, 134.46, [29.389215435727063, 0, 68.96299902629018, 72.12755598831548, 27.87244401168452, 76.4411687286128]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_9ebf9b9096f6a27ed48d", "HartmanFF", 13, 32.64924793541381, 0, 1, 0, 1, 22632, 5121, 126.7, 157.36, 157.36, [11.909021211346793, 0, 62.68257059396299, 100, 0, 81.57409844695974]],
  ["lg_1e09cb4f87260a71378d5caa6f484adc_tm_a4f7766dc9de2e55b0ba", "TDs Are For Chumps", 14, 24.11542330431198, 0, 1, 0, 1, 23166, 3035, 75.2, 138.26, 138.26, [25.555839509327882, 0, 0, 76.75267770204476, 23.247322297955236, 26.66491181889971]],
] as const;

export function makeIronThronePowerRankingsResponse(): PowerRankingsResponse {
  const rankings = actualRows.map(([teamId, teamName, rank, powerScore, wins, losses, ties, games, startingRosterValue, benchValue, pointsFor, pointsAgainst, strengthOfSchedule, normalized]) => {
    const [starting, record, pf, sos, pa, bench] = normalized;
    return makePowerRankingTeam({
      teamId,
      teamName,
      rank,
      powerScore,
      startingRosterValue,
      startingRosterValueScore: starting,
      benchValue,
      benchValueScore: bench,
      record: { wins, losses, ties, games, winPercentage: wins + ties * 0.5 },
      recordScore: record,
      pointsFor,
      pointsForScore: pf,
      pointsAgainst,
      pointsAgainstScore: pa,
      strengthOfSchedule,
      strengthOfScheduleScore: sos,
      optimizer: null,
      components: {
        startingRosterValue: makePowerRankingComponent({ raw: startingRosterValue, normalized: starting }),
        record: makePowerRankingComponent({ raw: wins + ties * 0.5, normalized: record }),
        pointsFor: makePowerRankingComponent({ raw: pointsFor, normalized: pf }),
        strengthOfSchedule: makePowerRankingComponent({ raw: strengthOfSchedule, normalized: sos }),
        pointsAgainst: makePowerRankingComponent({
          raw: pointsAgainst,
          normalized: pa,
          derivedMetadata: {
            cohortCompleteness: "COMPLETE",
            availableTeamCount: 14,
            cohortTeamCount: 14,
            normalization: "MIN_MAX",
            direction: "LOWER_IS_BETTER",
          },
        }),
        benchValue: makePowerRankingComponent({ raw: benchValue, normalized: bench }),
      },
    });
  });
  const response = makePowerRankingsResponse({ rankings });
  return {
    ...response,
    configuration: {
      ...response.configuration,
      sosDefinition:
        "Average persisted opponent season Points For for each completed unambiguous two-participant matchup; repeat opponents count per game. Set the Edge finalizes a fantasy scoring week at the later of Tuesday 02:00 America/Chicago after that week's final scheduled NFL game or six hours after the latest scheduled kickoff; this is a conservative Set the Edge policy cutoff, not a guaranteed final whistle and not a Sleeper completion flag.",
    },
    marketValues: makeMarketValuesMetadata({
      context: {
        ...response.marketValues.context!,
        season: 2026,
        numTeams: 14,
        ppr: 1,
        contextKey: "2026:redraft:14:1:1:0",
      },
    }),
  };
}