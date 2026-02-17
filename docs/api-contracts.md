# API Contracts - "Кавун, ножиці, листок [Дуелі]"

Base path: `/api`
Transport: JSON over HTTP + SSE for realtime sync.

## 1) Bootstrap + Realtime

### `GET /api/bootstrap?userId={userId}`
Returns user profile, daily limit state, leaderboard snapshot, and public config.

Response `200`:
```json
{
  "user": {
    "userId": "player-1",
    "currency": 120,
    "winStreak": 2,
    "badges": ["streak_3"],
    "displayName": "Марко",
    "displayNameSource": "user",
    "displayNameUpdatedAt": "2026-02-16T11:20:00.000Z"
  },
  "profile": {
    "user_id": "player-1",
    "display_name": "Марко",
    "display_name_source": "user",
    "display_name_updated_at": "2026-02-16T11:20:00.000Z",
    "display_name_next_change_at": "2026-02-17T11:20:00.000Z",
    "display_name_change_cooldown_hours": 24,
    "short_id": "yer1"
  },
  "dailyLimit": {
    "date": "2026-02-16",
    "duelsPlayed": 1,
    "remaining": 4,
    "total": 5
  },
  "leaderboard": {
    "metric": "daily_wins",
    "period": "daily",
    "entries": [
      {
        "userId": "player-7",
        "displayName": "Гравець #0042",
        "shortId": "er-7",
        "metricValue": 14,
        "rank": 1,
        "period": "2026-02-16"
      }
    ]
  },
  "config": {
    "roundDeadlineSeconds": 5,
    "winsToVictory": 3,
    "matchmakingTimeoutSeconds": 6,
    "moves": ["WATERMELON", "SCISSORS", "LEAF", "SPOON", "FORK"],
    "displayName": {
      "minLength": 2,
      "maxLength": 20,
      "cooldownHours": 24
    }
  }
}
```

### `GET /api/events?userId={userId}`
Server-Sent Events stream. Event payload shape:
```json
{
  "type": "MATCH_FOUND",
  "at": "2026-02-16T11:21:44.123Z",
  "payload": {}
}
```

Supported event types:
- `MATCH_REQUESTED`
- `MATCH_FOUND`
- `BOT_ASSIGNED`
- `ROUND_STARTED`
- `MOVE_SUBMITTED`
- `ROUND_RESOLVED`
- `MATCH_FINISHED`
- `REWARDS_GRANTED`
- `REMATCH_OFFERED`
- `REMATCH_ACCEPTED`
- `MATCH_STATE`
- `DAILY_LIMIT_UPDATED`
- `LEADERBOARD_UPDATED`

## 2) Profile / Display Name

### `GET /api/me/profile?userId={userId}`
Returns current display name profile.

### `PATCH /api/me/profile`
Updates display name.

Request:
```json
{
  "userId": "player-1",
  "display_name": "Марко"
}
```

Or fallback name:
```json
{
  "userId": "player-1",
  "use_fallback": true
}
```

Validation errors:
- `400 DISPLAY_NAME_INVALID`
- `429 DISPLAY_NAME_RATE_LIMIT`

## 3) Matchmaking

### `POST /api/matchmaking/request`
Creates match request and starts PVP search.

Request:
```json
{
  "userId": "player-1"
}
```

Response `200`:
```json
{
  "requestId": "req_17",
  "status": "SEARCHING",
  "matchmakingTimeoutSeconds": 6
}
```

Errors:
- `409` if user already has active request/match
- `429` if daily limit exceeded

## 4) Match state

### `GET /api/users/{userId}/active-match`
Returns latest non-expired match for reconnect flow.

Response `200`:
```json
{
  "match": null
}
```
or
```json
{
  "match": {
    "matchId": "match_22",
    "mode": "PVE",
    "status": "ACTIVE",
    "players": ["player-1", "bot:adaptive"],
    "score": {
      "player-1": 1,
      "bot:adaptive": 0
    },
    "currentRound": {
      "roundIndex": 2,
      "phase": "COMMIT",
      "deadlineAt": "2026-02-16T11:24:40.100Z",
      "selectionsLocked": {
        "player-1": true,
        "bot:adaptive": false
      }
    }
  }
}
```

### `GET /api/matches/{matchId}`
Returns full authoritative match snapshot.
Important fields:
- `playersInfo[].displayNameSnapshot` is fixed for this match history
- `playersInfo[].displayNameCurrent` reflects current profile
- `winnerDisplayNameSnapshot` is the winner name at match time

### `GET /api/matches/{matchId}/events`
Returns append-only match event log (for dispute investigation).

## 5) Round commit/reveal

### `POST /api/matches/{matchId}/rounds/{roundIndex}/commit`
Two-phase anti-cheat (server stores hidden move until reveal).

Request:
```json
{
  "userId": "player-1",
  "move": "LEAF"
}
```

Response `200`:
```json
{
  "accepted": true,
  "phase": "COMMIT"
}
```

Errors:
- `400` invalid move or wrong round
- `409` round is no longer in commit phase

## 6) Rematch

### `POST /api/matches/{matchId}/rematch/offer`
One-tap rematch offer for same opponent.

Request:
```json
{
  "userId": "player-1"
}
```

Response `200`:
```json
{
  "status": "PENDING"
}
```

If both players offer/accept, server creates new match:
```json
{
  "status": "CREATED",
  "rematchMatchId": "match_23"
}
```

Errors:
- `429` if any participant exceeded daily limit

## 7) Leaderboard + Analytics

### `GET /api/leaderboard?metric=daily_wins&period=daily`
Returns leaderboard placeholder with pluggable metric.

### `GET /api/analytics/events?limit=200`
Returns lightweight event stream (for QA/BI integration).

### `POST /api/analytics/client-event`
Client-side analytics event (e.g. button clicks).

Request:
```json
{
  "userId": "player-1",
  "event_type": "BUTTON_CLICK",
  "payload": {
    "buttonId": "start-battle",
    "screen": "lobby"
  }
}
```

### `GET /api/analytics/events.csv?limit=5000`
Downloads analytics events as CSV.

### `GET /analytics.html`
Separate analytics page for manual inspection in browser.

## 8) Domain constraints in contract
- Outcome is deterministic: `resolveRound(moveA, moveB)` is pure and stable.
- Round deadline is server-authoritative.
- Auto-pick is server-side only.
- Duel finishes exactly when one side reaches 3 round wins.
- Draw round does not change score; next round starts automatically.
- Rematch always creates a new `matchId`.
- Match history uses fixed display name snapshots.
