# EventLab — дискретно-событийное моделирование

Прототип дискретно-событийного моделирования: визуальный редактор, собственный декларативный DSL, движок и история прогонов. Участники могут совместно редактировать модель и аннотации (заметки, текст, рамки) прямо на холсте модели. Интеграции с AnyLogic Cloud нет. Подробное описание устройства, ограничений и работы с блоками — в [docs/STRUCTURE.md](docs/STRUCTURE.md).

## Стек и архитектура

| Слой | Технология | Назначение |
| --- | --- | --- |
| Frontend | React 19 + TypeScript + Vite + SCSS | монохромный редактор, Code View, аннотации на холсте |
| Backend | Fastify 5 + TypeScript + Zod | REST `/api/*`, WebSocket `/api/ws/model` (модель и аннотации) |
| БД | PostgreSQL 16 + Prisma | проекты, аннотации, прогоны |
| Домен | `packages/domain` | DSL, парсер, генератор кода, симулятор |
| Инфраструктура | Docker Compose, GitLab CI/CD | локальный запуск и доставка |

Доменный пакет не зависит от UI и API; он содержит типы, DSL и движок. Новая семантика блока, распределение или метрика требуют изменений кода и при необходимости интерфейса. Сервер проверяет и сохраняет код модели; при работе через WebSocket он рассылает обновлённый граф участникам. Live-прогон выполняется локально в браузере.

## Локальный запуск

Нужны Node.js >= 20.19 и запущенный Docker с Compose. Команды выполняются из корня проекта.

```bash
cp .env.example .env          # при необходимости поменяйте порт 5434
npm install
npm run build -w @eventlab/domain
npm run setup                 # запуск БД + генерация клиента + миграции + seed
npm run dev                   # API http://localhost:3001, UI http://localhost:5173
```

После `setup` доступны демонстрационный пользователь `demo@eventlab.local` / `demo1234` и проект. Это только локальные демонстрационные данные. Полный контур в Docker: `docker compose up --build` → UI http://localhost:8080, API http://localhost:3001; контейнер API применяет миграции, но не запускает seed.

## Тесты и качество

```bash
npm run lint
npm run typecheck
npm run build -w @eventlab/domain
npm run test:fast             # domain и web, без API и БД
npm run db:up                 # локальный PostgreSQL на порту 5434
npm run db:generate
DATABASE_URL='postgresql://eventlab:eventlab@localhost:5434/eventlab?schema=test' npm run db:deploy
npm test                      # domain, web и API (Fastify inject)
```

API-тесты по умолчанию используют `localhost:5434/eventlab?schema=test`; допустима также отдельная БД `eventlab_test` на localhost или хосте GitLab CI `postgres`. Сначала дождитесь готовности PostgreSQL и примените миграции к тестовой схеме или БД; не направляйте тесты в рабочую схему. `db:test-up` поднимает отдельную БД на порту 5433; для неё задайте `TEST_DATABASE_URL` и примените миграции с тем же адресом как `DATABASE_URL`. Команды с присваиванием переменной показаны для POSIX shell.

## DSL модели

```text
@startmodel
model "Линия обслуживания" horizon=120 seed=42

source arrivals "Поступление заявок" at(40,190) interval=exponential(mean=4)
queue queue "Ожидание" at(300,190) capacity=20
service checkout "Окно обслуживания" at(560,190) servers=2 duration=uniform(min=2,max=5)
sink done "Обслужено" at(820,190)

arrivals -> queue
queue -> checkout
checkout -> done
@endmodel
```

Аннотации (заметки, текст, рамки) намеренно не входят в DSL: сервер переразбирает код модели и пересоздаёт граф, поэтому аннотации хранятся отдельно в БД и синхронизируются через тот же `/api/ws/model`.

## CI/CD

В `.gitlab-ci.yml` описаны стадии `lint → build → test → deploy` и задание `deploy-staging` с SSH-переменными: автоматически для `main`, вручную для `develop`. Тестовое задание применяет миграции к отдельной БД. Наличие конфигурации не подтверждает защиту веток, успешный CI или доступность staging.

## Роли команды

- Frontend: `apps/web` — редактор, аннотации на холсте, доступность, адаптивность.
- Backend: `apps/api` — REST, WebSocket, валидация, миграции Prisma.
- Документация: README и файлы в `docs/`.
- QA: `packages/domain/test`, `apps/api/test`, `apps/web/test`, сценарии CI.
