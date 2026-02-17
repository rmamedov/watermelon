# State Machine Spec

## Match state machine

States:
- `SEARCHING` - matchmaking request created.
- `ACTIVE` - match running with authoritative server rounds.
- `FINISHED` - winner defined, rewards granted.
- `EXPIRED` - reconnect TTL passed for finished match.

Transitions:
1. `SEARCHING -> ACTIVE`
- Trigger: `MATCH_FOUND` (PVP) or `BOT_ASSIGNED` (PVE fallback after timeout).

2. `ACTIVE -> FINISHED`
- Trigger: one participant reaches `winsToVictory` (default `3`).

3. `FINISHED -> EXPIRED`
- Trigger: server TTL cleanup for reconnect cache.

Guard conditions:
- Daily limit must allow new match before `SEARCHING -> ACTIVE`.
- Matchmaking race is atomic: request can be claimed only once.

## Round state machine

States:
- `COMMIT` - players submit hidden moves before deadline.
- `REVEAL` - server reveals both moves and round outcome.
- `CLOSED` - reveal window ended; next round starts or match finishes.

Transitions:
1. `COMMIT -> REVEAL`
- Trigger A: all participants committed before deadline.
- Trigger B: deadline reached, missing commits auto-picked server-side.

2. `REVEAL -> CLOSED`
- Trigger: reveal duration elapsed.

3. `CLOSED -> COMMIT` (new round)
- Trigger: no match winner yet.

Terminal condition:
- If after `CLOSED` any score equals `winsToVictory`, match transitions to `FINISHED`.

## Draw handling
- If `resolveRound` returns `draw`, score stays unchanged.
- Server starts next round automatically.
- Consecutive draws are tracked for anti-AFK hint events.

## Determinism guarantees
- `resolveRound(moveA, moveB)` pure function with fixed matrix.
- Random choices (bot move, auto-pick) use deterministic seeded RNG per match.
- Timers are evaluated only by server tick loop.
