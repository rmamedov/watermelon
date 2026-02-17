# wind_game_client

Dart/Flutter SDK для бекенду гри "Кавун, Ножиці, Листок [Дуелі]".

Пакет покриває:
- профіль і display name
- матчмейкінг, матчі, раунди, реванш
- leaderboard
- realtime події через SSE (`/api/events`)
- analytics JSON + CSV

## Installation

### 1) Локально через path

```yaml
dependencies:
  wind_game_client:
    path: ../wind_game_client
```

### 2) Через архів

Розпакуй пакет і підключи як `path` dependency у своєму Flutter проєкті.

## Quick Start

```dart
import 'package:wind_game_client/wind_game_client.dart';

final client = WindGameClient(
  baseUrl: 'https://138-68-81-94.local-ip.sh',
);

Future<void> run() async {
  const userId = 'flutter-player-1';

  final bootstrap = await client.getBootstrap(userId: userId);
  print('Hi, ${bootstrap.profile.displayName}');

  final matchmaking = await client.requestMatchmaking(userId: userId);
  print('request: ${matchmaking.requestId}');

  final sub = client.connectEvents(userId: userId).listen((event) {
    print('[${event.type}] ${event.payload}');
  });

  await Future<void>.delayed(const Duration(seconds: 20));
  await sub.cancel();
  client.close();
}
```

## Main Methods

### Profile
- `getProfile(userId: ...)`
- `updateProfile(userId: ..., displayName: ...)`
- `updateProfile(userId: ..., useFallback: true)`

### Game Flow
- `getBootstrap(userId: ...)`
- `requestMatchmaking(userId: ...)`
- `getActiveMatch(userId: ...)`
- `getMatch(matchId: ..., viewerUserId: ...)`
- `submitMove(matchId: ..., roundIndex: ..., userId: ..., move: ...)`
- `offerRematch(matchId: ..., userId: ...)`
- `connectEvents(userId: ...)` (SSE)

### Analytics
- `trackClientEvent(userId: ..., eventType: ..., payload: ...)`
- `getAnalyticsEvents(limit: ...)`
- `downloadAnalyticsCsv(limit: ...)`
- `buildAnalyticsCsvUri(limit: ...)`

## Error Handling

Всі HTTP-помилки кидаються як `WindGameApiException`:

```dart
try {
  await client.updateProfile(userId: 'u1', displayName: 'x');
} on WindGameApiException catch (e) {
  print(e.statusCode);
  print(e.code);
  print(e.message);
  print(e.details);
}
```

## Notes

- `connectEvents` повертає stream із SSE-подіями. Якщо з'єднання закрилось, відкрий stream повторно.
- Пакет не тримає стан користувача; state management робиться у Flutter застосунку.
