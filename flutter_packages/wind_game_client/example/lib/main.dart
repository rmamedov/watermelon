import 'package:wind_game_client/wind_game_client.dart';

Future<void> main() async {
  final client = WindGameClient(baseUrl: 'https://138-68-81-94.local-ip.sh');

  try {
    const userId = 'flutter-example-user';
    final profile = await client.getProfile(userId: userId);
    print('Display name: ${profile.displayName}');

    final leaderboard = await client.getLeaderboard();
    print('Leaderboard entries: ${leaderboard.entries.length}');
  } finally {
    client.close();
  }
}
