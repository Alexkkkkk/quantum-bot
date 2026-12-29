import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../worker.js", import.meta.url), "utf8");
const worker = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("mute duration parser supports seconds, minutes, hours and days", () => {
  assert.equal(worker.toSeconds("45"), 45);
  assert.equal(worker.toSeconds("30m"), 1800);
  assert.equal(worker.toSeconds("2h"), 7200);
  assert.equal(worker.toSeconds("1d"), 86400);
});

test("mute duration parser rejects invalid values and caps extreme durations", () => {
  assert.equal(worker.toSeconds("0m"), 600);
  assert.equal(worker.toSeconds("-5m"), 600);
  assert.equal(worker.toSeconds("not-a-duration"), 600);
  assert.equal(worker.toSeconds("999999999999999999d"), 600);
  assert.equal(worker.toSeconds("365d"), 30 * 86400);
});

test("command parser handles bot mentions and whitespace", () => {
  assert.deepEqual(worker.parseBotCommand("  /HeLp@quantum_ii_bot   now please "), {
    cmd: "/help",
    arg: "now please",
  });
  assert.deepEqual(worker.parseBotCommand("/campaign   launch update"), {
    cmd: "/campaign",
    arg: "launch update",
  });
  assert.equal(worker.parseBotCommand("hello"), null);
  assert.equal(worker.parseBotCommand("/bad-command"), null);
  assert.equal(worker.parseBotCommand(null), null);
});

test("campaign parser extracts only the Telegram section", () => {
  const draft = "TELEGRAM:\nLaunch update\nJoin the community\n\nX:\nShort post\nVIDEO:\nScene 1\nCTA:\nJoin";
  assert.equal(worker.extractTelegramPost(draft), "Launch update\nJoin the community");
  assert.equal(worker.extractTelegramPost("A plain draft"), "");
  assert.equal(worker.extractTelegramPost(null), "");
});

test("HTML escaping protects user-controlled text", () => {
  assert.equal(worker.esc("<script a='b'>&"), "&lt;script a='b'&gt;&amp;");
  assert.equal(worker.esc(null), "");
});

test("TON friendly address normalizes to its raw account address", () => {
  assert.equal(
    worker.normalizeTonAddress("EQCSAT3Nh1Rmo1zfw68hkb8TcR0gnxpyM5LW-oaKzuxtbZda"),
    "0:92013dcd875466a35cdfc3af2191bf13711d209f1a723392d6fa868aceec6d6d",
  );
});

test("DeDust trade direction is determined from the QC asset side", () => {
  const qc = "EQCSAT3Nh1Rmo1zfw68hkb8TcR0gnxpyM5LW-oaKzuxtbZda";
  assert.equal(worker.qcTradeSide({ asset_in: "native", asset_out: { address: qc } }), "buy");
  assert.equal(worker.qcTradeSide({ asset_in: { address: qc }, asset_out: "native" }), "sell");
  assert.equal(worker.qcTradeSide({ asset_in: "native", asset_out: "native" }), null);
});

test("DeDust amounts are converted from base units without floating point loss", () => {
  assert.equal(worker.qcFormatAmount("1500000000"), "1.5");
  assert.equal(worker.qcFormatAmount("1234567890"), "1.234");
  assert.equal(worker.qcFormatAmount("0"), "0");
  assert.equal(worker.qcFormatAmount(null), null);
});

test("trade identifiers and timestamps tolerate supported API representations", () => {
  assert.equal(worker.qcTradeId({ lt: 12345 }), "12345");
  assert.equal(worker.qcTradeId({ hash: "abc" }), "abc");
  assert.equal(worker.qcTradeTimestamp({ timestamp: 1700000000 }), 1700000000000);
  assert.equal(worker.qcTradeTimestamp({ created_at: "not-a-date" }), null);
});

test("AI runner uses the current primary model and extracts text responses", async () => {
  const calls = [];
  const env = { AI: { run: async (model, input) => {
    calls.push({ model, input });
    return { response: "  model response  " };
  } } };
  assert.equal(await worker.aiRun(env, "system", "prompt", 120), "model response");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "@cf/google/gemma-4-26b-a4b-it");
  assert.equal(calls[0].input.max_tokens, 120);
});

test("AI runner falls back only for a retired or unavailable model", async () => {
  const calls = [];
  const env = { AI: { run: async (model) => {
    calls.push(model);
    if (calls.length === 1) throw new Error("HTTP 410 model deprecated (5028)");
    return { choices: [{ message: { content: "fallback response" } }] };
  } } };
  assert.equal(await worker.aiRun(env, "system", "prompt"), "fallback response");
  assert.deepEqual(calls, ["@cf/google/gemma-4-26b-a4b-it", "@cf/qwen/qwen3.8-27b"]);
});

test("AI runner does not spend on a fallback after transient primary errors", async () => {
  const calls = [];
  const env = { AI: { run: async (model) => {
    calls.push(model);
    throw new Error("temporary network timeout");
  } } };
  assert.equal(await worker.aiRun(env, "system", "prompt"), null);
  assert.deepEqual(calls, ["@cf/google/gemma-4-26b-a4b-it"]);
});
