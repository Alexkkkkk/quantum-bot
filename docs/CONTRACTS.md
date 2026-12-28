# QUANTUM · Адреса контрактов и сервисные идентификаторы

Все адреса в сети TON (проверены 28.12.2026 через TONAPI + TONViewer + TON Center).

## Токен QUANCORE ($QC)

| Что | Адрес / ID |
|---|---|
| **Jetton master (адрес токена)** | `EQCSAT3Nh1Rmo1zfw68hkb8TcR0gnxpyM5LW-oaKzuxtbZda` |
| — в raw-виде | `0:92013DCD875466A35CDFC3AF2191BF13711D209F1A723392D6FA868ACEEC6D6D` |
| Символ / decimals | QC / 9 |
| Эмиссия | 100 000 000 000 QC, минт-админ отключён (Zero Address) |
| TONViewer | https://tonviewer.com/EQCSAT3Nh1Rmo1zfw68hkb8TcR0gnxpyM5LW-oaKzuxtbZda |
| Fairlaunch | https://tonraffles.app/jetton/fairlaunch/QC |

## Пресейл (fairlaunch)

| Что | Адрес / ID |
|---|---|
| **Пресейл-адрес (принимал GRAM)** | `EQD-qDSmKlgBHaXvmhoyMkzJumEPtk9Kee1nM_n0y2crHXCj` |
| — в raw-виде | `0:FEA834A62A58011DA5EF9A1A32324CC9BA610FB64F4A79ED6733F9F4CB672B1D` |
| Баланс | 0.01 TON (средства выведены) |
| Токенов на адресе | ~54 698 948 840 QC (≈55% эмиссии) |
| **Jetton-кошелёк пресейла** | `0:F23564EB4CF0DC0306ACE67EE0A5A5B6B09C847565B036FB9E738ED4F6D897E2` |
| TONViewer | https://tonviewer.com/EQD-qDSmKlgBHaXvmhoyMkzJumEPtk9Kee1nM_n0y2crHXCj |
| Даты | пул: 14.04–14.05.2026, клейм: с 13.07.2026 |

⚠️ Не отправляйте GRAM на адрес токена — только на пресейл-адрес (и то лишь в активную фазу продажи; сейчас продажа завершена).

## Инфраструктура бота

| Что | Значение |
|---|---|
| Cloudflare Worker | https://quantum-bot.quasar-kander.workers.dev |
| Subdomain Workers | `quasar-kander` |
| Cloudflare Account ID | `e85511a8476fe2cb8be4d6d62c007fd6` |
| KV namespace `STATE` | `a9fac0068d6c4950b5f4aad6016aed39` |
| Jetton-кошелёк пресейла (contract code hash) | `eqG3vmgENk7aC/453lGY0t2R9O7/XrVy7gSz6mqogdk=` |
| Telegram Bot ID | `9124636017` (@QUANTUM_ii_bot) |
| GitHub репозиторий | https://github.com/Alexkkkkk/quantum-bot |

Секреты (токены бота/Cloudflare/GitHub) здесь не публикуются — они в GitHub Secrets и секретах воркера. После утечки в переписке их нужно перевыпустить.
