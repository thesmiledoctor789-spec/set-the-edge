export interface SavedLeague {
  id: string;
  league?: {
    name?: string;
    settings?: {
      teamCount?: number;
      [key: string]: any;
    };
    [key: string]: any;
  };
  draftSetup?: any;
  imported?: any;
  link?: any;
  draft?: any;
  [key: string]: any;
}

interface LocalLibrary {
  version: number;
  leagues: SavedLeague[];
}

function isSavedLeagueList(value: unknown): value is SavedLeague[] {
  return (
    Array.isArray(value) &&
    value.every(
      (league) =>
        league &&
        typeof league === "object" &&
        typeof (league as SavedLeague).id === "string" &&
        (league as SavedLeague).id.trim().length > 0,
    )
  );
}

export function getLocalLeagues(): SavedLeague[] {
  const rawData = localStorage.getItem("draftiqu.leagues.v2");
  if (!rawData) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    throw new Error(
      "Your saved league library could not be read because its JSON is malformed.",
    );
  }

  if (isSavedLeagueList(parsed)) {
    return parsed;
  }

  if (
    parsed &&
    typeof parsed === "object" &&
    Number.isInteger((parsed as LocalLibrary).version) &&
    (parsed as LocalLibrary).version > 0 &&
    isSavedLeagueList((parsed as LocalLibrary).leagues)
  ) {
    return (parsed as LocalLibrary).leagues;
  }

  throw new Error(
    "Your saved league library has an unsupported format and could not be imported.",
  );
}
