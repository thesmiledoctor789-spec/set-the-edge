// Site patch notes, newest first.

export interface PatchNote {
  date: string; // display date
  title: string;
  changes: string[];
}

export const PATCH_NOTES_DESCRIPTION = "Latest updates to the Season Record Predictor.";

export const PATCH_NOTES: PatchNote[] = [
  {
    date: "Jul 26, 2026",
    title: "Season Simulator",
    changes: [
      "New Simulate button: instantly fills in every remaining regular-season game. Your existing picks are kept.",
      "PDF export: team logos and names now line up cleanly in the division tables.",
    ],
  },
  {
    date: "Jul 26, 2026",
    title: "Live Sportsbook Lines",
    changes: [
      "Vegas Verdicts shows season win-total lines from DraftKings, BetMGM, and bet365, with the best Over and Under prices highlighted.",
    ],
  },
];
