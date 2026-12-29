# QUANTUM — статус разработки на 29.12.2026

## Production deployment

- Основная ветка: `main`.
- Последний production commit: `6cba7dcde26702ef6823da6c5f66410820e1784a`.
- GitHub Actions CI: success.
- GitHub Actions Deploy to Cloudflare: success.
- Cloudflare Worker `quantum-bot` задеплоен; версия: `4f2386a3-d6b4-4af7-825f-4a8cec06e412`.
- В Cloudflare bindings подтверждены KV namespace `STATE` и Workers AI binding `AI`.
- GitHub Actions подтвердил загрузку секретов `TELEGRAM_BOT_TOKEN` и `WEBHOOK_SECRET` без раскрытия их значений.

## Включённые изменения

1. Workers AI: основная модель `@cf/google/gemma-4-26b-a4b-it`; резервная `@cf/qwen/qwen3.8-27b` при явном отказе основной модели.
2. Рекламные кампании: корректная обработка личной доставки и сохранение черновика при ошибке публикации.
3. DeDust: команды `/qcalerts_on` и `/qcalerts_off`, минутный polling и дедупликация уведомлений.
4. CI: 12 Node.js unit-тестов, проверка синтаксиса Worker, legacy Python compile и сканирование токенов.
5. Deploy: синхронизация секретов до публикации Worker; scheduled deployment каждые 6 часов.
6. Production deploy workflow выполняет smoke tests: Worker health endpoint, авторизация Telegram Bot API и адрес webhook. Последняя зафиксированная проверка завершилась успешно; pending Telegram updates — 0.

## Что проверить в Telegram

- В тестовой группе: `/help`, `/ask`, `/digest`, `/campaign`, `/campaign_preview`, `/campaign_publish`.
- Администратору: `/qcalerts_on` и `/qcalerts_off`.
- Реальные покупки DeDust появятся в уведомлениях только если существует пул $QC и DeDust API возвращает сделки. Если пула нет, отсутствие уведомлений ожидаемо.
- Автопубликация рекламы не включена: публикация остаётся отдельным действием администратора.

## Безопасность

В прежней версии документа было указано, что GitHub PAT, Cloudflare API Token и Telegram bot token могли публиковаться в переписке. Если любой из этих секретов действительно раскрывался, его необходимо отозвать и выпустить заново. Секреты должны храниться только в GitHub Actions Secrets и Cloudflare Worker Secrets — не в исходниках, README, issues или сообщениях.

Никогда не добавлять в репозиторий реальные токены, пароли, seed-фразы или приватные ключи.
