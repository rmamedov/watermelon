# Кавун, ножиці, листок [Дуелі] - Web MVP

Мобільний web-застосунок із сервер-авторитетною PvP/PvE дуеллю:
- `best-of-5` елементів (Кавун, Ножиці, Листок, Ложка, Вилка),
- матч до `3` перемог,
- `5s` серверний дедлайн на раунд + автопік,
- matchmaking `PVP -> PVE fallback`,
- рематч, денний ліміт, leaderboard placeholder,
- івент-аналітика та логи матчу.

## Архітектура

- Frontend: `Vite` + vanilla JS (`src/main.js`, `src/style.css`), mobile-first UI.
- Backend: `Node.js` HTTP server (`backend/server.js`) + in-memory domain service (`backend/services/game-service.js`).
- Realtime: SSE (`GET /api/events?userId=...`).
- Contracts + state machines:
  - `/Users/ruslanmamedov/Documents/Game/docs/api-contracts.md`
  - `/Users/ruslanmamedov/Documents/Game/docs/state-machine.md`

## Конфіги

- `/Users/ruslanmamedov/Documents/Game/config/gameplay.json`
- `/Users/ruslanmamedov/Documents/Game/config/limits.json`
- `/Users/ruslanmamedov/Documents/Game/config/balance.json`
- `/Users/ruslanmamedov/Documents/Game/config/leaderboard.json`

## Запуск

1. Backend:
```bash
npm run server
```

2. Frontend (інший термінал):
```bash
npm run dev
```

Vite proxy проксить `/api` на `http://127.0.0.1:8787`.

## Тести

```bash
npm test
```

Покрито:
- `resolveRound` на всі 25 комбінацій,
- fallback на бота після таймауту,
- серверний автопік по дедлайну,
- завершення матчу при 3 перемогах,
- денний ліміт (6-та спроба блокується),
- рематч (новий `matchId`, той самий опонент, списання ліміту).

## Ключові API

- `GET /api/bootstrap?userId=...`
- `GET /api/events?userId=...` (SSE)
- `POST /api/matchmaking/request`
- `POST /api/matches/:matchId/rounds/:roundIndex/commit`
- `POST /api/matches/:matchId/rematch/offer`
- `GET /api/users/:userId/active-match`
- `GET /api/matches/:matchId`
- `GET /api/matches/:matchId/events`
- `GET /api/leaderboard`
- `GET /api/analytics/events`

## Примітки MVP

- Outcome deterministic: `resolveRound(moveA, moveB)` - pure function.
- Античит: commit-фаза без reveal до завершення раунду.
- Таймери тільки серверні (client показує UI-индикацію).
- Дані in-memory (без БД), зручно для прототипу та інтеграційних тестів.
