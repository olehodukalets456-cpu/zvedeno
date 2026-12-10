# Zvedeno · LOOQME — передача сервісу

Аналітика реклами LOOQME в стилі Keitaro: Meta Ads (`act_112735379517842`) і Google Ads (`811-629-0737`). Звіти розбиті на напрями GetBuzz, LOOQME Hub, Reports і THINK. У звітах є групування, фільтри, креативи з прев'ю, статуси реклами та власні дашборди.

Код: https://github.com/olehodukalets456-cpu/zvedeno (публічний репозиторій). Склонуйте його у свій приватний репозиторій і розгортайте звідти.

У репозиторії також лежить конфігурація іншого клієнта (UTactic). Вона вмикається лише змінною `ZVEDENO_CLIENT=utactic`. Без цієї змінної працює LOOQME, тому не задавайте її. Секретів у репозиторії немає: кожен ви створюєте у себе самі, список нижче.

## Стек

- **Next.js 16 (App Router) + React 19**, монорепозиторій на pnpm. Node.js 22 або 24.
- **PostgreSQL**: дані, синхронізації, креативи.
- **Neon Auth** (better-auth): вхід за email і паролем із підтвердженням коду з листа. Реєстрація лише за запрошенням.
- **Meta Marketing API** та **Google Ads API**: забирають статистику.
- **Планувальник**: раз на добу викликає `/api/cron/hourly-sync`. Зараз це Vercel Cron, а вдень додатково GitHub Actions.

```
apps/web/                 Next.js: звіт, дашборди, API, синхронізація
packages/classification/  напрями LOOQME і правила, за якими кампанії потрапляють у напрями
packages/reporting/       логіка звіту: метрики, групування, фільтри, статуси (без I/O, покрито тестами)
packages/sync-engine/     синхронізація Meta
packages/database/        схема БД (Drizzle) і BASE_SCHEMA для першого запуску
tests/                    unit-тести логіки звіту
```

## Розгортання

### 1. Репозиторій

```bash
git clone https://github.com/olehodukalets456-cpu/zvedeno.git && cd zvedeno
git remote set-url origin git@github.com:<looqme-org>/zvedeno.git && git push -u origin main
```
У `.github/workflows/hourly-sync.yml` видаліть блок `client: utactic` з matrix.

### 2. База даних і вхід

1. Створіть проєкт у Neon (neon.tech) на акаунті LOOQME.
2. Увімкніть у ньому **Auth**.
3. Звідти візьміть:
   - `DATABASE_URL` — рядок підключення до БД;
   - `NEON_AUTH_BASE_URL` — URL Neon Auth (вигляду `https://…neonauth…/neondb/auth`).
4. У налаштуваннях Auth додайте ваш домен у *trusted domains*.

Сервіс працює з будь-яким PostgreSQL, але вхід побудований на Neon Auth. Тому простіше тримати БД у Neon. Якщо треба повністю свій сервер, модуль входу (`apps/web/lib/auth`) доведеться замінити.

### 3. Хостинг

**Варіант A — Vercel.**
1. Імпортуйте репозиторій.
2. Встановіть Node.js 24.
3. `vercel.json` уже містить команди збірки та нічний cron.

**Варіант B — свій сервер.**
```bash
npx -y pnpm@9.15.9 install
npx -y pnpm@9.15.9 --filter @zvedeno/web build
npx -y pnpm@9.15.9 --filter @zvedeno/web start   # порт 3000, далі за reverse proxy з HTTPS
```
Синхронізацію запускайте системним cron раз на добу:
```bash
curl -fsS -m 300 -H "Authorization: Bearer $CRON_SECRET" "https://<домен>/api/cron/hourly-sync?stage=meta&lookback=35"
curl -fsS -m 300 -H "Authorization: Bearer $CRON_SECRET" "https://<домен>/api/cron/hourly-sync?stage=google"
```
Один запуск обробляє стільки напрямів, скільки встигне приблизно за 200 секунд. Решту підхоплює наступний виклик. Якщо відповідь містить `"remaining" > 0`, повторіть виклик.

### 4. Змінні середовища

| Змінна | Що це |
|---|---|
| `APP_URL` | Адреса сервісу, напр. `https://ads.looqme.io` |
| `DATABASE_URL` | Рядок підключення до PostgreSQL |
| `NEON_AUTH_BASE_URL` | URL Neon Auth. **Обов'язково:** без нього вхід не працюватиме |
| `TOKEN_ENCRYPTION_KEY` | Ключ, яким шифруються токени Meta/Google у БД: `openssl rand -hex 32` |
| `CRON_SECRET` | Ключ для виклику синхронізації: `openssl rand -hex 32` |
| `OWNER_EMAIL` | Email власника workspace |
| `DEFAULT_WORKSPACE_NAME`, `DEFAULT_WORKSPACE_SLUG` | Напр. `LOOQME`, `looqme` |
| `META_APP_ID`, `META_APP_SECRET` | Meta-застосунок LOOQME (див. нижче) |
| `META_LOGIN_CONFIG_ID` | Facebook Login for Business config (за потреби) |
| `META_SYSTEM_USER_TOKEN` | Рекомендовано: токен System User з Business Manager LOOQME, права `ads_read` |
| `META_GRAPH_API_VERSION` | Напр. `v23.0` (необов'язково) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth-клієнт Google Cloud LOOQME |
| `GOOGLE_ADS_CUSTOMER_ID` | `8116290737` |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | ID MCC, якщо доступ іде через нього |

Формат дивіться в `.env.example`.

### 5. Доступи до рекламних кабінетів

- **Meta.** Створіть **власний Meta-застосунок у Business Manager LOOQME** і **System User** з доступом `ads_read` до `act_112735379517842`. Токен System User безстроковий, тому його не треба перепідключати. Якщо використовуєте вхід через Facebook, додайте у *Valid OAuth Redirect URIs* адресу `https://<домен>/api/integrations/meta/callback`.
- **Google Ads.** Потрібен OAuth-клієнт у Google Cloud LOOQME з redirect `https://<домен>/api/integrations/google-ads/callback` і увімкненим Google Ads API. Після запуску в сервісі натисніть «Підключити Google Ads». Якщо API відповість помилкою про *developer token*, додайте заголовок `developer-token` у `searchStream` (`apps/web/lib/google-ads-sync.ts`). На поточному Google Cloud-проєкті сервіс працює без нього.

### 6. Перший запуск

Після першого деплою один раз створіть схему БД і власника. Інші таблиці сервіс створює сам.
```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" -H "Content-Type: application/json" \
  -d '{"ownerEmail":"<email власника>","ownerName":"<ім'"'"'я>"}' https://<домен>/api/setup/bootstrap
```
Далі:
1. Власник реєструється на `/auth/sign-in?mode=sign-up` з тим самим email і підтверджує його кодом з листа.
2. Підключіть Meta і Google.
3. Завантажте історію з 1 листопада 2026 вікнами по місяцю:
   ```bash
   curl -H "Authorization: Bearer $CRON_SECRET" "https://<домен>/api/cron/hourly-sync?stage=backfill&from=2026-11-01&to=2026-11-30"
   ```
   Google підтягується через `stage=google`.
4. Решту людей запрошуйте в розділі «Користувачі». Реєстрація відкрита лише для запрошених email.

## Як працює

- **Напрями** визначаються за назвою кампанії: GETBUZZ / HUB / REPORT / THINK (`packages/classification/src/looqme.ts`). Кампанії без маркера показуються окремим попередженням у звіті.
- **Результат** кожного напряму налаштований у `packages/reporting/src/looqme-report.ts` (`DIRECTION_DEFAULTS`). Будь-яку іншу конверсію можна додати колонкою.
- **Оновлення.** Щоночі сервіс перечитує останні 35 днів, бо Meta дописує конверсії заднім числом. Старі місяці повторно не вивантажуються.
- **Креативи.** Прев'ю зберігаються в БД, тож їх видно без доступу до кабінету. Кнопки IG / FB / YT відкривають сам допис.
- **Статуси** (активно / пауза / помилка / перевірка / вимкнено) показують стан на момент останньої синхронізації.

## Перевірка

```bash
npx -y pnpm@9.15.9 install
npx -y pnpm@9.15.9 -r --if-present typecheck
node --experimental-strip-types --test tests/*.test.mjs
```
