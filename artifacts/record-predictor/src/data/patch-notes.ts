// Site patch notes, newest first.

export interface PatchNote {
  date: string; // YYYY-MM-DD
  title: string;
  changes: string[];
}

export const PATCH_NOTES: PatchNote[] = [
  {
    date: "2026-07-26",
    title: "Season Simulator",
    changes: [
      "New Simulate button: instantly fills in every remaining regular-season game. Your existing picks are kept.",
      "Simulated results stay realistic — each team finishes within 3 wins of its Vegas over/under total (e.g. an 11.5 line lands between 8 and 15 wins).",
      "PDF export: team logos and names now line up cleanly in the division tables.",
      "Fixed 3-letter team abbreviations getting cut off with \"…\" in matchup and game cards.",
    ],
  },
  {
    date: "2026-07-26",
    title: "Live Sportsbook Lines",
    changes: [
      "Vegas Verdicts now shows season win-total lines from DraftKings, BetMGM, and bet365, with the best Over and Under prices highlighted.",
      "Redesigned the PDF export as a clean two-page report: predicted division standings plus a full playoff bracket.",
    ],
  },
];
