# QUANTUM · бот-администратор Telegram-чата

@QUANTUM_ii_bot — Telegram-бот на Cloudflare Workers с AI-слоями, системой раскрутки и интеграцией токена QUANCORE ($QC).

## Архитектура

| Компонент | Технология |
|---|---|
| Рантайм | Cloudflare Workers (`worker.js`, вебхук + крон каждую минуту) |
| Состояние | Cloudflare KV, namespace `STATE` (варны, рефералы, AI-флаги, лог чата) |
| AI | Cloudflare Workers AI, `@cf/google/gemma-4-26b-a4b-it` (резерв: `@cf/qwen/qwen3.8-27b`, биндинг `AI`) |
| CI/CD | GitHub Actions `.github/workflows/deploy.yml` |
| Секреты | `TELEGRAM_BOT_TOKEN`, `WEBHOOK_SECRET`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` |

Прод: https://quantum-bot.quasar-kander.workers.dev

**Источник истины для production — `worker.js` на Cloudflare Workers.** `bot.py` — архивная legacy-реализация на long polling; она не является production-вариантом и не должна запускаться. Старые Docker/Procfile/systemd entrypoints удалены, чтобы исключить случайный параллельный запуск с webhook-ботом. Изменения production-функций вносятся только в Worker.

## Команды бота

**Для всех:**
- `/rules` — правила чата
- `/help` — помощь и список команд
- `/id` — ID чата и пользователя
- `/ask вопрос` — вопрос AI (или упомяните @QUANTUM_ii_bot, или ответьте реплаем на сообщение бота)
- `/digest` — AI-сводка: о чём сейчас говорят в чате (последние 50 сообщений)
- `/token` — живые данные токена QUANCORE ($QC) из блокчейна TON (TONAPI)
- `/ref` — личная ссылка для конкурса + кнопка «Позвать друга»
- `/top` — таблица лидеров конкурса (медали, очки, призы)

**Для админов:**
- `/setup` — применить настройки чата (описание, права, правила в закрепе)
- `/desc текст`, `/title текст` — описание/название чата
- `/warn` `/mute 30m` `/ban` `/unmute` `/del` — модерация (реплаем на сообщение)
- `/aion` / `/aioff` — включить/выключить AI-модерацию
- `/promo [тема]` — AI-генерация промо-поста
- `/qcalerts_on` / `/qcalerts_off` — включить или выключить уведомления о новых покупках $QC на DeDust (только администраторы)
- `/campaign тема` — черновик рекламной кампании; `/campaign_preview`, `/campaign_publish`, `/campaign_cancel` — просмотр, ручная публикация и отмена

## AI-слои

Основная модель — Gemma 4 26B A4B; Qwen 3.8 27B используется как резерв при ответе Cloudflare о снятой с поддержки/неизвестной модели. Ошибки AI не блокируют обработку обычных сообщений.

1. **AI-модерация** — проверяет все непустые сообщения, включая короткие, основной моделью Gemma 4 26B A4B (резерв Qwen 3.8 27B при снятии основной модели): спам/реклама/токсичность → удаление + предупреждение (2 мута → бан). Лимит 20 AI-проверок/мин на чат, админов не трогает.
2. **AI-ответы** — `/ask`, упоминание бота, реплай на сообщение бота.
3. **AI-сводка** — `/digest` суммирует обсуждение.

## Система раскрутки

- Реферальный конкурс: личные invite-ссылки (`createChatInviteLink`), балл за каждого нового участника.
- Призы на рубежах: 3 → закреп-приветствие, 5 → VIP-статус, 10 → приз от админов. Публичные анонсы рубежей.
- Share-кнопка «Позвать друга» (`switch_inline_query`) после `/ref` и после капчи.
- Еженедельный конкурсный пост по понедельникам 12:00 UTC (крон, дедупликация по неделе в KV).
- Капчи при входе нет по настройке проекта: новые участники могут сразу писать. Базовый антиспам: ссылки/реклама, мат, флуд (6 сообщений/10 с); AI-модерация проверяет короткие и длинные непустые сообщения в пределах лимита 20 проверок/мин на чат.

## Токен QUANCORE ($QC)

- Fairlaunch: https://tonraffles.app/jetton/fairlaunch/QC
- Адрес токена: `EQCSAT3Nh1Rmo1zfw68hkb8TcR0gnxpyM5LW-oaKzuxtbZda`
- Пресейл-адрес: `EQD-qDSmKlgBHaXvmhoyMkzJumEPtk9Kee1nM_n0y2crHXCj`
- Эмиссия: 100 000 000 000 QC (9 decimals), mintable-админ отключён (Zero Address)
- Клейм токенов: с 13.07.2026
- Команда `/token` тянет supply и число холдеров из TONAPI в реальном времени и показывает обнаружение DEX-пула. Бот отдельно предупреждает: холдеры и наличие пула не гарантируют устойчивую ликвидность, справедливую цену или доходность. Промо-команды не должны призывать покупать/продавать QC или обещать финансовый результат.
- Ончейн-статус (проверено 28.12.2026 через TONAPI + TONViewer): 311 холдеров, ~54,7 млрд QC (≈55% эмиссии) на пресейл-адресе, пул ликвидности отсутствует, на пресейл-адресе 0.01 TON.

## Автообновление из хаба (CI/CD)

`deploy.yml` срабатывает на:
1. **push в `main`** — CI-проверки, затем синхронизация секретов и деплой `wrangler deploy`;
2. **расписание каждые 6 часов** — повторный идемпотентный деплой актуального `main`;
3. **вручную** — вкладка Actions → Run workflow.

Перед production deploy workflow проверяет синтаксис Worker, запускает Node.js unit-тесты и проверяет legacy Python entry point. При ошибке проверки деплой не начинается.

Защита: `concurrency: deploy` — параллельные деплои невозможны.

## Запуск с нуля

1. Добавить бота в группу **администратором** (удаление сообщений, блокировка, приглашение участников).
2. BotFather → `/setprivacy` → Disable — чтобы бот читал все сообщения группы.
3. В группе: `/setup` → `/aion`.
4. Деплой: пуш в `main` (автоматически) или `npx wrangler deploy` с секретами.

## История коммитов

- `ad83ffc` CI/CD: автодеплой Worker из GitHub
- `baf2c58` AI-слои: умная модерация, /ask, /digest, упоминания бота
- `f99f568` Автообновление из хаба: расписание 6ч + пропуск без коммитов
- `ffadaa5` Раскрутка: share-кнопка, призы 3/5/10, медали /top, /promo, еженедельный пост
- `e3d6fb8` Команда /token: живые данные QUANCORE из TON + токен в постах


## Уведомления QUANCORE на DeDust

- Минутный Cron обнаруживает пулы $QC и проверяет последние сделки через DeDust API v2 на рекомендуемом mainnet-хосте.
- Первая синхронизация помечает исторические сделки как просмотренные, не рассылая их.
- Для новых покупок отправляются доступные объёмы QC/TON и ссылка на транзакцию, если API предоставляет hash.
- Ошибки отправки повторяются без повторной отправки уже доставленных уведомлений.
- Включение/выключение выполняется администратором отдельно для каждого чата.

## AI marketing assistant

Admins can generate campaign drafts with the existing Cloudflare Workers AI binding:

- `/campaign <brief>` — generate Telegram and X copy, a short-video script, and a call to action.
- `/campaign_preview` — inspect the saved draft.
- `/campaign_publish` — publish only the Telegram version to the current group after admin approval.
- `/campaign_cancel` — discard the draft.

Drafts expire after 24 hours and are not published automatically. Generation is rate-limited. Prompts prohibit fabricated metrics, partnerships, price predictions, and promises of investment returns. X/video content is provided as copy for manual review and publishing; this Worker does not post to external social networks.
