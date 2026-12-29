# QUANTUM — бот-администратор чата. Сам настраивает группу после получения прав админа.
import re, time, json, os
import requests

TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
if not TOKEN:
    _env = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if os.path.exists(_env):
        for _line in open(_env, encoding="utf-8"):
            if _line.strip().startswith("TELEGRAM_BOT_TOKEN="):
                TOKEN = _line.split("=", 1)[1].strip()
if not TOKEN:
    raise SystemExit("TELEGRAM_BOT_TOKEN не задан: положите токен в .env или в переменную окружения")
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
API = f"https://api.telegram.org/bot{TOKEN}"
STATE_FILE = os.path.join(BASE_DIR, "quantum_state.json")

DEFAULT_DESC = ("Чат для общения. Правила — в закреплённом сообщении. "
                "Капча при входе, антиспам включён. Вопросы админам — через /help.")

RULES = ("📜 ПРАВИЛА ЧАТА\n\n"
         "1. Только по теме чата.\n"
         "2. Без рекламы, ссылок и @username.\n"
         "3. Без мата и оскорблений.\n"
         "4. Без флуда, капса и стикер-спама.\n"
         "5. Реклама — только по согласованию с админами.\n"
         "6. Нарушение: предупреждение → мут → бан.\n\n"
         "Новички: при входе нажмите кнопку «Я человек» — иначе бот замьютит.\n"
         "Команды: /rules /help /id")

BAD_WORDS = ["хуй", "хуе", "пизд", "ебал", "ебат", "ебан", "бляд", "сука", "нахуй", "мудак", "долбоеб"]
LINK_RE = re.compile(r"(https?://|www\.|t\.me/|@[A-Za-z0-9_]{4,})", re.I)
FLOOD_LIMIT, FLOOD_WINDOW = 6, 10
WARN_MUTE = [600, 3600, 86400]
CAPTCHA_TTL = 300

MUTED = {k: False for k in ("can_send_messages", "can_send_audios", "can_send_documents",
                            "can_send_photos", "can_send_videos", "can_send_video_notes",
                            "can_send_voice_notes", "can_send_polls",
                            "can_send_other_messages", "can_add_web_page_previews",
                            "can_invite_users", "can_pin_messages", "can_change_info")}
FREE = {**MUTED, "can_send_messages": True, "can_send_audios": True, "can_send_documents": True,
        "can_send_photos": True, "can_send_videos": True, "can_send_polls": True,
        "can_send_other_messages": True, "can_add_web_page_previews": True, "can_invite_users": True}

warns, flood, pending, admin_cache = {}, {}, {}, {}
state = json.load(open(STATE_FILE)) if os.path.exists(STATE_FILE) else {}

def save():
    json.dump(state, open(STATE_FILE, "w"), ensure_ascii=False)

def ref_count(chat_id, uid):
    return state.get("refs", {}).get(str(chat_id), {}).get(str(uid), 0)

def ref_add(chat_id, uid):
    d = state.setdefault("refs", {}).setdefault(str(chat_id), {})
    d[str(uid)] = d.get(str(uid), 0) + 1
    save()

def personal_link(chat_id, uid):
    links = state.setdefault("links", {}).setdefault(str(chat_id), {})
    for url, owner in links.items():
        if owner == uid:
            return url
    r = api("createChatInviteLink", chat_id=chat_id, name=f"ref{uid}", creates_join_request=False)
    if not r:
        return None
    links[r["invite_link"]] = uid
    save()
    return r["invite_link"]

def api(method, **p):
    try:
        r = requests.post(f"{API}/{method}", json=p, timeout=30).json()
        if not r.get("ok"):
            print(time.strftime("%H:%M:%S"), method, "->", r.get("description"), flush=True)
            return None
        return r.get("result")
    except Exception as e:
        print("ERR", method, e, flush=True); return None

def is_admin(chat_id, user_id):
    k, now = (chat_id, user_id), time.time()
    if k in admin_cache and now - admin_cache[k][1] < 120:
        return admin_cache[k][0]
    m = api("getChatMember", chat_id=chat_id, user_id=user_id)
    ok = bool(m) and m.get("status") in ("administrator", "creator")
    admin_cache[k] = (ok, now); return ok

def mention(u):
    return f'<a href="tg://user?id={u["id"]}">{u.get("first_name", "участник")}</a>'

def punish(chat_id, user, reason):
    key = (chat_id, user["id"]); warns[key] = warns.get(key, 0) + 1; n = warns[key]
    if n <= len(WARN_MUTE):
        api("restrictChatMember", chat_id=chat_id, user_id=user["id"],
            permissions=MUTED, until_date=int(time.time()) + WARN_MUTE[n - 1])
        api("sendMessage", chat_id=chat_id, parse_mode="HTML",
            text=f"⚠️ {mention(user)}, предупреждение {n}/{len(WARN_MUTE)}: {reason}. "
                 f"Мут {WARN_MUTE[n - 1] // 60} мин.")
    else:
        api("banChatMember", chat_id=chat_id, user_id=user["id"])
        api("sendMessage", chat_id=chat_id, parse_mode="HTML",
            text=f"🚫 {mention(user)} забанен: лимит предупреждений исчерпан.")

def on_join(chat_id, user):
    if user.get("is_bot"):
        return
    api("restrictChatMember", chat_id=chat_id, user_id=user["id"], permissions=MUTED)
    r = api("sendMessage", chat_id=chat_id, parse_mode="HTML",
            text=f"👋 {mention(user)}, добро пожаловать!\n"
                 f"Нажмите «Я человек» в течение 5 минут, иначе бот вас замьютит.\n\n{RULES}",
            reply_markup={"inline_keyboard": [[{"text": "✅ Я человек",
                                                "callback_data": f"cap:{user['id']}"}]]})
    if r:
        pending[(chat_id, user["id"])] = (r["message_id"], time.time())

def on_callback(cq):
    data = cq.get("data", "")
    if not data.startswith("cap:"):
        return
    chat_id, uid = cq["message"]["chat"]["id"], int(data.split(":")[1])
    if cq["from"]["id"] != uid:
        api("answerCallbackQuery", callback_query_id=cq["id"], text="Это не ваша кнопка 🙂", show_alert=True)
        return
    api("answerCallbackQuery", callback_query_id=cq["id"], text="Проверка пройдена ✅")
    api("restrictChatMember", chat_id=chat_id, user_id=uid, permissions=FREE)
    api("deleteMessage", chat_id=chat_id, message_id=cq["message"]["message_id"])
    pending.pop((chat_id, uid), None)

def setup_chat(chat_id, by_id=None):
    """Наводит порядок в чате: описание, права участников, правила в закрепе, меню."""
    rep = []
    desc = state.get(str(chat_id), {}).get("desc") or DEFAULT_DESC
    if api("setChatDescription", chat_id=chat_id, description=desc):
        rep.append("описание чата")
    perm = {"can_send_messages": True, "can_send_audios": True, "can_send_documents": True,
            "can_send_photos": True, "can_send_videos": True, "can_send_video_notes": True,
            "can_send_voice_notes": True, "can_send_polls": True, "can_send_other_messages": True,
            "can_add_web_page_previews": True, "can_invite_users": True,
            "can_pin_messages": False, "can_change_info": False, "can_manage_topics": False}
    if api("setChatPermissions", chat_id=chat_id, permissions=perm,
           use_independent_chat_permissions=True):
        rep.append("права участников")
    api("setChatMenuButton", chat_id=chat_id, menu_button={"type": "commands"})
    st = state.setdefault(str(chat_id), {})
    old = st.get("rules_msg")
    if old:
        api("deleteMessage", chat_id=chat_id, message_id=old)
    r = api("sendMessage", chat_id=chat_id, text=RULES)
    if r:
        api("pinChatMessage", chat_id=chat_id, message_id=r["message_id"], disable_notification=True)
        st["rules_msg"] = r["message_id"]; save(); rep.append("правила в закрепе")
    if by_id:
        api("sendMessage", chat_id=chat_id,
            text="✅ QUANTUM навёл порядок: " + ", ".join(rep) + ".\n"
                 "Дальше я сам: капча новичкам, антиспам (ссылки, мат, флуд), команды /rules /warn /mute /ban.\n"
                 "Команды админов: /setup (применить снова), /desc текст (описание), /title текст (название).")
    print(time.strftime("%H:%M:%S"), "SETUP", chat_id, rep, flush=True)

def to_seconds(s, default=600):
    m = re.match(r"^(\d+)([mhd]?)$", (s or "").strip())
    if not m:
        return default
    return int(m.group(1)) * {"": 1, "m": 60, "h": 3600, "d": 86400}[m.group(2)]

def handle_message(msg):
    chat_id, user = msg["chat"]["id"], msg.get("from")
    text = msg.get("text") or msg.get("caption") or ""
    if not user:
        return
    ctype = msg["chat"]["type"]
    if ctype == "private":
        if text.startswith("/start"):
            api("sendMessage", chat_id=chat_id,
                text="Привет! Я QUANTUM — бот-администратор чата.\n\n"
                     "1. Добавьте меня в группу.\n2. Сделайте администратором.\n"
                     "Всё остальное я настрою сам: правила в закрепе, описание, права, капча новичкам, антиспам.")
        else:
            api("sendMessage", chat_id=chat_id, text="Добавьте меня в группу и выдайте права администратора — дальше я всё настрою сам.")
        return
    if text.startswith("/"):
        head, _, arg = text.partition(" ")
        cmd = head.split("@")[0].lower()
        arg = arg.strip()
        if cmd == "/id":
            api("sendMessage", chat_id=chat_id, text=f"chat_id: {chat_id}\nuser_id: {user['id']}")
            return
        if cmd == "/rules":
            api("sendMessage", chat_id=chat_id, text=RULES); return
        if cmd == "/ref":
            link = personal_link(chat_id, user["id"])
            if link:
                api("sendMessage", chat_id=chat_id, parse_mode="HTML",
                    text=f'🔗 {mention(user)}, ваша личная ссылка для конкурса:\n{link}\n'
                         f'Приглашено: {ref_count(chat_id, user["id"])}. Таблица лидеров — /top')
            else:
                api("sendMessage", chat_id=chat_id,
                    text="Не смог создать ссылку: нужно право «Приглашать участников» у бота.")
            return
        if cmd == "/top":
            refs = state.get("refs", {}).get(str(chat_id), {})
            rows = sorted(refs.items(), key=lambda kv: -kv[1])[:10]
            if not rows:
                api("sendMessage", chat_id=chat_id,
                    text="Пока никого не пригласили. Команда /ref выдаст личную ссылку."); return
            api("sendMessage", chat_id=chat_id,
                text="🏆 Лидеры конкурса:\n" + "\n".join(
                    f"{i + 1}. id{u} — {c} приглашённых" for i, (u, c) in enumerate(rows)))
            return
        if cmd == "/help":
            api("sendMessage", chat_id=chat_id,
                text="Команды: /rules — правила, /id — ID чата и пользователя, "
                     "/ref — личная ссылка для конкурса, /top — таблица лидеров.\n"
                     "Админам: /setup, /desc текст, /title текст, /warn /mute /ban /unmute /del (реплаем)."); return
        if cmd in ("/setup", "/desc", "/title", "/warn", "/mute", "/ban", "/unmute", "/del"):
            if not is_admin(chat_id, user["id"]):
                api("sendMessage", chat_id=chat_id, text="Только для администраторов."); return
            if cmd == "/setup":
                setup_chat(chat_id, by_id=user["id"]); return
            if cmd == "/desc":
                state.setdefault(str(chat_id), {})["desc"] = arg[:255]; save()
                api("setChatDescription", chat_id=chat_id, description=arg[:255])
                api("sendMessage", chat_id=chat_id, text="Описание чата обновлено."); return
            if cmd == "/title":
                if arg:
                    api("setChatTitle", chat_id=chat_id, title=arg[:128])
                    api("sendMessage", chat_id=chat_id, text="Название чата обновлено.")
                return
            target = msg.get("reply_to_message", {}).get("from")
            if not target:
                api("sendMessage", chat_id=chat_id, text="Ответьте (реплаем) на сообщение нарушителя."); return
            if cmd == "/warn":
                punish(chat_id, target, "нарушение правил")
            elif cmd == "/mute":
                api("restrictChatMember", chat_id=chat_id, user_id=target["id"], permissions=MUTED,
                    until_date=int(time.time()) + to_seconds(arg))
                api("sendMessage", chat_id=chat_id, text=f"🔇 {target.get('first_name')} в муте.")
            elif cmd == "/unmute":
                api("restrictChatMember", chat_id=chat_id, user_id=target["id"], permissions=FREE)
                warns.pop((chat_id, target["id"]), None)
                api("sendMessage", chat_id=chat_id, text=f"🔊 {target.get('first_name')} снова может писать.")
            elif cmd == "/ban":
                api("banChatMember", chat_id=chat_id, user_id=target["id"])
                api("sendMessage", chat_id=chat_id, text=f"🚫 {target.get('first_name')} забанен.")
            elif cmd == "/del":
                api("deleteMessage", chat_id=chat_id, message_id=msg["reply_to_message"]["message_id"])
            return
        return
    if user.get("is_bot") or is_admin(chat_id, user["id"]):
        return
    now, key = time.time(), (chat_id, user["id"])
    hist = [t for t in flood.get(key, []) if now - t < FLOOD_WINDOW] + [now]
    flood[key] = hist
    if len(hist) > FLOOD_LIMIT:
        api("deleteMessage", chat_id=chat_id, message_id=msg["message_id"])
        flood[key] = []
        punish(chat_id, user, "флуд"); return
    low = text.lower()
    if LINK_RE.search(text) or any(w in low for w in BAD_WORDS):
        api("deleteMessage", chat_id=chat_id, message_id=msg["message_id"])
        punish(chat_id, user, "ссылки/реклама" if LINK_RE.search(text) else "мат")

def check_captcha():
    for (chat_id, uid), (mid, ts) in list(pending.items()):
        if time.time() - ts > CAPTCHA_TTL:
            api("banChatMember", chat_id=chat_id, user_id=uid)
            api("deleteMessage", chat_id=chat_id, message_id=mid)
            pending.pop((chat_id, uid), None)

def main():
    offset = None
    print(time.strftime("%H:%M:%S"), "QUANTUM запущен, слушаю Telegram", flush=True)
    while True:
        try:
            r = requests.get(f"{API}/getUpdates", timeout=60, params={
                "timeout": 30, "offset": offset,
                "allowed_updates": '["message","chat_member","callback_query","my_chat_member","chat_join_request"]'}).json()
        except Exception as e:
            print("poll:", e, flush=True); time.sleep(3); continue
        if not r.get("ok"):
            print("poll not ok:", r.get("description"), flush=True); time.sleep(4); continue
        for u in r.get("result", []):
            offset = u["update_id"] + 1
            try:
                if "message" in u:
                    handle_message(u["message"])
                elif "chat_member" in u:
                    cm = u["chat_member"]
                    if cm["new_chat_member"]["status"] == "member" and \
                       cm["old_chat_member"]["status"] in ("left", "kicked"):
                        cid = cm["chat"]["id"]
                        newbie = cm["new_chat_member"]["user"]
                        link = (cm.get("invite_link") or {}).get("invite_link")
                        ref = state.get("links", {}).get(str(cid), {}).get(link or "")
                        if ref and ref != newbie["id"] and not newbie.get("is_bot"):
                            ref_add(cid, ref)
                            api("sendMessage", chat_id=cid, parse_mode="HTML",
                                text=f'🎁 +1 балл: {mention(newbie)} пришёл по личной ссылке. '
                                     f'У пригласившего теперь {ref_count(cid, ref)}.')
                        on_join(cid, newbie)
                elif "callback_query" in u:
                    on_callback(u["callback_query"])
                elif "my_chat_member" in u:
                    mc = u["my_chat_member"]
                    st_new = mc["new_chat_member"]["status"]
                    cid = mc["chat"]["id"]
                    print(time.strftime("%H:%M:%S"), "my_chat_member", cid, st_new, flush=True)
                    if st_new == "administrator":
                        setup_chat(cid, by_id=mc["from"]["id"])
                    elif st_new in ("kicked", "left"):
                        print("бота удалили из чата", cid, flush=True)
            except Exception as e:
                print("handle:", e, flush=True)
        check_captcha()
        time.sleep(1)

if __name__ == "__main__":
    if os.getenv("QUANTUM_ENABLE_LEGACY_POLLING") != "1":
        raise SystemExit(
            "Legacy long polling is disabled. Production runs worker.js on Cloudflare Workers."
        )
    main()
