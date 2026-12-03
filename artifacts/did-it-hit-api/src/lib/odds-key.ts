// Support the exact secret name configured in this workspace as well as the
// conventional uppercase spelling. Never return this value to a client.
export const oddsKey=()=>process.env.ODDS_API_KEY || process.env.ODDS_API_Key;
