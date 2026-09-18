import assert from "node:assert/strict";
import test from "node:test";

import {
  LAUNCH_HTML,
  LAUNCH_SUBJECT,
} from "../src/lib/email/launchNewsletter";

test("newsletter prefill presents DraftIQu as a released product", () => {
  const newsletter = `${LAUNCH_SUBJECT}\n${LAUNCH_HTML}`;

  assert.doesNotMatch(newsletter, /\bbeta\b/i);
  assert.doesNotMatch(newsletter, /\bearly access\b/i);
  assert.doesNotMatch(newsletter, /\bbefore launch\b/i);
});