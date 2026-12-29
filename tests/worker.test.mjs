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
  assert.equal(worker.extractTelegramPost("A plain draft"), "A plain draft");
  assert.equal(worker.extractTelegramPost(null), "");
});

test("HTML escaping protects user-controlled text", () => {
  assert.equal(worker.esc("<script a='b'>&"), "&lt;script a='b'&gt;&amp;");
  assert.equal(worker.esc(null), "");
});
