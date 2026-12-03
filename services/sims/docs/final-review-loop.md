# Final to review loop

## Production finding

NE at DET's completed Final and mutable saved simulation had the same bundle,
simulation timestamp and input values. The live game response nevertheless
reported a stale bundle. Each Final unconditionally refreshed injury sources
and published another serialized bundle with a new publication timestamp.
Consequently another game's Final could invalidate the previous game's review.
No Jessie Bates cleanup affected NE/DET; its saved NE player overrides remained
Rhamondre Stevenson and Terrell Jennings.

## Fix

- Sim day preparation is shared for the Chicago date and published generation.
  Source refresh and any required publication finish before inference.
- Unchanged live source tables retain their bundle ID and publication timestamp.
  Genuine roster, depth, injury and QB-default changes still invalidate reviews.
- Final, review, lock confirmation and rerun deduplication share semantic input
  identity. Dictionary order, player grid order, integer/float JSON formatting,
  weather labels and capture metadata cannot cause false invalidations.
- Actual QB choices, player/team/status/tier/share values, weather model values
  and comparison lines remain binding. Reviews name changed fields and show
  both complete bundle IDs and both input fingerprints.
- Review uses the automatic weather captured by the simulation, not an
  independently fetched API-process startup forecast. Explicit saved manual
  weather still wins; a new simulation can fetch new automatic weather.
- Today lists per-game rerun reasons. Saved overrides are not cleaned up by
  Final or review, and old publications, grades and snapshots are not rewritten.

## Verification and rollout

156 regression tests passed, including the real Final snapshot writer followed
immediately by both review guards with inference/source/market dependencies
isolated. Tests separately cover named genuine changes, semantic formatting,
shared preparation ordering and no-op versus changed-source publication.
Admin startup and the unauthenticated preview were checked.

This is a code change, not a production hot patch. Publish it before rerunning
stale Finals. Then only games whose retained Final genuinely differs from the
current bundle/inputs need rerunning; matching Finals can be reviewed normally.
No new production Final or official lock was executed during this investigation.
