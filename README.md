# QUANTUM — Telegram-бот-администратор чата

Бот, который сам наводит порядок в группе: как только вы делаете его администратором, он применяет настройки и включает модерацию.

## Что умеет

| Возможность | Как работает |
|---|---|
| Автонастройка чата | при получении прав админа: описание, права участников, правила в закрепе, меню команд |
| Капча новичкам | новый участник получает мут и кнопку «✅ Я человек»; не нажал за 5 минут — бан |
| Антиспам | ссылки, `t.me/`, `@username` — удаление + наказание |
| Мат-фильтр | список слов `BAD_WORDS` в `bot.py` |
| Антифлуд | 6 сообщений за 10 секунд → удаление и предупреждение |
| Наказания | /warn → мут 10 мин → 1 час → сутки → бан |
| Реферальный конкурс | /ref — личная ссылка, /top — таблица лидеров, «+1 балл» в чат |

## Команды

| Команда | Кто может |
|---|---|
| /rules, /help, /id, /ref, /top | все участники |
| /setup | админ — заново применить настройки чата |
| /desc текст | админ — описание чата |
| /title текст | админ — название чата |
| /warn, /mute 30m, /unmute, /ban, /del | админ, реплаем на сообщение нарушителя |

## Запуск

```bash
git clone https://github.com/Alexkkkkk/quantum-bot.git
cd quantum-bot
cp .env.example .env      # вписать TELEGRAM_BOT_TOKEN
pip install -r requirements.txt
python -u bot.py
```

Затем в Telegram: добавить бота в группу → «Сделать администратором» (права: удаление сообщений, блокировка, приглашение участников, закреп, изменение информации). Бот сам напишет в чат, что настроил.

## Деплой 24/7

**Docker**
```bash
docker compose up -d --build
```

**VPS systemd**
```bash
sudo cp -a . /opt/quantum-bot && cd /opt/quantum-bot
sudo cp .env.example .env && sudo nano .env
sudo cp quantum-bot.service /etc/systemd/system/
sudo systemctl enable --now quantum-bot
journalctl -u quantum-bot -f
```

**PaaS**: `Procfile` (`worker: python -u bot.py`) подходит для Railway/Render/Heroku-подобных площадок — задайте переменную окружения `TELEGRAM_BOT_TOKEN`.

## Токен

Токен **не хранится в репозитории**: он берётся из переменной окружения `TELEGRAM_BOT_TOKEN` или из локального файла `.env` (в `.gitignore`). CI проверяет, что в коде нет токена.

> Если токен где-то засветился — @BotFather → `/revoke` → выбрать бота → получить новый.

## Структура

```
bot.py                    основной код
quantum-bot.service       unit для systemd
Dockerfile, docker-compose.yml
Procfile                  для PaaS
.env.example              пример токена
docs/PROMO.md             план раскрутки и готовые тексты анонсов
.github/workflows/ci.yml  проверка синтаксиса и утечек токена
```
