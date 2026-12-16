/**
 * Where each suite tool lives. Every app's navigation reads these, so moving a
 * tool is a one-line change here.
 *
 * Sims still runs as its own site while Sunday Ledger is developed in its own
 * repo. When it moves into this deployment, change SIMS_URL to "/sims/".
 */
export const SIMS_URL = "https://sundayledger.net/";
export const DID_IT_HIT_URL = "/did-it-hit/";

/** True when a suite link leaves this site, so it opens safely in a new tab. */
export function isExternalSuiteLink(url: string): boolean {
  return /^https?:\/\//.test(url);
}
