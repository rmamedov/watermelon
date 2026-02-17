import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:test/test.dart';
import 'package:wind_game_client/wind_game_client.dart';

void main() {
  test('parses bootstrap response', () async {
    final mockClient = MockClient((request) async {
      if (request.url.path == '/api/bootstrap') {
        return http.Response(
          jsonEncode({
            'user': {
              'userId': 'u1',
              'currency': 10,
              'winStreak': 1,
              'badges': ['streak_3'],
            },
            'profile': {
              'user_id': 'u1',
              'display_name': 'Марко',
              'display_name_source': 'user',
              'display_name_updated_at': null,
              'display_name_next_change_at': null,
              'display_name_change_cooldown_hours': 24,
              'short_id': '0001',
            },
            'dailyLimit': {
              'date': '2026-02-16',
              'duelsPlayed': 0,
              'remaining': 5,
              'total': 5,
            },
            'leaderboard': {
              'metric': 'daily_wins',
              'period': '2026-02-16',
              'entries': [],
            },
            'config': {
              'roundDeadlineSeconds': 5,
              'winsToVictory': 3,
              'matchmakingTimeoutSeconds': 6,
              'moves': ['WATERMELON'],
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }

      return http.Response('Not found', 404);
    });

    final sdk = WindGameClient(
      baseUrl: 'https://example.com',
      httpClient: mockClient,
    );

    final bootstrap = await sdk.getBootstrap(userId: 'u1');
    expect(bootstrap.profile.displayName, 'Марко');
    expect(bootstrap.dailyLimit.remaining, 5);
    expect(bootstrap.config.winsToVictory, 3);
  });

  test('builds analytics CSV URI', () {
    final sdk = WindGameClient(baseUrl: 'https://example.com');
    final uri = sdk.buildAnalyticsCsvUri(limit: 100, source: 'client');

    expect(uri.toString(), 'https://example.com/api/analytics/events.csv?limit=100&source=client');
  });
}
