import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'api_exception.dart';
import 'models.dart';

class WindGameClient {
  WindGameClient({
    required String baseUrl,
    http.Client? httpClient,
  })  : _baseUri = Uri.parse(baseUrl),
        _http = httpClient ?? http.Client(),
        _ownsHttpClient = httpClient == null;

  final Uri _baseUri;
  final http.Client _http;
  final bool _ownsHttpClient;

  void close() {
    if (_ownsHttpClient) {
      _http.close();
    }
  }

  Future<Map<String, dynamic>> getContracts() {
    return _requestJson(
      method: 'GET',
      path: '/api/contracts',
    );
  }

  Future<Map<String, dynamic>> getStateMachine() {
    return _requestJson(
      method: 'GET',
      path: '/api/state-machine',
    );
  }

  Future<BootstrapResponse> getBootstrap({required String userId}) async {
    final json = await _requestJson(
      method: 'GET',
      path: '/api/bootstrap',
      queryParameters: {'userId': userId},
    );

    return BootstrapResponse.fromJson(json);
  }

  Future<ProfileData> getProfile({required String userId}) async {
    final json = await _requestJson(
      method: 'GET',
      path: '/api/me/profile',
      queryParameters: {'userId': userId},
    );

    return ProfileData.fromJson(json);
  }

  Future<ProfileData> updateProfile({
    required String userId,
    String? displayName,
    bool useFallback = false,
  }) async {
    if (!useFallback && (displayName == null || displayName.trim().isEmpty)) {
      throw ArgumentError('displayName is required when useFallback=false');
    }

    final body = <String, dynamic>{
      'userId': userId,
      if (useFallback) 'use_fallback': true,
      if (!useFallback) 'display_name': displayName,
    };

    final json = await _requestJson(
      method: 'PATCH',
      path: '/api/me/profile',
      body: body,
    );

    return ProfileData.fromJson(json);
  }

  Future<MatchmakingRequestResult> requestMatchmaking({required String userId}) async {
    final json = await _requestJson(
      method: 'POST',
      path: '/api/matchmaking/request',
      body: {'userId': userId},
    );

    return MatchmakingRequestResult.fromJson(json);
  }

  Future<MatchData?> getActiveMatch({required String userId}) async {
    final safeUserId = Uri.encodeComponent(userId);
    final json = await _requestJson(
      method: 'GET',
      path: '/api/users/$safeUserId/active-match',
    );

    return ActiveMatchResult.fromJson(json).match;
  }

  Future<MatchData> getMatch({
    required String matchId,
    String? viewerUserId,
  }) async {
    final safeMatchId = Uri.encodeComponent(matchId);
    final json = await _requestJson(
      method: 'GET',
      path: '/api/matches/$safeMatchId',
      queryParameters: {
        if (viewerUserId != null) 'userId': viewerUserId,
      },
    );

    return MatchData.fromJson(json);
  }

  Future<List<MatchLogEvent>> getMatchEvents({required String matchId}) async {
    final safeMatchId = Uri.encodeComponent(matchId);
    final json = await _requestJson(
      method: 'GET',
      path: '/api/matches/$safeMatchId/events',
    );

    final rawEvents = json['events'];
    if (rawEvents is! List) {
      return const [];
    }

    return rawEvents
        .map((event) => MatchLogEvent.fromJson(_coerceJsonMap(event)))
        .toList(growable: false);
  }

  Future<RoundCommitResult> submitMove({
    required String matchId,
    required int roundIndex,
    required String userId,
    required String move,
  }) async {
    final safeMatchId = Uri.encodeComponent(matchId);
    final json = await _requestJson(
      method: 'POST',
      path: '/api/matches/$safeMatchId/rounds/$roundIndex/commit',
      body: {
        'userId': userId,
        'move': move,
      },
    );

    return RoundCommitResult.fromJson(json);
  }

  Future<RematchResult> offerRematch({
    required String matchId,
    required String userId,
  }) async {
    final safeMatchId = Uri.encodeComponent(matchId);
    final json = await _requestJson(
      method: 'POST',
      path: '/api/matches/$safeMatchId/rematch/offer',
      body: {
        'userId': userId,
      },
    );

    return RematchResult.fromJson(json);
  }

  Future<LeaderboardData> getLeaderboard({
    String? metric,
    String? period,
  }) async {
    final json = await _requestJson(
      method: 'GET',
      path: '/api/leaderboard',
      queryParameters: {
        if (metric != null && metric.isNotEmpty) 'metric': metric,
        if (period != null && period.isNotEmpty) 'period': period,
      },
    );

    return LeaderboardData.fromJson(json);
  }

  Future<List<AnalyticsEvent>> getAnalyticsEvents({
    int limit = 200,
    String? source,
    String? eventType,
    String? actorUserId,
  }) async {
    final json = await _requestJson(
      method: 'GET',
      path: '/api/analytics/events',
      queryParameters: {
        'limit': '$limit',
        if (source != null && source.isNotEmpty) 'source': source,
        if (eventType != null && eventType.isNotEmpty) 'eventType': eventType,
        if (actorUserId != null && actorUserId.isNotEmpty) 'actorUserId': actorUserId,
      },
    );

    return AnalyticsEventsResult.fromJson(json).events;
  }

  Future<bool> trackClientEvent({
    required String userId,
    required String eventType,
    Map<String, dynamic> payload = const {},
  }) async {
    final json = await _requestJson(
      method: 'POST',
      path: '/api/analytics/client-event',
      body: {
        'userId': userId,
        'event_type': eventType,
        'payload': payload,
      },
    );

    return json['accepted'] == true;
  }

  Uri buildAnalyticsCsvUri({
    int limit = 5000,
    String? source,
    String? eventType,
    String? actorUserId,
  }) {
    return _buildUri(
      '/api/analytics/events.csv',
      queryParameters: {
        'limit': '$limit',
        if (source != null && source.isNotEmpty) 'source': source,
        if (eventType != null && eventType.isNotEmpty) 'eventType': eventType,
        if (actorUserId != null && actorUserId.isNotEmpty) 'actorUserId': actorUserId,
      },
    );
  }

  Future<String> downloadAnalyticsCsv({
    int limit = 5000,
    String? source,
    String? eventType,
    String? actorUserId,
  }) {
    return _requestText(
      method: 'GET',
      path: '/api/analytics/events.csv',
      queryParameters: {
        'limit': '$limit',
        if (source != null && source.isNotEmpty) 'source': source,
        if (eventType != null && eventType.isNotEmpty) 'eventType': eventType,
        if (actorUserId != null && actorUserId.isNotEmpty) 'actorUserId': actorUserId,
      },
    );
  }

  Stream<RealtimeEnvelope> connectEvents({required String userId}) async* {
    final request = http.Request(
      'GET',
      _buildUri('/api/events', queryParameters: {'userId': userId}),
    );

    final streamedResponse = await _http.send(request);
    if (!_isSuccess(streamedResponse.statusCode)) {
      final body = await streamedResponse.stream.bytesToString();
      throw _parseException(streamedResponse.statusCode, body);
    }

    var dataBuffer = StringBuffer();

    await for (final line in streamedResponse.stream
        .transform(utf8.decoder)
        .transform(const LineSplitter())) {
      if (line.isEmpty) {
        if (dataBuffer.isEmpty) {
          continue;
        }

        final eventData = dataBuffer.toString();
        dataBuffer = StringBuffer();
        final decoded = _safeDecodeJsonMap(eventData);
        if (decoded != null) {
          yield RealtimeEnvelope.fromJson(decoded);
        }
        continue;
      }

      if (line.startsWith(':')) {
        continue;
      }

      if (line.startsWith('data:')) {
        final chunk = line.substring(5).trimLeft();
        if (dataBuffer.isNotEmpty) {
          dataBuffer.write('\n');
        }
        dataBuffer.write(chunk);
      }
    }
  }

  Future<Map<String, dynamic>> _requestJson({
    required String method,
    required String path,
    Map<String, String>? queryParameters,
    Object? body,
  }) async {
    final request = http.Request(
      method,
      _buildUri(path, queryParameters: queryParameters),
    );

    request.headers['Content-Type'] = 'application/json';
    if (body != null) {
      request.body = jsonEncode(body);
    }

    final response = await _http.send(request);
    final responseText = await response.stream.bytesToString();

    if (!_isSuccess(response.statusCode)) {
      throw _parseException(response.statusCode, responseText);
    }

    if (responseText.trim().isEmpty) {
      return <String, dynamic>{};
    }

    final decoded = _safeDecodeJsonMap(responseText);
    if (decoded == null) {
      throw WindGameApiException(
        statusCode: response.statusCode,
        code: 'INVALID_RESPONSE',
        message: 'Server returned non-JSON payload for $method $path.',
      );
    }

    return decoded;
  }

  Future<String> _requestText({
    required String method,
    required String path,
    Map<String, String>? queryParameters,
  }) async {
    final request = http.Request(
      method,
      _buildUri(path, queryParameters: queryParameters),
    );

    final response = await _http.send(request);
    final responseText = await response.stream.bytesToString();

    if (!_isSuccess(response.statusCode)) {
      throw _parseException(response.statusCode, responseText);
    }

    return responseText;
  }

  Uri _buildUri(String path, {Map<String, String>? queryParameters}) {
    final resolved = _baseUri.resolve(path);
    if (queryParameters == null || queryParameters.isEmpty) {
      return resolved;
    }

    final mergedQuery = <String, String>{
      ...resolved.queryParameters,
      ...queryParameters,
    };

    return resolved.replace(queryParameters: mergedQuery);
  }

  bool _isSuccess(int statusCode) {
    return statusCode >= 200 && statusCode < 300;
  }

  WindGameApiException _parseException(int statusCode, String body) {
    final map = _safeDecodeJsonMap(body);
    if (map == null) {
      return WindGameApiException(
        statusCode: statusCode,
        code: 'HTTP_ERROR',
        message: body.trim().isEmpty ? 'HTTP $statusCode' : body.trim(),
      );
    }

    return WindGameApiException(
      statusCode: statusCode,
      code: map['code']?.toString() ?? 'HTTP_ERROR',
      message: map['error']?.toString() ?? 'HTTP $statusCode',
      details: _asErrorDetails(map['details']),
    );
  }

  Map<String, dynamic>? _safeDecodeJsonMap(String raw) {
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map<String, dynamic>) {
        return decoded;
      }

      if (decoded is Map) {
        return decoded.map((key, value) => MapEntry(key.toString(), value));
      }

      return null;
    } catch (_) {
      return null;
    }
  }

  Map<String, dynamic>? _asErrorDetails(Object? value) {
    if (value is Map<String, dynamic>) {
      return value;
    }

    if (value is Map) {
      return value.map((key, val) => MapEntry(key.toString(), val));
    }

    return null;
  }

  Map<String, dynamic> _coerceJsonMap(Object? value) {
    if (value is Map<String, dynamic>) {
      return value;
    }

    if (value is Map) {
      return value.map((key, val) => MapEntry(key.toString(), val));
    }

    return <String, dynamic>{};
  }
}
