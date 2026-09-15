# FantasyCalc API verification

Verified against FantasyCalc's own documentation on September 15, 2026:

- API documentation: https://fantasycalc.com/api-docs
- Usage terms: https://fantasycalc.com/terms-of-usage

## Documented market-value endpoint

`GET https://api.fantasycalc.com/values/current`

| Parameter | Documented values |
| --- | --- |
| `isDynasty` | `true`, `false` (required) |
| `numQbs` | `"1"` for standard; `"2"` for Superflex/2QB (required) |
| `numTeams` | `8`, `10`, `12`, `14` |
| `ppr` | `0`, `0.5`, `1` |
| `tep` | `none`, `te+`, `te++` |

The integration must send supported settings explicitly rather than rely on the
provider's defaults. The documented response is an array of player ranking
objects. Its `value` is the external trade value; ADP, ranking, trend, and
`redraftValue` fields must not be substituted for it.

Player objects expose a FantasyCalc `id` and may carry external identities,
including `sleeperId` and `espnId`. Names and positions alone are not identity
proof. The documented player positions include `PICK`; draft picks are not
canonical NFL players and must not enter the roster market-value map.

## Limits of the verified contract

- The endpoint supplies **current** values. No season query parameter or
  historical-values endpoint is documented here. A stored league season must
  match the explicitly configured current dataset season.
- The documentation names the TE-premium categories but does not define their
  numeric reception-bonus equivalents. Do not guess that a numeric persisted
  bonus corresponds to `te+` or `te++`.
- The documentation does not specify an API-key or OAuth authentication scheme.
  This is not permission to bypass authentication if the service later requires
  it.
- Values must be cached server-side and refreshed **at most once per hour**.
  Usage terms recommend daily retrieval where practical.

## Usage and release requirements

Commercial use requires FantasyCalc's express written permission. A publicly
facing application must be submitted to FantasyCalc for review before launch.
The default-disabled integration configuration is an operational safeguard, not
proof that permission has been granted.

Every future page displaying FantasyCalc data **or derived results** must include
prominent, visible FantasyCalc attribution and a link to
https://fantasycalc.com/. No such UI is introduced in Phase 5C.

Do not call undocumented endpoints, scrape data as a fallback, or imply a
partnership or endorsement. Phase 5C verification uses controlled test fixtures;
it does not establish live provider access or permission for commercial use.