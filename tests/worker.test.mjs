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
  assert.equal(worker.parseBotCommand("/bad-command"), null);
  assert.equal(worker.parseBotCommand("/help@some_other_bot"), null);
  assert.deepEqual(worker.parseBotCommand("/help@QUANTUM_II_BOT"), { cmd: "/help", arg: "" });
  assert.equal(worker.parseBotCommand("hello"), null);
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

test("AI runner falls back when Workers AI returns a structured unavailable-model error", async () => {
  const calls = [];
  const env = { AI: { run: async (model) => {
    calls.push(model);
    if (calls.length === 1) return { success: false, errors: [{ code: 5028, message: "Model deprecated" }] };
    return { response: "fallback from structured error" };
  } } };
  assert.equal(await worker.aiRun(env, "system", "prompt"), "fallback from structured error");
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


function mockState(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    async get(key) { return values.has(key) ? values.get(key) : null; },
    async put(key, value) { values.set(key, String(value)); },
    async delete(key) { values.delete(key); },
  };
}

async function withTelegramMock(handler, run) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(options.body || "{}");
    calls.push({ method, payload });
    const result = await handler(method, payload);
    return { json: async () => result };
  };
  try { await run(calls); } finally { globalThis.fetch = originalFetch; }
}

test("marketing commands include non-investment and token-status safeguards", async () => {
  const state = mockState();
  const prompts = [];
  await withTelegramMock(async (method) => {
    if (method === "getChatMember") return { ok: true, result: { status: "administrator" } };
    return { ok: true, result: { message_id: 1 } };
  }, async () => {
    const env = {
      TELEGRAM_BOT_TOKEN: "test",
      STATE: state,
      AI: { run: async (_model, input) => {
        prompts.push(input.messages[0].content);
        return { response: "TELEGRAM:\nCommunity update\n\nX:\nUpdate\nVIDEO:\nScene\nCTA:\nJoin" };
      } },
    };
    for (const command of ["/promo QUANCORE update", "/campaign QUANCORE update"]) {
      await worker.handleMessage(env, {
        chat: { id: -1005, type: "supergroup" },
        from: { id: 40, first_name: "Admin" },
        text: command,
        message_id: 100,
      });
    }
  });
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) {
    assert.match(prompt, /Не обещай доходность/);
    assert.match(prompt, /Не призывай покупать/);
  }
  assert.match(prompts[1], /статус ликвидности.*\/token/);
});

test("AI moderation checks short non-empty messages", async () => {
  const state = mockState();
  const aiCalls = [];
  await withTelegramMock(async (method) => {
    if (method === "getChatMember") return { ok: true, result: { status: "member" } };
    if (method === "deleteMessage") return { ok: true, result: true };
    if (method === "restrictChatMember") return { ok: true, result: true };
    return { ok: true, result: { message_id: 1 } };
  }, async (calls) => {
    const env = {
      TELEGRAM_BOT_TOKEN: "test",
      STATE: state,
      AI: { run: async (_model, input) => {
        aiCalls.push(input.messages[1].content);
        return { response: JSON.stringify({ verdict: "spam", reason: "реклама" }) };
      } },
    };
    await worker.handleMessage(env, {
      chat: { id: -1004, type: "supergroup" },
      from: { id: 30, first_name: "Member" },
      text: "buy?",
      message_id: 99,
    });
    assert.equal(aiCalls.length, 1);
    assert.match(aiCalls[0], /buy\?/);
    assert.ok(calls.some(c => c.method === "deleteMessage" && c.payload.message_id === 99));
    assert.equal(await state.get("warn:-1004:30"), "1");
  });
});

test("failed mute does not claim success or increment warnings", async () => {
  const state = mockState();
  await withTelegramMock(async (method) => {
    if (method === "getChatMember") return { ok: true, result: { status: "administrator" } };
    if (method === "restrictChatMember") return { ok: false, description: "not enough rights" };
    return { ok: true, result: { message_id: 1 } };
  }, async (calls) => {
    const env = { TELEGRAM_BOT_TOKEN: "test", STATE: state };
    await worker.handleMessage(env, {
      chat: { id: -1001, type: "supergroup" },
      from: { id: 10, first_name: "Admin" },
      text: "/mute 30m",
      reply_to_message: { message_id: 7, from: { id: 20, first_name: "Member" } },
    });
    assert.equal(await state.get("warn:-1001:20"), null);
    const notices = calls.filter(c => c.method === "sendMessage").map(c => c.payload.text).join("\\n");
    assert.match(notices, /Не удалось выдать мут/);
    assert.doesNotMatch(notices, /в муте/);
  });
});

test("failed unmute preserves warning state", async () => {
  const state = mockState({ "warn:-1002:20": "2" });
  await withTelegramMock(async (method) => {
    if (method === "getChatMember") return { ok: true, result: { status: "administrator" } };
    if (method === "restrictChatMember") return { ok: false, description: "not enough rights" };
    return { ok: true, result: { message_id: 1 } };
  }, async (calls) => {
    const env = { TELEGRAM_BOT_TOKEN: "test", STATE: state };
    await worker.handleMessage(env, {
      chat: { id: -1002, type: "supergroup" },
      from: { id: 10, first_name: "Admin" },
      text: "/unmute",
      reply_to_message: { message_id: 7, from: { id: 20, first_name: "Member" } },
    });
    assert.equal(await state.get("warn:-1002:20"), "2");
    const notice = calls.find(c => c.method === "sendMessage").payload.text;
    assert.match(notice, /Не удалось снять мут/);
  });
});

test("failed description update does not persist a false success", async () => {
  const state = mockState();
  await withTelegramMock(async (method) => {
    if (method === "getChatMember") return { ok: true, result: { status: "administrator" } };
    if (method === "setChatDescription") return { ok: false, description: "not enough rights" };
    return { ok: true, result: { message_id: 1 } };
  }, async (calls) => {
    const env = { TELEGRAM_BOT_TOKEN: "test", STATE: state };
    await worker.handleMessage(env, {
      chat: { id: -1003, type: "supergroup" },
      from: { id: 10, first_name: "Admin" },
      text: "/desc Новое описание",
    });
    assert.equal(await state.get("desc:-1003"), null);
    const notice = calls.find(c => c.method === "sendMessage").payload.text;
    assert.match(notice, /Не удалось изменить описание/);
  });
});


test("AI layer system prompt separates instructions with a real newline", async () => {
  let systemPrompt = "";
  const env = { AI: { run: async (_model, input) => {
    systemPrompt = input.messages[0].content;
    return { response: "ok" };
  } } };
  assert.equal(await worker.runAiLayer(env, "support", "test prompt"), "ok");
  assert.match(systemPrompt, /Не выдавай себя за сотрудника проекта\.\nОтвечай по-русски/);
  assert.doesNotMatch(systemPrompt, /\\nОтвечай по-русски/);
});
