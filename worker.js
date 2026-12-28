// QUANTUM — Telegram-бот-администратор чата.
// Cloudflare Worker (webhook + cron), состояние в KV.

const RULES = `📜 ПРАВИЛА ЧАТА

1. Только по теме чата.
2. Без рекламы, ссылок и @username.
3. Без мата и оскорблений.
4. Без флуда, капса и стикер-спама.
5. Реклама — только по согласованию с админами.
6. Нарушение: предупреждение → мут → бан.

Новички могут сразу общаться. Антиспам и модерация работают автоматически.
Команды: /rules /help /id /ref /top /ask /digest /promo /token /qcalerts_on /qcalerts_off`;

const DEFAULT_DESC =
  "Чат для общения. Правила — в закреплённом сообщении. " +
  "Антиспам включён. Вопросы админам — через /help.";

const BAD_WORDS = ["хуй", "хуе", "пизд", "ебал", "ебат", "ебан", "бляд", "сука", "нахуй", "мудак", "долбоеб"];
const LINK_RE = /(https?:\/\/|www\.|t\.me\/|@[A-Za-z0-9_]{4,})/i;
const FLOOD_LIMIT = 6, FLOOD_WINDOW = 10;
const WARN_MUTE = [600, 3600];

const BOT_USERNAME = "quantum_ii_bot";
const AI_MODEL = "@cf/meta/llama-3.1-8b-instruct";
const QC_TOKEN = "EQCSAT3Nh1Rmo1zfw68hkb8TcR0gnxpyM5LW-oaKzuxtbZda";
const QC_LAUNCH = "https://tonraffles.app/jetton/fairlaunch/QC";
const AI_CHECK_MINLEN = 40, AI_CHECKS_PER_MIN = 20, LOG_MAX = 50;

const MUTED = {
  can_send_messages: false, can_send_audios: false, can_send_documents: false,
  can_send_photos: false, can_send_videos: false, can_send_video_notes: false,
  can_send_voice_notes: false, can_send_polls: false, can_send_other_messages: false,
  can_add_web_page_previews: false, can_invite_users: false, can_pin_messages: false,
  can_change_info: false, can_manage_topics: false,
};
const FREE = {
  ...MUTED, can_send_messages: true, can_send_audios: true, can_send_documents: true,
  can_send_photos: true, can_send_videos: true, can_send_video_notes: true,
  can_send_voice_notes: true, can_send_polls: true, can_send_other_messages: true,
  can_add_web_page_previews: true, can_invite_users: true,
};

async function tg(env, method, payload) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload || {}),
    });
    const j = await r.json();
    if (!j.ok) { console.log("TG ERR", method, j.description); return null; }
    return j.result;
  } catch (e) { console.log("TG EXC", method, e && e.message); return null; }
}

async function kvGet(env, key) {
  const v = await env.STATE.get(key);
  if (v === null) return null;
  try { return JSON.parse(v); } catch { return v; }
}
async function kvPut(env, key, value, ttl) {
  await env.STATE.put(key, JSON.stringify(value), ttl ? { expirationTtl: ttl } : undefined);
}

const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mention = (u) => `<a href="tg://user?id=${u.id}">${esc(u.first_name || "участник")}</a>`;

async function isAdmin(env, chatId, userId) {
  const key = `admin:${chatId}:${userId}`;
  const cached = await env.STATE.get(key);
  if (cached === "1") return true;
  if (cached === "0") return false;
  const m = await tg(env, "getChatMember", { chat_id: chatId, user_id: userId });
  const ok = !!(m && (m.status === "administrator" || m.status === "creator"));
  await env.STATE.put(key, ok ? "1" : "0", { expirationTtl: 120 });
  return ok;
}

async function punish(env, chatId, user, reason) {
  const key = `warn:${chatId}:${user.id}`;
  const n = Number((await kvGet(env, key)) || 0) + 1;
  await env.STATE.put(key, String(n));
  if (n <= WARN_MUTE.length) {
    await tg(env, "restrictChatMember", {
      chat_id: chatId, user_id: user.id, permissions: MUTED,
      until_date: Math.floor(Date.now() / 1000) + WARN_MUTE[n - 1],
    });
    await tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `⚠️ ${mention(user)}, предупреждение ${n}/${WARN_MUTE.length}: ${reason}. Мут ${Math.round(WARN_MUTE[n - 1] / 60)} мин.`,
    });
  } else {
    await tg(env, "banChatMember", { chat_id: chatId, user_id: user.id });
    await tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `🚫 ${mention(user)} забанен: лимит предупреждений исчерпан.`,
    });
  }
}

async function onJoin(env, chatId, user, referrer) {
  if (!user || user.is_bot) return;
  if (referrer && Number(referrer) !== user.id &&
      !(await env.STATE.get(`refclaim:${chatId}:${user.id}`))) {
    const refs = (await kvGet(env, `refs:${chatId}`)) || {};
    refs[referrer] = (Number(refs[referrer]) || 0) + 1;
    await kvPut(env, `refs:${chatId}`, refs);
    await env.STATE.put(`refclaim:${chatId}:${user.id}`, String(referrer));
    await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML",
      text: `🎁 +1 балл: ${mention(user)} присоединился по приглашению участника id${referrer}. Всего: ${refs[referrer]}.` });
  }
  await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML",
    text: `👋 ${mention(user)}, добро пожаловать! Вы можете сразу общаться.\n\n${RULES}`,
    reply_markup: { inline_keyboard: [[{ text: "📨 Позвать друга", switch_inline_query: "Залетай в наш чат — живо, весело и с AI-админом! " }]] } });
}

async function setupChat(env, chatId, byId) {
  const rep = [];
  const desc = (await kvGet(env, `desc:${chatId}`)) || DEFAULT_DESC;
  if (await tg(env, "setChatDescription", { chat_id: chatId, description: desc.slice(0, 255) })) rep.push("описание чата");
  const perm = {
    can_send_messages: true, can_send_audios: true, can_send_documents: true, can_send_photos: true,
    can_send_videos: true, can_send_video_notes: true, can_send_voice_notes: true, can_send_polls: true,
    can_send_other_messages: true, can_add_web_page_previews: true, can_invite_users: true,
    can_pin_messages: false, can_change_info: false, can_manage_topics: false,
  };
  if (await tg(env, "setChatPermissions", { chat_id: chatId, permissions: perm, use_independent_chat_permissions: true })) rep.push("права участников");
  await tg(env, "setChatMenuButton", { chat_id: chatId, menu_button: { type: "commands" } });
  const old = await kvGet(env, `rules_msg:${chatId}`);
  if (old) await tg(env, "deleteMessage", { chat_id: chatId, message_id: old });
  const r = await tg(env, "sendMessage", { chat_id: chatId, text: RULES });
  if (r) {
    await tg(env, "pinChatMessage", { chat_id: chatId, message_id: r.message_id, disable_notification: true });
    await env.STATE.put(`rules_msg:${chatId}`, String(r.message_id));
    rep.push("правила в закрепе");
  }
  if (byId) {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: "✅ QUANTUM навёл порядок: " + rep.join(", ") + ".\n" +
        "Дальше я сам: антиспам (ссылки, мат, флуд), команды /rules /ref /top /warn /mute /ban.\n" +
        "Админам: /setup (применить снова), /desc текст (описание), /title текст (название).",
    });
  }
}

async function personalLink(env, chatId, userId) {
  const map = (await kvGet(env, `links:${chatId}`)) || {};
  for (const [url, owner] of Object.entries(map)) if (Number(owner) === userId) return url;
  const r = await tg(env, "createChatInviteLink", { chat_id: chatId, name: `ref${userId}`.slice(0, 32) });
  if (!r) return null;
  map[r.invite_link] = userId;
  await kvPut(env, `links:${chatId}`, map);
  return r.invite_link;
}

function toSeconds(s, def = 600) {
  const m = /^(\d+)([mhd]?)$/.exec((s || "").trim());
  if (!m) return def;
  return Number(m[1]) * ({ "": 1, m: 60, h: 3600, d: 86400 }[m[2]]);
}

// ---------- AI LAYER (Cloudflare Workers AI) ----------

async function aiRun(env, system, prompt) {
  try {
    const r = await env.AI.run(AI_MODEL, {
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      max_tokens: 300,
      temperature: 0.3,
    });
    const out = r && (r.response || r.result);
    return out ? String(out).trim() : null;
  } catch (e) { console.log("AI ERR", e && e.message); return null; }
}

async function aiEnabled(env, chatId) { return (await kvGet(env, `ai:${chatId}`)) !== false; }

async function aiModerate(env, chatId, user, text, msg) {
  if (!(await aiEnabled(env, chatId))) return;
  const minute = Math.floor(Date.now() / 60000);
  const mk = `airate:${chatId}:${minute}`;
  const cnt = Number((await kvGet(env, mk)) || 0);
  if (cnt >= AI_CHECKS_PER_MIN) return;
  await kvPut(env, mk, cnt + 1, 120);
  const out = await aiRun(env,
    'Ты модератор русскоязычного Telegram-чата. Оцени сообщение. Ответь ТОЛЬКО валидный JSON вида {"verdict":"ok","reason":"..."}. verdict: "ok" — нормальное общение; "spam" — реклама, ссылки, просьбы подписаться, мошенничество; "toxic" — оскорбления, травля, нецензурная брань. Грубоватое, но обычное общение — ok. reason — максимум 5 слов по-русски.',
    `Сообщение: "${text.slice(0, 600)}"`);
  if (!out) return;
  const m = /\{[\s\S]*\}/.exec(out);
  if (!m) return;
  let v;
  try { v = JSON.parse(m[0]); } catch { return; }
  if (v && (v.verdict === "spam" || v.verdict === "toxic")) {
    await tg(env, "deleteMessage", { chat_id: chatId, message_id: msg.message_id });
    await punish(env, chatId, user, `🤖 AI: ${v.reason || (v.verdict === "spam" ? "спам" : "токсичность")}`);
  }
}

async function allowAiRequest(env, chatId, userId, limit = 5) {
  const minute = Math.floor(Date.now() / 60000);
  const key = `aiuser:${chatId}:${userId}:${minute}`;
  const count = Number((await kvGet(env, key)) || 0);
  if (count >= limit) return false;
  await kvPut(env, key, count + 1, 120);
  return true;
}

async function aiAnswer(env, chatId, user, question, replyTo) {
  if (!(await allowAiRequest(env, chatId, user.id))) {
    await tg(env, "sendMessage", { chat_id: chatId, text: "⏳ Слишком много AI-запросов. Попробуйте через минуту." });
    return;
  }
  await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
  const ans = await aiRun(env,
    "Ты QUANTUM — дружелюбный бот-администратор русскоязычного Telegram-чата. Отвечай кратко (до 4 предложений), по-русски, без markdown и без HTML-тегов. Правила чата:\n" + RULES,
    String(question).slice(0, 800));
  if (ans) {
    await tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML", text: `🤖 ${esc(ans)}`,
      ...(replyTo ? { reply_to_message_id: replyTo } : {}),
    });
  } else {
    await tg(env, "sendMessage", { chat_id: chatId, text: "🤖 AI сейчас недоступен, попробуйте позже." });
  }
}

async function handleMessage(env, msg) {
  const chatId = msg.chat.id, user = msg.from;
  const text = msg.text || msg.caption || "";
  if (!user) return;
  if (msg.chat.type === "private") {
    await tg(env, "sendMessage", { chat_id: chatId, text: text.startsWith("/start")
      ? "Привет! Я QUANTUM — бот-администратор чата.\n\n1. Добавьте меня в группу.\n2. Сделайте администратором.\nВсё остальное я настрою сам: правила в закрепе, описание, права, антиспам, /ref и /top."
      : "Добавьте меня в группу и выдайте права администратора — дальше я всё настрою сам." });
    return;
  }
  if (text.startsWith("/")) {
    const [head, ...rest] = text.split(" ");
    const cmd = head.split("@")[0].toLowerCase();
    const arg = rest.join(" ").trim();
    if (cmd === "/id") { await tg(env, "sendMessage", { chat_id: chatId, text: `chat_id: ${chatId}\nuser_id: ${user.id}` }); return; }
    if (cmd === "/rules") { await tg(env, "sendMessage", { chat_id: chatId, text: RULES }); return; }
    if (cmd === "/help") {
      await tg(env, "sendMessage", { chat_id: chatId, text:
        "Команды: /rules — правила, /id — ID чата и пользователя, /ref — личная ссылка для конкурса, /top — таблица лидеров.\n" +
        "AI: /ask вопрос — спросить бота, /digest — сводка обсуждения; упомяните @quantum_ii_bot или ответьте реплаем на сообщение бота — AI ответит.\n" +
        "Админам: /setup, /desc текст, /title текст, /warn /mute 30m /ban /unmute /del (реплаем), /aion /aioff — AI-модерация, /qcalerts_on /qcalerts_off — уведомления о покупках $QC." });
      return;
    }
    if (cmd === "/ref") {
      const link = await personalLink(env, chatId, user.id);
      if (link) {
        const refs = (await kvGet(env, `refs:${chatId}`)) || {};
        const n = refs[user.id] || 0;
        await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML",
          text: `🔗 ${mention(user)}, ваша личная ссылка:\n${esc(link)}\n\n🎯 Приглашено: ${n}. Призы: 3 — закреп-приветствие, 5 — VIP-статус, 10 — приз от админов!\nТаблица лидеров — /top`,
          reply_markup: { inline_keyboard: [[{ text: "📨 Позвать друга", switch_inline_query: "Залетай в наш чат — живо, весело и с AI-админом! " }]] } });
      } else {
        await tg(env, "sendMessage", { chat_id: chatId, text: "Не смог создать ссылку: нужно право «Приглашать участников» у бота." });
      }
      return;
    }
    if (cmd === "/top") {
      const refs = (await kvGet(env, `refs:${chatId}`)) || {};
      const rows = Object.entries(refs).sort((a, b) => b[1] - a[1]).slice(0, 10);
      const medals = ["🥇", "🥈", "🥉"];
      await tg(env, "sendMessage", { chat_id: chatId, text: rows.length
        ? "🏆 ЛИДЕРЫ КОНКУРСА\n" + rows.map(([u, c], i) => `${medals[i] || `${i + 1}.`} id${u} — ${c} 🎯`).join("\n") + "\n\nПризы на рубежах 3/5/10 приглашённых. Ссылка — /ref"
        : "🔥 Конкурс открыт! /ref выдаёт личную ссылку: за каждого друга — балл, топ-3 получают призы!" });
      return;
    }
    if (cmd === "/ask") {
      if (!arg) { await tg(env, "sendMessage", { chat_id: chatId, text: "Напишите вопрос: /ask как перевести время?" }); return; }
      await aiAnswer(env, chatId, user, arg, msg.message_id);
      return;
    }
    if (cmd === "/digest") {
      if (!(await allowAiRequest(env, chatId, user.id))) { await tg(env, "sendMessage", { chat_id: chatId, text: "⏳ Слишком много AI-запросов. Попробуйте через минуту." }); return; }
      const log = (await kvGet(env, `log:${chatId}`)) || [];
      if (log.length < 3) { await tg(env, "sendMessage", { chat_id: chatId, text: "Пока слишком тихо для сводки." }); return; }
      await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
      const transcript = log.map((m) => `${m.u}: ${m.t}`).join("\n").slice(-4000);
      const sum = await aiRun(env, "Сделай краткую сводку о чём сейчас говорят в чате: 3–5 пунктов, по-русски, без markdown.", transcript);
      await tg(env, "sendMessage", { chat_id: chatId, text: sum ? "🧠 Сводка обсуждения:\n" + sum : "🤖 AI сейчас недоступен, попробуйте позже." });
      return;
    }
    if (cmd === "/promo") {
      if (!(await isAdmin(env, chatId, user.id))) { await tg(env, "sendMessage", { chat_id: chatId, text: "Только для администраторов." }); return; }
      if (!(await allowAiRequest(env, chatId, user.id))) { await tg(env, "sendMessage", { chat_id: chatId, text: "⏳ Слишком много AI-запросов. Попробуйте через минуту." }); return; }
      await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
      const post = await aiRun(env,
        'Напиши энергичный промо-пост для Telegram-чата' + (arg ? ' по теме: "' + arg.slice(0, 200) + '"' : "") + '. До 400 знаков, по-русски, с эмодзи, с призывом позвать друзей по личной ссылке (/ref). Без markdown.',
        RULES);
      await tg(env, "sendMessage", { chat_id: chatId, text: post || "🔥 Залетай в чат! Позови друзей: /ref — личная ссылка, /top — лидеры конкурса." });
      return;
    }
    if (cmd === "/qcalerts_on" || cmd === "/qcalerts_off") {
      if (!(await isAdmin(env, chatId, user.id))) { await tg(env, "sendMessage", { chat_id: chatId, text: "Только для администраторов." }); return; }
      await qcAlerts(env, chatId, cmd === "/qcalerts_on");
      return;
    }
    if (cmd === "/token") {
      await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
      let supply = null, holders = null, pool = false;
      try {
        const j = await fetch("https://tonapi.io/v2/jettons/" + QC_TOKEN).then((r) => r.json());
        if (j && j.total_supply) supply = (BigInt(j.total_supply) / 1000000000n).toLocaleString("ru-RU");
      } catch (e) { console.log("QC ERR", e && e.message); }
      try {
        const h = await fetch("https://tonapi.io/v2/jettons/" + QC_TOKEN + "/holders?limit=1000").then((r) => r.json());
        if (h && h.total) holders = h.total;
        const ws = (h && h.jetton_wallets) || [];
        for (const w of ws) { const o = w.owner && w.owner.address || ""; if (o.startsWith("0:") && w.owner.is_wallet === false && o !== "0:fea834a62a58011da5ef9a1a32324cc9ba610fb64f4a79ed6733f9f4cb672b1d") { pool = true; break; } }
      } catch (e) { console.log("QC HOLDERS ERR", e && e.message); }
      await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML",
        text: "⚛️ <b>QUANCORE ($QC)</b> — токен нашего чата\n\n" +
          "🧪 Эмиссия: " + (supply || "данные временно недоступны") + " QC\n" +
          "👥 Холдеров: " + (holders || "данные временно недоступны") + "\n" +
          (pool
            ? "💧 Ликвидность: пул на DEX есть — токен можно торговать.\n"
            : "💧 Ликвидность: ⚠️ пул на DEX пока не развёрнут — токен нельзя купить/продать. Статус обновляется автоматически при появлении пула.\n") +
          "🚀 Fairlaunch: " + QC_LAUNCH + "\n" +
          "📅 Клейм токенов: с 13.07.2026\n" +
          "🪙 Токен: <code>" + QC_TOKEN + "</code>" });
      return;
    }
    if (cmd === "/aion" || cmd === "/aioff") {
      if (!(await isAdmin(env, chatId, user.id))) { await tg(env, "sendMessage", { chat_id: chatId, text: "Только для администраторов." }); return; }
      await kvPut(env, `ai:${chatId}`, cmd === "/aion");
      await tg(env, "sendMessage", { chat_id: chatId, text: cmd === "/aion"
        ? "🤖 AI-модерация включена: бот сам отлавливает спам и токсичность."
        : "🤖 AI-модерация выключена. Работают только базовые правила." });
      return;
    }
    if (["/setup", "/desc", "/title", "/warn", "/mute", "/ban", "/unmute", "/del"].includes(cmd)) {
      if (!(await isAdmin(env, chatId, user.id))) { await tg(env, "sendMessage", { chat_id: chatId, text: "Только для администраторов." }); return; }
      if (cmd === "/setup") { await setupChat(env, chatId, user.id); return; }
      if (cmd === "/desc") {
        await kvPut(env, `desc:${chatId}`, arg.slice(0, 255));
        await tg(env, "setChatDescription", { chat_id: chatId, description: arg.slice(0, 255) });
        await tg(env, "sendMessage", { chat_id: chatId, text: "Описание чата обновлено." });
        return;
      }
      if (cmd === "/title") {
        if (arg) { await tg(env, "setChatTitle", { chat_id: chatId, title: arg.slice(0, 128) }); await tg(env, "sendMessage", { chat_id: chatId, text: "Название чата обновлено." }); }
        return;
      }
      const target = msg.reply_to_message && msg.reply_to_message.from;
      if (!target) { await tg(env, "sendMessage", { chat_id: chatId, text: "Ответьте (реплаем) на сообщение нарушителя." }); return; }
      if (cmd === "/warn") await punish(env, chatId, target, "нарушение правил");
      else if (cmd === "/mute") {
        await tg(env, "restrictChatMember", { chat_id: chatId, user_id: target.id, permissions: MUTED, until_date: Math.floor(Date.now() / 1000) + toSeconds(arg) });
        await tg(env, "sendMessage", { chat_id: chatId, text: `🔇 ${target.first_name} в муте.` });
      } else if (cmd === "/unmute") {
        await tg(env, "restrictChatMember", { chat_id: chatId, user_id: target.id, permissions: FREE });
        await env.STATE.delete(`warn:${chatId}:${target.id}`);
        await tg(env, "sendMessage", { chat_id: chatId, text: `🔊 ${target.first_name} снова может писать.` });
      } else if (cmd === "/ban") {
        await tg(env, "banChatMember", { chat_id: chatId, user_id: target.id });
        await tg(env, "sendMessage", { chat_id: chatId, text: `🚫 ${target.first_name} забанен.` });
      } else if (cmd === "/del") {
        await tg(env, "deleteMessage", { chat_id: chatId, message_id: msg.reply_to_message.message_id });
      }
      return;
    }
    return;
  }
  if (user.is_bot || (await isAdmin(env, chatId, user.id))) return;
  const now = Date.now();
  const fk = `flood:${chatId}:${user.id}`;
  const hist = ((await kvGet(env, fk)) || []).filter((t) => now - t < FLOOD_WINDOW * 1000);
  hist.push(now);
  await kvPut(env, fk, hist, 120);
  if (hist.length > FLOOD_LIMIT) {
    await tg(env, "deleteMessage", { chat_id: chatId, message_id: msg.message_id });
    await kvPut(env, fk, [], 60);
    await punish(env, chatId, user, "флуд");
    return;
  }
  const low = text.toLowerCase();
  await env.STATE.put(`chat:${chatId}`, "1");
  const hasLink = LINK_RE.test(text);
  if (hasLink || BAD_WORDS.some((w) => low.includes(w))) {
    await tg(env, "deleteMessage", { chat_id: chatId, message_id: msg.message_id });
    await punish(env, chatId, user, hasLink ? "ссылки/реклама" : "мат");
    return;
  }
  const replied = msg.reply_to_message && msg.reply_to_message.from;
  if (low.includes("@" + BOT_USERNAME) || (replied && replied.is_bot && text.length > 3)) {
    await aiAnswer(env, chatId, user, text.replace(new RegExp("@" + BOT_USERNAME + "\\b", "ig"), "").trim(), msg.message_id);
    return;
  }
  const logKey = `log:${chatId}`;
  const log = (await kvGet(env, logKey)) || [];
  log.push({ u: user.first_name || "участник", t: text.slice(0, 200), ts: now });
  while (log.length > LOG_MAX) log.shift();
  await kvPut(env, logKey, log, 86400);
  if (text.length >= AI_CHECK_MINLEN) await aiModerate(env, chatId, user, text, msg);
}

async function handleUpdate(env, u) {
  if (u.message) await handleMessage(env, u.message);
  else if (u.my_chat_member) {
    const st = u.my_chat_member.new_chat_member.status;
    const cid = u.my_chat_member.chat.id;
    console.log("my_chat_member", cid, st);
    if (st === "administrator") await setupChat(env, cid, u.my_chat_member.from.id);
  } else if (u.chat_member) {
    const cm = u.chat_member;
    if (cm.new_chat_member.status === "member" && ["left", "kicked"].includes(cm.old_chat_member.status)) {
      const cid = cm.chat.id, newbie = cm.new_chat_member.user;
      const link = cm.invite_link && cm.invite_link.invite_link;
      const map = (await kvGet(env, `links:${cid}`)) || {};
      const ref = link ? map[link] : null;
      await onJoin(env, cid, newbie, ref);
    }
  }
}


// ---------- QUANCORE DEX BUY ALERTS ----------
const QC_DEDUST_API = "https://mainnet.api.dedust.io/v2";
const QC_ALERT_LINK = "https://dedust.io/swap";
const QC_TON_EXPLORER = "https://tonviewer.com/transaction/";

function collectObjects(value, out = [], depth = 0) {
  if (!value || typeof value !== "object" || depth > 8) return out;
  if (Array.isArray(value)) { for (const item of value) collectObjects(item, out, depth + 1); }
  else { out.push(value); for (const item of Object.values(value)) collectObjects(item, out, depth + 1); }
  return out;
}
function qcPoolAddress(pool) {
  for (const key of ["address", "pool_address", "pool"]) if (typeof pool[key] === "string" && pool[key].length > 30) return pool[key];
  return null;
}
function qcTradeId(t) {
  for (const key of ["lt", "id", "transaction_id", "tx_hash", "hash", "query_id"]) {
    const v = t[key]; if (v !== undefined && v !== null && String(v)) return String(v);
  }
  return null;
}
function qcAssetAddress(asset) {
  if (typeof asset === "string") return asset;
  if (!asset || typeof asset !== "object") return "";
  return String(asset.address || asset.jetton_address || asset.root || asset.contract_address || "");
}
function qcTradeSide(t) {
  const input = qcAssetAddress(t.asset_in || t.assetIn || t.token_in || t.token_sold || t.from_asset || t.asset0);
  const output = qcAssetAddress(t.asset_out || t.assetOut || t.token_out || t.token_bought || t.to_asset || t.asset1);
  if (input.includes(QC_TOKEN)) return "sell";
  if (output.includes(QC_TOKEN)) return "buy";
  const dir = String(t.type || t.side || t.direction || "").toLowerCase();
  if (JSON.stringify(t).includes(QC_TOKEN) && dir.includes("buy")) return "buy";
  if (JSON.stringify(t).includes(QC_TOKEN) && dir.includes("sell")) return "sell";
  return null;
}
function qcFormatAmount(value, decimals = 9) {
  if (value === undefined || value === null) return null;
  const raw = String(value);
  if (/^-?\\d+$/.test(raw)) {
    try {
      const n = BigInt(raw), base = 10n ** BigInt(decimals);
      const whole = n / base, fraction = (n % base).toString().padStart(decimals, "0").slice(0, 3);
      return whole.toLocaleString("en-US") + (fraction.replace(/0+$/, "") ? "." + fraction.replace(/0+$/, "") : "");
    } catch { return raw; }
  }
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: 3 }) : null;
}
async function qcJson(url) {
  const r = await fetch(url, { headers: { "accept": "application/json" } });
  if (!r.ok) throw new Error("DeDust HTTP " + r.status);
  return r.json();
}
async function qcAlerts(env, chatId, enabled) {
  await kvPut(env, "qc:alerts:" + chatId, enabled);
  await tg(env, "sendMessage", { chat_id: chatId, text: enabled
    ? "🔔 Уведомления QUANCORE включены. Буду сообщать о новых покупках $QC в пулах DeDust. Старые сделки при первом запуске не рассылаются."
    : "🔕 Уведомления QUANCORE выключены." });
}
async function pollQcTrades(env) {
  const chats = []; let cursor;
  do {
    const page = await env.STATE.list({ prefix: "chat:", cursor });
    for (const item of page.keys) { const chatId = item.name.slice(5); if (await kvGet(env, "qc:alerts:" + chatId)) chats.push(chatId); }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  if (!chats.length) return;
  let pools = await kvGet(env, "qc:pools");
  const refreshed = await kvGet(env, "qc:pools_at");
  if (!Array.isArray(pools) || !refreshed || Date.now() - refreshed > 300000) {
    const data = await qcJson(QC_DEDUST_API + "/pools");
    const unique = new Map();
    for (const p of collectObjects(data)) {
      if (!JSON.stringify(p).includes(QC_TOKEN)) continue;
      const addr = qcPoolAddress(p); if (addr) unique.set(addr, addr);
    }
    pools = [...unique.keys()].slice(0, 20);
    await kvPut(env, "qc:pools", pools, 600); await kvPut(env, "qc:pools_at", Date.now(), 600);
  }
  for (const pool of pools) {
    try {
      const data = await qcJson(QC_DEDUST_API + "/pools/" + encodeURIComponent(pool) + "/trades?page_size=20");
      const trades = collectObjects(data).filter(t => qcTradeId(t) && qcTradeSide(t) && JSON.stringify(t).includes(QC_TOKEN)).reverse();
      const initKey = "qc:pool-init:" + pool;
      if (!(await env.STATE.get(initKey))) {
        for (const t of trades) await env.STATE.put("qc:seen:" + pool + ":" + qcTradeId(t), "1", { expirationTtl: 2592000 });
        await env.STATE.put(initKey, "1", { expirationTtl: 2592000 }); continue;
      }
      for (const t of trades) {
        const id = qcTradeId(t), key = "qc:seen:" + pool + ":" + id;
        if (await env.STATE.get(key)) continue;
        await env.STATE.put(key, "1", { expirationTtl: 2592000 });
        if (qcTradeSide(t) !== "buy") continue;
        const qcRaw = t.amount_out ?? t.amount_bought ?? t.token_amount ?? null;
        const tonRaw = t.amount_in ?? t.amount_sold ?? t.quote_amount ?? null;
        const tx = String(t.tx_hash || t.hash || t.transaction_hash || id);
        const when = t.created_at || t.timestamp || t.time;
        const timeText = when ? new Date(typeof when === "number" ? when * 1000 : when).toLocaleString("ru-RU", { timeZone: "UTC" }) + " UTC" : "новая сделка";
        const lines = ["🟢 <b>QUANCORE — ПОКУПКА $QC</b>",
          qcRaw !== null ? "🪙 Получено: <b>" + esc(qcFormatAmount(qcRaw)) + " QC</b>" : null,
          tonRaw !== null ? "💎 Оплачено: <b>" + esc(qcFormatAmount(tonRaw)) + " TON</b>" : null,
          "🕒 " + esc(timeText), "🏦 DeDust",
          "🔗 <a href=\"" + QC_TON_EXPLORER + encodeURIComponent(tx) + "\">Транзакция</a> · <a href=\"" + QC_ALERT_LINK + "\">Купить QC</a>"].filter(Boolean).join("\n");
        for (const chatId of chats) await tg(env, "sendMessage", { chat_id: Number(chatId), text: lines, parse_mode: "HTML", disable_web_page_preview: true });
      }
    } catch (e) { console.log("QC DEX POLL ERR", pool, e && e.message); }
  }
}

async function weeklyPromo(env) {
  const d = new Date();
  if (d.getUTCDay() !== 1 || d.getUTCHours() !== 12) return;
  const week = d.toISOString().slice(0, 10);
  let cursor;
  do {
    const res = await env.STATE.list({ prefix: "chat:", cursor });
    for (const k of res.keys) {
      const chatId = Number(k.name.split(":")[1]);
      const wk = `promo:week:${chatId}`;
      if ((await kvGet(env, wk)) === week) continue;
      const refs = (await kvGet(env, `refs:${chatId}`)) || {};
      const rows = Object.entries(refs).sort((a, b) => b[1] - a[1]).slice(0, 3);
      await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML",
        text: "🔥 Конкурс продолжается! /ref — личная ссылка, /top — таблица лидеров. Призы на рубежах 3/5/10!" +
          "\n⚛️ Токен чата $QC — /token: fairlaunch, эмиссия и клейм." +
          (rows.length ? "\n🥇 Текущие лидеры: " + rows.map(([u, c]) => `id${u} (${c})`).join(", ") : "") });
      await kvPut(env, wk, week);
    }
    cursor = res.list_complete ? null : res.cursor;
  } while (cursor);
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "GET") {
      return Response.json({ ok: true, service: "QUANTUM bot", time: new Date().toISOString() });
    }
    if (!env.WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
      return new Response("forbidden", { status: 403 });
    }
    let update;
    try { update = await request.json(); } catch { return new Response("bad json", { status: 400 }); }
    ctx.waitUntil(handleUpdate(env, update).catch((e) => console.log("handle error", e && e.stack)));
    return Response.json({ ok: true });
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(weeklyPromo(env).catch((e) => console.log("cron error", e && e.stack)));
    ctx.waitUntil(pollQcTrades(env).catch((e) => console.log("QC DEX cron error", e && e.stack)));
  },
};
