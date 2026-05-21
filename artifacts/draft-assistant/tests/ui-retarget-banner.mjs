// UI test plan for the LiveAdvisorPanel "Re-targeted" banner.
//
// Executed via the Replit testing skill (Playwright-based runTest subagent).
// To re-run, in a code_execution shell:
//
//   const { testPlan, relevantTechnicalDocumentation } =
//     await import("./artifacts/draft-assistant/tests/ui-retarget-banner.mjs");
//   await runTest({ testPlan, relevantTechnicalDocumentation });
//
// What this proves:
//   - banner-retargeted appears when the advisor returns retargeted=true.
//   - It names the new committedTarget ("Re-targeted to N-N-N-N").
//   - btn-accept-retarget commits the new target and dismisses the banner.
//
// Flow chosen (verified against /api/draft/live-advisor):
//   - Empty draft → server commits "3-5-7-3" → UI auto-locks it.
//   - 1 TE pick with tb="3-5-7-3" → committedTarget="3-5-8-2", retargeted=true.
//   - Accept → tb="3-5-8-2" → committedTarget="3-5-8-2", retargeted=false → banner dismissed.

export const testPlan = `
    Verify the "Re-targeted" banner appears, names the new target, and is
    dismissed when the user clicks OK.

    Background (verified by direct API calls):
      - Start with empty picks → server commits target "3-5-7-3"; UI auto-locks
        targetBuild="3-5-7-3".
      - After 1 TE pick with targetBuild="3-5-7-3" → server returns
        committedTarget="3-5-8-2", retargeted=true. UI shows banner.
      - After clicking OK (sets targetBuild="3-5-8-2"), the next request returns
        committedTarget="3-5-8-2", retargeted=false → banner dismisses, target
        is locked at the new build.

    Allow ~2-3 seconds after each click for the advisor request and React
    re-render. The banner persists until the user clicks OK, so verify it
    BEFORE clicking anything else.

    Steps:
    1. [New Context] Create a new browser context (fresh localStorage).
    2. [Browser] Navigate to "/" and wait for the page to load.
    3. [Browser] Click the "Start New Draft" button (a yellow button labeled
       "Start New Draft"). Ignore any "Past Drafts" section.
    4. [Browser] Wait ~3 seconds for the draft view to mount AND for the
       advisor to respond and auto-lock the initial target.
    5. [Verify]
       - Position pick buttons exist: data-testids
         "btn-pick-QB","btn-pick-RB","btn-pick-WR","btn-pick-TE".
       - data-testid="btn-unlock-target" is present (initial target auto-locked).
       - data-testid="banner-retargeted" is NOT present.
    6. [Browser] Click data-testid="btn-pick-TE" (round 1 → TE).
    7. [Browser] Wait ~3 seconds for the advisor to respond. DO NOT click
       anything else. Take a screenshot.
    8. [Verify] (Run ALL of these checks BEFORE the next click.)
       - data-testid="banner-retargeted" IS present and visible.
       - The banner's visible text contains the substring "Re-targeted to "
         followed by a build of the form "N-N-N-N" (four hyphen-separated
         integers). Capture this build string as NEW_TARGET.
       - NEW_TARGET matches the regex /^\\d+-\\d+-\\d+-\\d+$/.
       - data-testid="btn-accept-retarget" is present inside the same banner.
    9. [Browser] Click data-testid="btn-accept-retarget".
    10. [Browser] Wait ~3 seconds for the next advisor response.
    11. [Verify]
        - data-testid="banner-retargeted" is NO LONGER present.
        - data-testid="btn-unlock-target" is present and the visible text near
          it contains NEW_TARGET (the target is now locked at the build that
          was named in the banner). Look for "Target locked" text + NEW_TARGET.

    If step 8 fails (banner not visible), capture and report any text matching
    /Re-targeted|Target locked/i so we can diagnose timing.
`;

export const relevantTechnicalDocumentation = `
    Artifact: artifacts/draft-assistant (web), preview "/". No auth required.

    Backend POST /api/draft/live-advisor (artifacts/api-server) returns
    { committedTarget: string|null, retargeted: boolean, ... }.

    Direct API checks (all confirmed):
      - picks=[], cr=1 → committedTarget="3-5-7-3", retargeted=false.
      - picks=[{TE,1}], cr=2, targetBuild="3-5-7-3" → committedTarget="3-5-8-2", retargeted=true.
      - picks=[{TE,1}], cr=2, targetBuild="3-5-8-2" → committedTarget="3-5-8-2", retargeted=false.

    UI (artifacts/draft-assistant/src/components/draft/LiveAdvisorPanel.tsx):
      - Banner (~lines 693-710): renders when data.retargeted && data.committedTarget.
        Visible text "Re-targeted to {committedTarget}".
        OK button: data-testid="btn-accept-retarget" calls setTargetBuild(committedTarget).
      - Target-locked indicator (~lines 677-689): renders when
        targetBuild && data.committedTarget === targetBuild && !data.retargeted.
        Includes "Target locked: {targetBuild}" and data-testid="btn-unlock-target".
      - Auto-commit (one-shot, ~lines 570-578): on first response with a
        committedTarget while targetBuild is null, sets targetBuild to it.
      - retargeted=true effect (~lines 581-586): resets one-shot guards; does
        NOT change targetBuild. Banner persists until OK is clicked.

    Pick buttons (artifacts/draft-assistant/src/components/draft/AddPickAction.tsx):
      data-testid="btn-pick-QB" / "btn-pick-RB" / "btn-pick-WR" / "btn-pick-TE".

    State is per-browser localStorage; fresh contexts start clean.
`;
