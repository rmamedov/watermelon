Map<String, dynamic> _asMap(Object? value) {
  if (value is Map<String, dynamic>) {
    return value;
  }

  if (value is Map) {
    return value.map((key, val) => MapEntry(key.toString(), val));
  }

  return <String, dynamic>{};
}

List<Map<String, dynamic>> _asMapList(Object? value) {
  if (value is! List) {
    return const [];
  }

  return value.map((item) => _asMap(item)).toList(growable: false);
}

List<String> _asStringList(Object? value) {
  if (value is! List) {
    return const [];
  }

  return value.map((item) => item.toString()).toList(growable: false);
}

String _asString(Object? value, {String fallback = ''}) {
  return value?.toString() ?? fallback;
}

String? _asNullableString(Object? value) {
  if (value == null) {
    return null;
  }

  final safe = value.toString();
  if (safe.isEmpty) {
    return null;
  }

  return safe;
}

int _asInt(Object? value, {int fallback = 0}) {
  if (value is int) {
    return value;
  }

  if (value is num) {
    return value.toInt();
  }

  if (value is String) {
    return int.tryParse(value) ?? fallback;
  }

  return fallback;
}

bool _asBool(Object? value, {bool fallback = false}) {
  if (value is bool) {
    return value;
  }

  if (value is num) {
    return value != 0;
  }

  if (value is String) {
    final lower = value.toLowerCase();
    if (lower == 'true' || lower == '1') {
      return true;
    }

    if (lower == 'false' || lower == '0') {
      return false;
    }
  }

  return fallback;
}

class BootstrapResponse {
  BootstrapResponse({
    required this.user,
    required this.profile,
    required this.dailyLimit,
    required this.leaderboard,
    required this.config,
  });

  final BootstrapUser user;
  final ProfileData profile;
  final DailyLimitData dailyLimit;
  final LeaderboardData leaderboard;
  final PublicConfigData config;

  factory BootstrapResponse.fromJson(Map<String, dynamic> json) {
    return BootstrapResponse(
      user: BootstrapUser.fromJson(_asMap(json['user'])),
      profile: ProfileData.fromJson(_asMap(json['profile'])),
      dailyLimit: DailyLimitData.fromJson(_asMap(json['dailyLimit'])),
      leaderboard: LeaderboardData.fromJson(_asMap(json['leaderboard'])),
      config: PublicConfigData.fromJson(_asMap(json['config'])),
    );
  }
}

class BootstrapUser {
  BootstrapUser({
    required this.userId,
    required this.currency,
    required this.winStreak,
    required this.badges,
    this.displayName,
    this.displayNameSource,
    this.displayNameUpdatedAt,
  });

  final String userId;
  final int currency;
  final int winStreak;
  final List<String> badges;
  final String? displayName;
  final String? displayNameSource;
  final String? displayNameUpdatedAt;

  factory BootstrapUser.fromJson(Map<String, dynamic> json) {
    return BootstrapUser(
      userId: _asString(json['userId']),
      currency: _asInt(json['currency']),
      winStreak: _asInt(json['winStreak']),
      badges: _asStringList(json['badges']),
      displayName: _asNullableString(json['displayName']),
      displayNameSource: _asNullableString(json['displayNameSource']),
      displayNameUpdatedAt: _asNullableString(json['displayNameUpdatedAt']),
    );
  }
}

class ProfileData {
  ProfileData({
    required this.userId,
    required this.displayName,
    required this.displayNameSource,
    this.displayNameUpdatedAt,
    this.displayNameNextChangeAt,
    required this.displayNameChangeCooldownHours,
    required this.shortId,
  });

  final String userId;
  final String displayName;
  final String displayNameSource;
  final String? displayNameUpdatedAt;
  final String? displayNameNextChangeAt;
  final int displayNameChangeCooldownHours;
  final String shortId;

  factory ProfileData.fromJson(Map<String, dynamic> json) {
    return ProfileData(
      userId: _asString(json['user_id']),
      displayName: _asString(json['display_name']),
      displayNameSource: _asString(json['display_name_source']),
      displayNameUpdatedAt: _asNullableString(json['display_name_updated_at']),
      displayNameNextChangeAt: _asNullableString(json['display_name_next_change_at']),
      displayNameChangeCooldownHours: _asInt(json['display_name_change_cooldown_hours']),
      shortId: _asString(json['short_id']),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'user_id': userId,
      'display_name': displayName,
      'display_name_source': displayNameSource,
      'display_name_updated_at': displayNameUpdatedAt,
      'display_name_next_change_at': displayNameNextChangeAt,
      'display_name_change_cooldown_hours': displayNameChangeCooldownHours,
      'short_id': shortId,
    };
  }
}

class DailyLimitData {
  DailyLimitData({
    required this.date,
    required this.duelsPlayed,
    required this.remaining,
    required this.total,
  });

  final String date;
  final int duelsPlayed;
  final int remaining;
  final int total;

  factory DailyLimitData.fromJson(Map<String, dynamic> json) {
    return DailyLimitData(
      date: _asString(json['date']),
      duelsPlayed: _asInt(json['duelsPlayed']),
      remaining: _asInt(json['remaining']),
      total: _asInt(json['total']),
    );
  }
}

class DisplayNameRules {
  DisplayNameRules({
    required this.minLength,
    required this.maxLength,
    required this.cooldownHours,
  });

  final int minLength;
  final int maxLength;
  final int cooldownHours;

  factory DisplayNameRules.fromJson(Map<String, dynamic> json) {
    return DisplayNameRules(
      minLength: _asInt(json['minLength']),
      maxLength: _asInt(json['maxLength']),
      cooldownHours: _asInt(json['cooldownHours']),
    );
  }
}

class PublicConfigData {
  PublicConfigData({
    required this.roundDeadlineSeconds,
    required this.winsToVictory,
    required this.matchmakingTimeoutSeconds,
    required this.moves,
    this.displayName,
  });

  final int roundDeadlineSeconds;
  final int winsToVictory;
  final int matchmakingTimeoutSeconds;
  final List<String> moves;
  final DisplayNameRules? displayName;

  factory PublicConfigData.fromJson(Map<String, dynamic> json) {
    final displayNameJson = _asMap(json['displayName']);

    return PublicConfigData(
      roundDeadlineSeconds: _asInt(json['roundDeadlineSeconds']),
      winsToVictory: _asInt(json['winsToVictory']),
      matchmakingTimeoutSeconds: _asInt(json['matchmakingTimeoutSeconds']),
      moves: _asStringList(json['moves']),
      displayName: displayNameJson.isEmpty ? null : DisplayNameRules.fromJson(displayNameJson),
    );
  }
}

class LeaderboardData {
  LeaderboardData({
    required this.metric,
    required this.period,
    required this.entries,
  });

  final String metric;
  final String period;
  final List<LeaderboardEntryData> entries;

  factory LeaderboardData.fromJson(Map<String, dynamic> json) {
    return LeaderboardData(
      metric: _asString(json['metric']),
      period: _asString(json['period']),
      entries: _asMapList(json['entries'])
          .map((entry) => LeaderboardEntryData.fromJson(entry))
          .toList(growable: false),
    );
  }
}

class LeaderboardEntryData {
  LeaderboardEntryData({
    required this.userId,
    required this.displayName,
    required this.shortId,
    required this.metricValue,
    required this.rank,
    required this.period,
  });

  final String userId;
  final String displayName;
  final String shortId;
  final int metricValue;
  final int rank;
  final String period;

  factory LeaderboardEntryData.fromJson(Map<String, dynamic> json) {
    return LeaderboardEntryData(
      userId: _asString(json['userId']),
      displayName: _asString(json['displayName']),
      shortId: _asString(json['shortId']),
      metricValue: _asInt(json['metricValue']),
      rank: _asInt(json['rank']),
      period: _asString(json['period']),
    );
  }
}

class MatchmakingRequestResult {
  MatchmakingRequestResult({
    required this.requestId,
    required this.status,
    required this.matchmakingTimeoutSeconds,
  });

  final String requestId;
  final String status;
  final int matchmakingTimeoutSeconds;

  factory MatchmakingRequestResult.fromJson(Map<String, dynamic> json) {
    return MatchmakingRequestResult(
      requestId: _asString(json['requestId']),
      status: _asString(json['status']),
      matchmakingTimeoutSeconds: _asInt(json['matchmakingTimeoutSeconds']),
    );
  }
}

class ActiveMatchResult {
  ActiveMatchResult({required this.match});

  final MatchData? match;

  factory ActiveMatchResult.fromJson(Map<String, dynamic> json) {
    final matchJson = json['match'];
    return ActiveMatchResult(
      match: matchJson == null ? null : MatchData.fromJson(_asMap(matchJson)),
    );
  }
}

class PlayerInfoData {
  PlayerInfoData({
    required this.userId,
    required this.isBot,
    required this.shortId,
    this.displayNameSnapshot,
    this.displayNameCurrent,
  });

  final String userId;
  final bool isBot;
  final String shortId;
  final String? displayNameSnapshot;
  final String? displayNameCurrent;

  factory PlayerInfoData.fromJson(Map<String, dynamic> json) {
    return PlayerInfoData(
      userId: _asString(json['userId']),
      isBot: _asBool(json['isBot']),
      shortId: _asString(json['shortId']),
      displayNameSnapshot: _asNullableString(json['displayNameSnapshot']),
      displayNameCurrent: _asNullableString(json['displayNameCurrent']),
    );
  }
}

class MatchData {
  MatchData._(this.raw);

  final Map<String, dynamic> raw;

  factory MatchData.fromJson(Map<String, dynamic> json) {
    return MatchData._(_asMap(json));
  }

  String get matchId => _asString(raw['matchId']);
  String get mode => _asString(raw['mode']);
  String get status => _asString(raw['status']);
  List<String> get players => _asStringList(raw['players']);
  String? get winnerId => _asNullableString(raw['winnerId']);
  String? get winnerDisplayNameSnapshot => _asNullableString(raw['winnerDisplayNameSnapshot']);

  Map<String, int> get score {
    final scoreMap = _asMap(raw['score']);
    return scoreMap.map((key, value) => MapEntry(key, _asInt(value)));
  }

  List<PlayerInfoData> get playersInfo {
    return _asMapList(raw['playersInfo'])
        .map((item) => PlayerInfoData.fromJson(item))
        .toList(growable: false);
  }

  Map<String, dynamic>? get currentRound {
    final data = raw['currentRound'];
    if (data == null) {
      return null;
    }

    return _asMap(data);
  }

  List<Map<String, dynamic>> get rounds {
    return _asMapList(raw['rounds']);
  }

  int get winsToVictory => _asInt(raw['winsToVictory']);

  Map<String, dynamic> toJson() {
    return raw;
  }
}

class MatchLogEvent {
  MatchLogEvent({
    required this.type,
    required this.at,
    required this.payload,
  });

  final String type;
  final String at;
  final Map<String, dynamic> payload;

  DateTime? get atDateTime => DateTime.tryParse(at);

  factory MatchLogEvent.fromJson(Map<String, dynamic> json) {
    return MatchLogEvent(
      type: _asString(json['type']),
      at: _asString(json['at']),
      payload: _asMap(json['payload']),
    );
  }
}

class RoundCommitResult {
  RoundCommitResult({
    required this.accepted,
    required this.phase,
  });

  final bool accepted;
  final String phase;

  factory RoundCommitResult.fromJson(Map<String, dynamic> json) {
    return RoundCommitResult(
      accepted: _asBool(json['accepted']),
      phase: _asString(json['phase']),
    );
  }
}

class RematchResult {
  RematchResult({
    required this.status,
    this.rematchMatchId,
  });

  final String status;
  final String? rematchMatchId;

  factory RematchResult.fromJson(Map<String, dynamic> json) {
    return RematchResult(
      status: _asString(json['status']),
      rematchMatchId: _asNullableString(json['rematchMatchId']),
    );
  }
}

class RealtimeEnvelope {
  RealtimeEnvelope({
    required this.type,
    required this.at,
    required this.payload,
  });

  final String type;
  final String at;
  final Map<String, dynamic> payload;

  DateTime? get atDateTime => DateTime.tryParse(at);

  factory RealtimeEnvelope.fromJson(Map<String, dynamic> json) {
    return RealtimeEnvelope(
      type: _asString(json['type']),
      at: _asString(json['at']),
      payload: _asMap(json['payload']),
    );
  }
}

class AnalyticsEvent {
  AnalyticsEvent({
    required this.eventId,
    required this.at,
    required this.eventType,
    required this.source,
    this.actorUserId,
    this.subjectUserId,
    this.matchId,
    this.roundIndex,
    required this.payload,
  });

  final String eventId;
  final String at;
  final String eventType;
  final String source;
  final String? actorUserId;
  final String? subjectUserId;
  final String? matchId;
  final int? roundIndex;
  final Map<String, dynamic> payload;

  DateTime? get atDateTime => DateTime.tryParse(at);

  factory AnalyticsEvent.fromJson(Map<String, dynamic> json) {
    return AnalyticsEvent(
      eventId: _asString(json['eventId']),
      at: _asString(json['at']),
      eventType: _asString(json['eventType']),
      source: _asString(json['source']),
      actorUserId: _asNullableString(json['actorUserId']),
      subjectUserId: _asNullableString(json['subjectUserId']),
      matchId: _asNullableString(json['matchId']),
      roundIndex: json['roundIndex'] == null ? null : _asInt(json['roundIndex']),
      payload: _asMap(json['payload']),
    );
  }
}

class AnalyticsEventsResult {
  AnalyticsEventsResult({required this.events});

  final List<AnalyticsEvent> events;

  factory AnalyticsEventsResult.fromJson(Map<String, dynamic> json) {
    return AnalyticsEventsResult(
      events: _asMapList(json['events'])
          .map((item) => AnalyticsEvent.fromJson(item))
          .toList(growable: false),
    );
  }
}
