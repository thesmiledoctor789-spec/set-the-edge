import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedOrigins, isOriginAllowed } from "../src/middlewares/corsPolicy";
import { rateLimit } from "../src/middlewares/rateLimit";

test("CORS allows the production site and this app's Replit domains only", () => {
  const env = { NODE_ENV: "production", REPLIT_DOMAINS: "app.replit.app, draftiqu.com" } as NodeJS.ProcessEnv;
  assert.equal(isOriginAllowed("https://draftiqu.com", env), true);
  assert.equal(isOriginAllowed("https://www.draftiqu.com", env), true);
  assert.equal(isOriginAllowed("https://app.replit.app", env), true);
  assert.equal(isOriginAllowed("https://evil.example", env), false);
  assert.equal(isOriginAllowed("https://draftiqu.com.evil.example", env), false);
  assert.equal(isOriginAllowed("http://localhost:5173", env), false);
  assert.equal(isOriginAllowed(undefined, env), true);
});

test("CORS allows localhost outside production and extra configured origins", () => {
  assert.equal(isOriginAllowed("http://localhost:5173", { NODE_ENV: "development" } as NodeJS.ProcessEnv), true);
  const env = { NODE_ENV: "production", CORS_ALLOWED_ORIGINS: "https://staging.draftiqu.com/" } as NodeJS.ProcessEnv;
  assert.equal(allowedOrigins(env).has("https://staging.draftiqu.com"), true);
  assert.equal(isOriginAllowed("https://staging.draftiqu.com", env), true);
});

function fakeResponse() {
  const headers: Record<string, string> = {};
  return {
    headers,
    statusCode: 200,
    body: undefined as unknown,
    setHeader(name: string, value: string) { headers[name] = value; },
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
}

test("rate limiter blocks after the limit and recovers after the window", () => {
  let time = 0;
  const limiter = rateLimit({ name: "t", windowMs: 1000, max: 2, now: () => time });
  const req = { ip: "203.0.113.5", method: "POST", path: "/x" } as never;
  let passed = 0;
  for (let i = 0; i < 3; i += 1) {
    const res = fakeResponse();
    limiter(req, res as never, () => { passed += 1; });
    if (i === 2) {
      assert.equal(res.statusCode, 429);
      assert.equal(res.headers["Retry-After"], "1");
    }
  }
  assert.equal(passed, 2);
  time = 1001;
  limiter(req, fakeResponse() as never, () => { passed += 1; });
  assert.equal(passed, 3);
});

test("rate limiter counts callers separately and honors skip", () => {
  const limiter = rateLimit({ name: "t2", windowMs: 1000, max: 1, skip: r => r.method === "GET" });
  let passed = 0;
  const next = () => { passed += 1; };
  limiter({ ip: "a", method: "POST" } as never, fakeResponse() as never, next);
  limiter({ ip: "b", method: "POST" } as never, fakeResponse() as never, next);
  limiter({ ip: "a", method: "GET" } as never, fakeResponse() as never, next);
  limiter({ ip: "a", method: "GET" } as never, fakeResponse() as never, next);
  assert.equal(passed, 4);
});
