import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { skipChannelMessage } from "../../../../agent/lib/ambient/filter.ts";
import { runGraderSelfTest } from "../../../../evals/grader.mjs";

const goal = { wakeWhen: "A review result needs action" };

function withProviderKey(t, value) {
  const previous = process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previous;
  });
  if (value === undefined) delete process.env.DEEPSEEK_API_KEY;
  else process.env.DEEPSEEK_API_KEY = value;
  return t.mock.method(globalThis, "fetch", async () => new Response("offline fixture", { status: 401 }));
}

test("ambient filtering skips blank messages and direct mentions without calling the provider", async (t) => {
  const fetch = withProviderKey(t, "fixture-key");
  assert.equal(await skipChannelMessage(" \n ", goal), true);
  assert.equal(await skipChannelMessage("  <@UALICE123> can you check this?", goal), true);
  assert.equal(fetch.mock.callCount(), 0);
});

test("unconfigured ambient filtering passes a relevant message through to the agent", async (t) => {
  const fetch = withProviderKey(t, undefined);
  assert.equal(await skipChannelMessage("Review failed on the denied path", goal), false);
  assert.equal(fetch.mock.callCount(), 0);
});

test("the Claude Tag grader accepts reference answers and rejects both broken baselines", () => {
  const fixture = new URL("../../../../evals/cases/claude-tag-deepseek.json", import.meta.url);
  const cases = JSON.parse(readFileSync(fixture, "utf8"));
  const receipt = runGraderSelfTest(cases);
  assert.ok(receipt.totalCases > 0);
  assert.equal(receipt.ok, true, JSON.stringify(receipt));
});
