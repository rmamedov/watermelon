import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { MOVES, resolveRound } from '../domain/moves.js';
import { chooseAdaptiveBotMove } from '../domain/bot.js';
import { createDeterministicRng, hashStringToSeed, randomInt } from '../domain/rng.js';
import { buildFallbackDisplayName, validateDisplayName } from '../domain/display-name.js';
import { DomainEvents, MatchMode, MatchStatus, RoundPhase } from '../domain/state-machine.js';
import { LeaderboardService } from './leaderboard-service.js';

function isoTime(timestamp) {
  return new Date(timestamp).toISOString();
}

function todayKey(timestamp) {
  return isoTime(timestamp).slice(0, 10);
}

function isBotUser(userId) {
  return userId.startsWith('bot:');
}

function getBotDisplayName(botId) {
  if (botId === 'bot:adaptive') {
    return 'Бот: Ложкар';
  }

  return 'Бот';
}

function pickMove(rng) {
  return MOVES[randomInt(rng, MOVES.length)];
}

function mapFromObject(object) {
  return new Map(Object.entries(object || {}));
}

function csvEscape(value) {
  const raw = value == null ? '' : String(value);
  const escaped = raw.replace(/"/g, '""');
  return `"${escaped}"`;
}

class HttpError extends Error {
  constructor(status, message, { code = 'GENERIC_ERROR', details = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class GameService {
  constructor({ configOverrides = {}, nowFn = () => Date.now(), persistence = {} } = {}) {
    this.config = loadConfig(configOverrides);
    this.nowFn = nowFn;
    this.persistence = {
      enabled: Boolean(persistence.enabled),
      filePath: persistence.filePath || path.resolve(process.cwd(), 'runtime-data', 'game-state.json'),
      flushDebounceMs: Number.isFinite(persistence.flushDebounceMs)
        ? Math.max(0, Number(persistence.flushDebounceMs))
        : 100,
    };

    this.users = new Map();
    this.dailyLimits = new Map();
    this.matchRequests = new Map();
    this.matchQueue = [];
    this.matches = new Map();
    this.userActiveMatchId = new Map();
    this.userLastMatchId = new Map();
    this.userActiveRequestId = new Map();
    this.streamSubscribers = new Map();
    this.analyticsEvents = [];
    this.analyticsSequence = 0;
    this.rewardTransactions = [];

    this.requestSequence = 0;
    this.matchSequence = 0;

    this.leaderboardService = new LeaderboardService(this.config.leaderboard);
    this.tickHandle = null;
    this.persistenceFlushHandle = null;

    this.restorePersistentState();
  }

  start() {
    if (this.tickHandle) {
      return;
    }

    this.tickHandle = setInterval(() => {
      this.tick();
    }, this.config.gameplay.tickIntervalMs);
  }

  stop() {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }

    if (this.persistenceFlushHandle) {
      clearTimeout(this.persistenceFlushHandle);
      this.persistenceFlushHandle = null;
    }

    for (const subscribers of this.streamSubscribers.values()) {
      for (const response of subscribers) {
        response.end();
      }
    }
    this.streamSubscribers.clear();
    this.flushPersistenceNow();
  }

  tick() {
    const now = this.nowFn();
    this.expireFinishedMatches(now);
    this.resolveTimedOutRequests(now);
    this.tickMatches(now);
  }

  trimAnalyticsBuffer() {
    const maxStoredEvents = Math.max(1000, this.config.analytics.maxStoredEvents || 50000);
    if (this.analyticsEvents.length > maxStoredEvents) {
      this.analyticsEvents.splice(0, this.analyticsEvents.length - maxStoredEvents);
    }
  }

  buildPersistedSnapshot() {
    return {
      version: 1,
      savedAt: isoTime(this.nowFn()),
      analyticsSequence: this.analyticsSequence,
      requestSequence: this.requestSequence,
      matchSequence: this.matchSequence,
      users: [...this.users.values()].map((user) => ({
        userId: user.userId,
        currency: user.currency,
        winStreak: user.winStreak,
        badges: [...user.badges],
        dailyWinsByDate: [...user.dailyWinsByDate.entries()],
        displayName: user.displayName,
        displayNameSource: user.displayNameSource,
        displayNameUpdatedAt: user.displayNameUpdatedAt,
      })),
      dailyLimits: [...this.dailyLimits.values()].map((record) => ({
        userId: record.userId,
        date: record.date,
        duelsPlayed: record.duelsPlayed,
      })),
      analyticsEvents: this.analyticsEvents.map((event) => ({
        ...event,
        payload: event.payload || {},
      })),
      rewardTransactions: this.rewardTransactions.map((transaction) => ({ ...transaction })),
    };
  }

  restorePersistentState() {
    if (!this.persistence.enabled) {
      return;
    }

    try {
      if (!fs.existsSync(this.persistence.filePath)) {
        return;
      }

      const raw = fs.readFileSync(this.persistence.filePath, 'utf8');
      if (!raw.trim()) {
        return;
      }

      const snapshot = JSON.parse(raw);

      if (Array.isArray(snapshot.users)) {
        const restoredUsers = new Map();
        for (const rawUser of snapshot.users) {
          if (!rawUser?.userId || typeof rawUser.userId !== 'string') {
            continue;
          }

          const dailyWinsByDate = new Map();
          if (Array.isArray(rawUser.dailyWinsByDate)) {
            for (const pair of rawUser.dailyWinsByDate) {
              if (!Array.isArray(pair) || pair.length < 2) {
                continue;
              }

              const [dateKey, value] = pair;
              if (typeof dateKey !== 'string') {
                continue;
              }

              dailyWinsByDate.set(dateKey, Number(value) || 0);
            }
          }

          restoredUsers.set(rawUser.userId, {
            userId: rawUser.userId,
            currency: Number(rawUser.currency) || 0,
            winStreak: Number(rawUser.winStreak) || 0,
            badges: new Set(Array.isArray(rawUser.badges) ? rawUser.badges.filter((value) => typeof value === 'string') : []),
            dailyWinsByDate,
            displayName: typeof rawUser.displayName === 'string' ? rawUser.displayName : null,
            displayNameSource: typeof rawUser.displayNameSource === 'string' ? rawUser.displayNameSource : null,
            displayNameUpdatedAt:
              typeof rawUser.displayNameUpdatedAt === 'number' && Number.isFinite(rawUser.displayNameUpdatedAt)
                ? rawUser.displayNameUpdatedAt
                : null,
          });
        }

        this.users = restoredUsers;
      }

      if (Array.isArray(snapshot.dailyLimits)) {
        const restoredDailyLimits = new Map();
        for (const record of snapshot.dailyLimits) {
          if (!record?.userId || !record?.date) {
            continue;
          }

          const safeRecord = {
            userId: String(record.userId),
            date: String(record.date),
            duelsPlayed: Math.max(0, Number(record.duelsPlayed) || 0),
          };
          restoredDailyLimits.set(`${safeRecord.userId}:${safeRecord.date}`, safeRecord);
        }

        this.dailyLimits = restoredDailyLimits;
      }

      if (Array.isArray(snapshot.analyticsEvents)) {
        this.analyticsEvents = snapshot.analyticsEvents.map((event) => ({
          eventId: event?.eventId || null,
          at: event?.at || isoTime(this.nowFn()),
          eventType: event?.eventType || 'UNKNOWN',
          source: event?.source || 'server',
          actorUserId: event?.actorUserId || null,
          subjectUserId: event?.subjectUserId || null,
          matchId: event?.matchId || null,
          roundIndex: typeof event?.roundIndex === 'number' ? event.roundIndex : null,
          payload: event?.payload || {},
        }));
        this.trimAnalyticsBuffer();
      }

      if (Array.isArray(snapshot.rewardTransactions)) {
        this.rewardTransactions = snapshot.rewardTransactions.map((transaction) => ({ ...transaction }));
      }

      if (Number.isFinite(snapshot.analyticsSequence)) {
        this.analyticsSequence = Math.max(0, Number(snapshot.analyticsSequence));
      } else {
        this.analyticsSequence = this.analyticsEvents.length;
      }

      if (Number.isFinite(snapshot.requestSequence)) {
        this.requestSequence = Math.max(0, Number(snapshot.requestSequence));
      }

      if (Number.isFinite(snapshot.matchSequence)) {
        this.matchSequence = Math.max(0, Number(snapshot.matchSequence));
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to restore persisted game state:', error);
    }
  }

  flushPersistenceNow() {
    if (!this.persistence.enabled) {
      return;
    }

    try {
      const directory = path.dirname(this.persistence.filePath);
      fs.mkdirSync(directory, { recursive: true });

      const snapshot = this.buildPersistedSnapshot();
      const tempPath = `${this.persistence.filePath}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tempPath, this.persistence.filePath);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to persist game state:', error);
    }
  }

  schedulePersistenceFlush() {
    if (!this.persistence.enabled) {
      return;
    }

    if (this.persistence.flushDebounceMs <= 0) {
      this.flushPersistenceNow();
      return;
    }

    if (this.persistenceFlushHandle) {
      return;
    }

    this.persistenceFlushHandle = setTimeout(() => {
      this.persistenceFlushHandle = null;
      this.flushPersistenceNow();
    }, this.persistence.flushDebounceMs);
  }

  ensureUser(userId) {
    if (!userId || typeof userId !== 'string') {
      throw new HttpError(400, 'userId is required');
    }

    if (!this.users.has(userId)) {
      this.users.set(userId, {
        userId,
        currency: 0,
        winStreak: 0,
        badges: new Set(),
        dailyWinsByDate: new Map(),
        displayName: null,
        displayNameSource: null,
        displayNameUpdatedAt: null,
      });
      this.schedulePersistenceFlush();
    }

    return this.users.get(userId);
  }

  getShortUserId(userId) {
    if (!userId) {
      return '';
    }

    return userId.slice(-4);
  }

  getEffectiveDisplayName(userId) {
    if (isBotUser(userId)) {
      return getBotDisplayName(userId);
    }

    const user = this.ensureUser(userId);
    if (user.displayName) {
      return user.displayName;
    }

    return buildFallbackDisplayName(user.userId, this.config.profile);
  }

  ensureDisplayName(userId) {
    const user = this.ensureUser(userId);
    if (user.displayName) {
      return user.displayName;
    }

    user.displayName = buildFallbackDisplayName(user.userId, this.config.profile);
    user.displayNameSource = 'fallback';
    user.displayNameUpdatedAt = null;
    this.schedulePersistenceFlush();
    return user.displayName;
  }

  getProfile(userId) {
    const user = this.ensureUser(userId);
    const cooldownMs = this.config.profile.displayNameChangeCooldownHours * 60 * 60 * 1000;
    const nextAvailableAt = user.displayNameUpdatedAt ? user.displayNameUpdatedAt + cooldownMs : null;

    return {
      user_id: user.userId,
      display_name: this.getEffectiveDisplayName(user.userId),
      display_name_source: user.displayNameSource || 'fallback',
      display_name_updated_at: user.displayNameUpdatedAt ? isoTime(user.displayNameUpdatedAt) : null,
      display_name_next_change_at: nextAvailableAt ? isoTime(nextAvailableAt) : null,
      display_name_change_cooldown_hours: this.config.profile.displayNameChangeCooldownHours,
      short_id: this.getShortUserId(user.userId),
    };
  }

  updateProfile({ userId, displayName, useFallback = false }) {
    const user = this.ensureUser(userId);
    const now = this.nowFn();

    if (useFallback) {
      user.displayName = buildFallbackDisplayName(user.userId, this.config.profile);
      user.displayNameSource = 'fallback';
      user.displayNameUpdatedAt = null;
      this.recordAnalyticsEvent({
        eventType: 'DISPLAY_NAME_UPDATED',
        source: 'server',
        actorUserId: user.userId,
        payload: {
          mode: 'fallback',
          displayName: user.displayName,
        },
      });
      this.emitLeaderboardUpdate();
      this.schedulePersistenceFlush();
      return this.getProfile(user.userId);
    }

    const validation = validateDisplayName(displayName, this.config.profile);
    if (!validation.ok) {
      throw new HttpError(400, validation.message, {
        code: 'DISPLAY_NAME_INVALID',
        details: { reason: validation.reason },
      });
    }

    if (user.displayName === validation.normalized) {
      return this.getProfile(user.userId);
    }

    const cooldownMs = this.config.profile.displayNameChangeCooldownHours * 60 * 60 * 1000;
    if (user.displayNameSource === 'user' && user.displayNameUpdatedAt && now - user.displayNameUpdatedAt < cooldownMs) {
      throw new HttpError(429, 'Імʼя можна змінити пізніше.', {
        code: 'DISPLAY_NAME_RATE_LIMIT',
        details: {
          next_change_at: isoTime(user.displayNameUpdatedAt + cooldownMs),
        },
      });
    }

    user.displayName = validation.normalized;
    user.displayNameSource = 'user';
    user.displayNameUpdatedAt = now;
    this.recordAnalyticsEvent({
      eventType: 'DISPLAY_NAME_UPDATED',
      source: 'server',
      actorUserId: user.userId,
      payload: {
        mode: 'custom',
        displayName: user.displayName,
      },
    });
    this.emitLeaderboardUpdate();
    this.schedulePersistenceFlush();

    return this.getProfile(user.userId);
  }

  getDailyLimitRecord(userId, date = todayKey(this.nowFn())) {
    this.ensureUser(userId);

    const key = `${userId}:${date}`;
    if (!this.dailyLimits.has(key)) {
      this.dailyLimits.set(key, {
        userId,
        date,
        duelsPlayed: 0,
      });
      this.schedulePersistenceFlush();
    }

    return this.dailyLimits.get(key);
  }

  getDailyLimit(userId) {
    const date = todayKey(this.nowFn());
    const record = this.getDailyLimitRecord(userId, date);
    const total = this.config.limits.dailyDuels;
    const remaining = Math.max(total - record.duelsPlayed, 0);

    return {
      date,
      duelsPlayed: record.duelsPlayed,
      remaining,
      total,
    };
  }

  emitDailyLimitUpdate(userId) {
    this.emitToUser(userId, DomainEvents.DAILY_LIMIT_UPDATED, this.getDailyLimit(userId));
  }

  hasDailyCapacity(userId) {
    return this.getDailyLimit(userId).remaining > 0;
  }

  consumeDailyDuel(userId) {
    if (!this.hasDailyCapacity(userId)) {
      throw new HttpError(429, 'Daily duel limit reached');
    }

    const record = this.getDailyLimitRecord(userId);
    record.duelsPlayed += 1;
    this.emitDailyLimitUpdate(userId);
    this.schedulePersistenceFlush();
    return record;
  }

  recordAnalyticsEvent({
    eventType,
    source = 'server',
    actorUserId = null,
    subjectUserId = null,
    matchId = null,
    roundIndex = null,
    payload = {},
  }) {
    const event = {
      eventId: `evt_${++this.analyticsSequence}`,
      at: isoTime(this.nowFn()),
      eventType,
      source,
      actorUserId,
      subjectUserId,
      matchId,
      roundIndex,
      payload: payload || {},
    };

    this.analyticsEvents.push(event);
    this.trimAnalyticsBuffer();
    this.schedulePersistenceFlush();

    return event;
  }

  trackClientEvent({ userId, eventType, payload = {} }) {
    this.ensureUser(userId);

    this.recordAnalyticsEvent({
      eventType: eventType || 'CLIENT_EVENT',
      source: 'client',
      actorUserId: userId,
      matchId: payload.matchId || null,
      roundIndex: payload.roundIndex || null,
      payload,
    });

    return { accepted: true };
  }

  getPublicConfig() {
    return {
      roundDeadlineSeconds: this.config.gameplay.roundDeadlineSeconds,
      winsToVictory: this.config.gameplay.winsToVictory,
      matchmakingTimeoutSeconds: this.config.gameplay.matchmakingTimeoutSeconds,
      moves: MOVES,
      displayName: {
        minLength: this.config.profile.displayNameMinLength,
        maxLength: this.config.profile.displayNameMaxLength,
        cooldownHours: this.config.profile.displayNameChangeCooldownHours,
      },
    };
  }

  getBootstrap(userId) {
    const user = this.ensureUser(userId);
    const leaderboard = this.getLeaderboard();
    const profile = this.getProfile(userId);

    return {
      user: {
        userId: user.userId,
        currency: user.currency,
        winStreak: user.winStreak,
        badges: [...user.badges],
        displayName: profile.display_name,
        displayNameSource: profile.display_name_source,
        displayNameUpdatedAt: profile.display_name_updated_at,
      },
      profile,
      dailyLimit: this.getDailyLimit(userId),
      leaderboard,
      config: this.getPublicConfig(),
    };
  }

  subscribe(userId, response) {
    this.ensureUser(userId);

    if (!this.streamSubscribers.has(userId)) {
      this.streamSubscribers.set(userId, new Set());
    }

    this.streamSubscribers.get(userId).add(response);
    this.emitToUser(userId, 'CONNECTED', { userId });

    return () => {
      const subscribers = this.streamSubscribers.get(userId);
      if (!subscribers) {
        return;
      }

      subscribers.delete(response);
      if (subscribers.size === 0) {
        this.streamSubscribers.delete(userId);
      }
    };
  }

  emitToUser(userId, type, payload) {
    const subscribers = this.streamSubscribers.get(userId);
    const envelope = {
      type,
      at: isoTime(this.nowFn()),
      payload,
    };

    if (!subscribers || subscribers.size === 0) {
      return;
    }

    const chunk = `data: ${JSON.stringify(envelope)}\n\n`;

    for (const response of subscribers) {
      response.write(chunk);
    }
  }

  emitToMatchParticipants(match, type, payload) {
    for (const userId of match.players) {
      if (!isBotUser(userId)) {
        this.emitToUser(userId, type, payload);
      }
    }
  }

  appendMatchEvent(match, type, payload) {
    const event = {
      type,
      at: isoTime(this.nowFn()),
      payload,
    };

    this.recordAnalyticsEvent({
      eventType: type,
      source: 'server',
      actorUserId: payload?.userId || null,
      matchId: match.matchId,
      roundIndex: payload?.roundIndex || null,
      payload,
    });

    match.events.push(event);
    this.emitToMatchParticipants(match, type, payload);
  }

  emitMatchState(match) {
    for (const userId of match.players) {
      if (isBotUser(userId)) {
        continue;
      }

      this.emitToUser(userId, DomainEvents.MATCH_STATE, this.toMatchDto(match, userId));
    }
  }

  getLeaderboard({ metric, period } = {}) {
    const safePeriod = period || todayKey(this.nowFn());

    return this.leaderboardService.buildLeaderboard({
      users: this.users,
      metric,
      period: safePeriod,
      getDisplayName: (userId) => this.getEffectiveDisplayName(userId),
      getShortId: (userId) => this.getShortUserId(userId),
    });
  }

  emitLeaderboardUpdate() {
    const leaderboard = this.getLeaderboard();
    for (const userId of this.users.keys()) {
      this.emitToUser(userId, DomainEvents.LEADERBOARD_UPDATED, leaderboard);
    }
  }

  requestMatchmaking(userId) {
    this.ensureUser(userId);
    this.ensureDisplayName(userId);

    if (!this.hasDailyCapacity(userId)) {
      throw new HttpError(429, 'Daily duel limit reached');
    }

    const activeMatch = this.getActiveMatchForUser(userId);
    if (activeMatch && activeMatch.status === MatchStatus.ACTIVE) {
      throw new HttpError(409, 'Active match already exists');
    }

    const currentRequestId = this.userActiveRequestId.get(userId);
    if (currentRequestId) {
      const request = this.matchRequests.get(currentRequestId);
      if (request && request.status === MatchStatus.SEARCHING) {
        throw new HttpError(409, 'Matchmaking request already exists');
      }
    }

    const now = this.nowFn();
    const requestId = `req_${++this.requestSequence}`;
    const request = {
      requestId,
      userId,
      status: MatchStatus.SEARCHING,
      createdAt: now,
      timeoutAt: now + this.config.gameplay.matchmakingTimeoutSeconds * 1000,
    };

    this.matchRequests.set(requestId, request);
    this.userActiveRequestId.set(userId, requestId);
    this.matchQueue.push(requestId);

    this.recordAnalyticsEvent({
      eventType: DomainEvents.MATCH_REQUESTED,
      source: 'server',
      actorUserId: userId,
      payload: {
        requestId,
        matchmakingTimeoutSeconds: this.config.gameplay.matchmakingTimeoutSeconds,
      },
    });

    this.emitToUser(userId, DomainEvents.MATCH_REQUESTED, {
      requestId,
      matchmakingTimeoutSeconds: this.config.gameplay.matchmakingTimeoutSeconds,
    });

    this.tryPairQueue();

    return {
      requestId,
      status: request.status,
      matchmakingTimeoutSeconds: this.config.gameplay.matchmakingTimeoutSeconds,
    };
  }

  claimRequest(requestId) {
    const request = this.matchRequests.get(requestId);

    if (!request || request.status !== MatchStatus.SEARCHING) {
      return null;
    }

    request.status = 'MATCHED';
    return request;
  }

  tryPairQueue() {
    this.matchQueue = this.matchQueue.filter((requestId) => {
      const request = this.matchRequests.get(requestId);
      return Boolean(request && request.status === MatchStatus.SEARCHING);
    });

    if (this.matchQueue.length < 2) {
      return;
    }

    const firstRequestId = this.matchQueue.shift();
    const secondRequestId = this.matchQueue.shift();

    const firstRequest = this.claimRequest(firstRequestId);
    const secondRequest = this.claimRequest(secondRequestId);

    if (!firstRequest || !secondRequest) {
      return;
    }

    this.userActiveRequestId.delete(firstRequest.userId);
    this.userActiveRequestId.delete(secondRequest.userId);

    const match = this.createMatch({
      mode: MatchMode.PVP,
      players: [firstRequest.userId, secondRequest.userId],
      createdFromRequestIds: [firstRequest.requestId, secondRequest.requestId],
    });

    this.appendMatchEvent(match, DomainEvents.MATCH_FOUND, {
      matchId: match.matchId,
      players: match.players,
    });

    this.emitMatchState(match);
  }

  resolveTimedOutRequests(now) {
    for (const request of this.matchRequests.values()) {
      if (request.status !== MatchStatus.SEARCHING) {
        continue;
      }

      if (now < request.timeoutAt) {
        continue;
      }

      const claimed = this.claimRequest(request.requestId);
      if (!claimed) {
        continue;
      }

      this.userActiveRequestId.delete(claimed.userId);

      const botId = 'bot:adaptive';
      const match = this.createMatch({
        mode: MatchMode.PVE,
        players: [claimed.userId, botId],
        createdFromRequestIds: [claimed.requestId],
      });

      this.appendMatchEvent(match, DomainEvents.BOT_ASSIGNED, {
        matchId: match.matchId,
        botId,
      });

      this.emitMatchState(match);
    }

    this.matchQueue = this.matchQueue.filter((requestId) => {
      const request = this.matchRequests.get(requestId);
      return Boolean(request && request.status === MatchStatus.SEARCHING);
    });
  }

  ensureParticipantsCanConsumeLimit(players) {
    for (const playerId of players) {
      if (isBotUser(playerId)) {
        continue;
      }

      if (!this.hasDailyCapacity(playerId)) {
        throw new HttpError(429, `Daily duel limit reached for ${playerId}`);
      }
    }
  }

  createMatch({ mode, players, createdFromRequestIds = [], rematchOf = null }) {
    this.ensureParticipantsCanConsumeLimit(players);

    for (const playerId of players) {
      if (!isBotUser(playerId)) {
        this.ensureDisplayName(playerId);
      }
    }

    for (const playerId of players) {
      if (!isBotUser(playerId)) {
        this.consumeDailyDuel(playerId);
      }
    }

    const now = this.nowFn();
    const matchId = `match_${++this.matchSequence}`;
    const rng = createDeterministicRng(hashStringToSeed(`${matchId}:${players.join('|')}`));

    const match = {
      matchId,
      mode,
      status: MatchStatus.ACTIVE,
      createdAt: now,
      startedAt: now,
      finishedAt: null,
      expiresAt: null,
      rematchOf,
      players: [...players],
      playerDisplayNameSnapshots: Object.fromEntries(
        players.map((playerId) => [playerId, this.getEffectiveDisplayName(playerId)])
      ),
      botProfile: mode === MatchMode.PVE ? { id: 'adaptive-v1', displayName: getBotDisplayName('bot:adaptive') } : null,
      createdFromRequestIds: [...createdFromRequestIds],
      rounds: [],
      score: Object.fromEntries(players.map((playerId) => [playerId, 0])),
      winnerId: null,
      events: [],
      rematchOffers: new Set(),
      consecutiveDraws: 0,
      rng,
      playerMoveHistory: mapFromObject(
        Object.fromEntries(players.filter((playerId) => !isBotUser(playerId)).map((playerId) => [playerId, []]))
      ),
    };

    this.matches.set(matchId, match);

    for (const playerId of players) {
      if (!isBotUser(playerId)) {
        this.userActiveMatchId.set(playerId, matchId);
        this.userLastMatchId.set(playerId, matchId);
      }
    }

    this.startRound(match);

    return match;
  }

  startRound(match) {
    const now = this.nowFn();
    const roundIndex = match.rounds.length + 1;
    const deadlineAt = now + this.config.gameplay.roundDeadlineSeconds * 1000;

    const selections = Object.fromEntries(match.players.map((playerId) => [playerId, null]));
    const autoPicked = Object.fromEntries(match.players.map((playerId) => [playerId, false]));

    const round = {
      roundIndex,
      phase: RoundPhase.COMMIT,
      startedAt: now,
      deadlineAt,
      revealStartedAt: null,
      revealEndsAt: null,
      selections,
      autoPicked,
      outcome: null,
    };

    match.rounds.push(round);

    this.appendMatchEvent(match, DomainEvents.ROUND_STARTED, {
      matchId: match.matchId,
      roundIndex,
      deadlineAt: isoTime(deadlineAt),
    });

    this.emitMatchState(match);
  }

  getCurrentRound(match) {
    return match.rounds[match.rounds.length - 1];
  }

  getMatchOrThrow(matchId) {
    const match = this.matches.get(matchId);

    if (!match) {
      throw new HttpError(404, 'Match not found');
    }

    return match;
  }

  submitMove({ matchId, roundIndex, userId, move }) {
    if (!MOVES.includes(move)) {
      throw new HttpError(400, `Invalid move: ${move}`);
    }

    const match = this.getMatchOrThrow(matchId);

    if (match.status !== MatchStatus.ACTIVE) {
      throw new HttpError(409, 'Match is not active');
    }

    if (!match.players.includes(userId) || isBotUser(userId)) {
      throw new HttpError(403, 'User cannot submit move for this match');
    }

    const round = this.getCurrentRound(match);

    if (round.roundIndex !== roundIndex) {
      throw new HttpError(409, 'Round index mismatch');
    }

    if (round.phase !== RoundPhase.COMMIT) {
      throw new HttpError(409, 'Round is not in commit phase');
    }

    if (this.nowFn() >= round.deadlineAt) {
      this.resolveRoundIfNeeded(match, round);
      throw new HttpError(409, 'Round deadline reached');
    }

    if (round.selections[userId]) {
      return {
        accepted: true,
        phase: round.phase,
      };
    }

    round.selections[userId] = move;

    this.appendMatchEvent(match, DomainEvents.MOVE_SUBMITTED, {
      matchId: match.matchId,
      roundIndex: round.roundIndex,
      userId,
      autoPicked: false,
    });

    if (match.mode === MatchMode.PVE) {
      this.ensureBotMove(match, round, userId);
    }

    this.resolveRoundIfNeeded(match, round);
    this.emitMatchState(match);

    return {
      accepted: true,
      phase: round.phase,
    };
  }

  ensureBotMove(match, round, humanUserId) {
    const botId = match.players.find((playerId) => isBotUser(playerId));

    if (!botId || round.selections[botId]) {
      return;
    }

    const history = match.playerMoveHistory.get(humanUserId) || [];

    const botMove = chooseAdaptiveBotMove({
      playerHistory: history,
      historyWindow: this.config.gameplay.botHistoryWindow,
      counterProbability: this.config.gameplay.botCounterProbability,
      rng: match.rng,
    });

    round.selections[botId] = botMove;

    this.appendMatchEvent(match, DomainEvents.MOVE_SUBMITTED, {
      matchId: match.matchId,
      roundIndex: round.roundIndex,
      userId: botId,
      autoPicked: false,
    });
  }

  autoPickMissingMoves(match, round) {
    for (const playerId of match.players) {
      if (round.selections[playerId]) {
        continue;
      }

      round.selections[playerId] = pickMove(match.rng);
      round.autoPicked[playerId] = true;

      this.appendMatchEvent(match, DomainEvents.MOVE_SUBMITTED, {
        matchId: match.matchId,
        roundIndex: round.roundIndex,
        userId: playerId,
        autoPicked: true,
      });
    }
  }

  resolveRoundIfNeeded(match, round) {
    if (round.phase !== RoundPhase.COMMIT) {
      return;
    }

    const allSelected = match.players.every((playerId) => Boolean(round.selections[playerId]));

    if (!allSelected && this.nowFn() < round.deadlineAt) {
      return;
    }

    if (!allSelected) {
      this.autoPickMissingMoves(match, round);
    }

    const [playerA, playerB] = match.players;
    const moveA = round.selections[playerA];
    const moveB = round.selections[playerB];

    const outcome = resolveRound(moveA, moveB);

    let winnerId = null;
    if (outcome.winner === 'A') {
      winnerId = playerA;
      match.score[playerA] += 1;
      match.consecutiveDraws = 0;
    } else if (outcome.winner === 'B') {
      winnerId = playerB;
      match.score[playerB] += 1;
      match.consecutiveDraws = 0;
    } else {
      match.consecutiveDraws += 1;
    }

    round.outcome = {
      ...outcome,
      winnerId,
      moveA,
      moveB,
      playerA,
      playerB,
    };

    round.phase = RoundPhase.REVEAL;
    round.revealStartedAt = this.nowFn();
    round.revealEndsAt = this.nowFn() + this.config.gameplay.revealDurationSeconds * 1000;

    for (const playerId of match.players) {
      if (isBotUser(playerId)) {
        continue;
      }

      const history = match.playerMoveHistory.get(playerId);
      if (history) {
        history.push(round.selections[playerId]);
      }
    }

    this.appendMatchEvent(match, DomainEvents.ROUND_RESOLVED, {
      matchId: match.matchId,
      roundIndex: round.roundIndex,
      outcome: round.outcome,
      score: { ...match.score },
      drawStreak: match.consecutiveDraws,
      antiAfkHint: match.consecutiveDraws >= this.config.gameplay.maxConsecutiveDrawHint,
    });

    this.emitMatchState(match);
  }

  tickMatches(now) {
    for (const match of this.matches.values()) {
      if (match.status !== MatchStatus.ACTIVE) {
        continue;
      }

      const round = this.getCurrentRound(match);
      if (!round) {
        continue;
      }

      if (round.phase === RoundPhase.COMMIT) {
        if (now >= round.deadlineAt) {
          this.resolveRoundIfNeeded(match, round);
        }
        continue;
      }

      if (round.phase === RoundPhase.REVEAL && now >= round.revealEndsAt) {
        round.phase = RoundPhase.CLOSED;
        const winnerId = this.findMatchWinner(match);

        if (winnerId) {
          this.finishMatch(match, winnerId);
        } else {
          this.startRound(match);
        }
      }
    }
  }

  findMatchWinner(match) {
    return match.players.find((playerId) => match.score[playerId] >= this.config.gameplay.winsToVictory) || null;
  }

  finishMatch(match, winnerId) {
    match.status = MatchStatus.FINISHED;
    match.winnerId = winnerId;
    match.finishedAt = this.nowFn();
    match.expiresAt = this.nowFn() + this.config.gameplay.reconnectTtlSeconds * 1000;

    for (const playerId of match.players) {
      if (!isBotUser(playerId)) {
        this.userActiveMatchId.delete(playerId);
      }
    }

    this.appendMatchEvent(match, DomainEvents.MATCH_FINISHED, {
      matchId: match.matchId,
      winnerId,
      score: { ...match.score },
    });

    this.grantRewards(match, winnerId);

    this.emitMatchState(match);
    this.emitLeaderboardUpdate();
  }

  grantRewards(match, winnerId) {
    const transactions = [];
    const period = todayKey(this.nowFn());

    for (const playerId of match.players) {
      if (isBotUser(playerId)) {
        continue;
      }

      const user = this.ensureUser(playerId);
      const isWinner = playerId === winnerId;
      const amount = isWinner ? this.config.balance.winReward : this.config.balance.lossReward;

      user.currency += amount;

      if (isWinner) {
        user.winStreak += 1;
        user.dailyWinsByDate.set(period, (user.dailyWinsByDate.get(period) || 0) + 1);

        for (const threshold of this.config.balance.streakBadgeThresholds) {
          if (user.winStreak >= threshold) {
            user.badges.add(`${this.config.balance.streakBadgePrefix}_${threshold}`);
          }
        }
      } else {
        user.winStreak = 0;
      }

      const transaction = {
        userId: playerId,
        matchId: match.matchId,
        amount,
        currencyType: this.config.balance.currencyType,
        createdAt: isoTime(this.nowFn()),
      };

      transactions.push(transaction);
      this.rewardTransactions.push(transaction);
    }

    this.appendMatchEvent(match, DomainEvents.REWARDS_GRANTED, {
      matchId: match.matchId,
      transactions,
    });
    this.schedulePersistenceFlush();
  }

  offerRematch(matchId, userId) {
    const match = this.getMatchOrThrow(matchId);
    this.ensureUser(userId);

    if (match.status !== MatchStatus.FINISHED) {
      throw new HttpError(409, 'Rematch is allowed only for finished matches');
    }

    if (!match.players.includes(userId) || isBotUser(userId)) {
      throw new HttpError(403, 'User is not eligible for rematch');
    }

    match.rematchOffers.add(userId);

    this.appendMatchEvent(match, DomainEvents.REMATCH_OFFERED, {
      matchId,
      userId,
      offers: [...match.rematchOffers],
    });

    let shouldCreateRematch = false;

    if (match.mode === MatchMode.PVE) {
      shouldCreateRematch = true;
    } else {
      const realPlayers = match.players.filter((playerId) => !isBotUser(playerId));
      shouldCreateRematch = realPlayers.every((playerId) => match.rematchOffers.has(playerId));
    }

    if (!shouldCreateRematch) {
      this.emitMatchState(match);
      return { status: 'PENDING' };
    }

    const rematch = this.createMatch({
      mode: match.mode,
      players: [...match.players],
      rematchOf: match.matchId,
    });

    this.appendMatchEvent(match, DomainEvents.REMATCH_ACCEPTED, {
      previousMatchId: match.matchId,
      rematchMatchId: rematch.matchId,
    });

    if (match.mode === MatchMode.PVP) {
      this.appendMatchEvent(rematch, DomainEvents.MATCH_FOUND, {
        matchId: rematch.matchId,
        players: rematch.players,
      });
    } else {
      this.appendMatchEvent(rematch, DomainEvents.BOT_ASSIGNED, {
        matchId: rematch.matchId,
        botId: rematch.players.find((playerId) => isBotUser(playerId)),
      });
    }

    this.emitMatchState(match);
    this.emitMatchState(rematch);

    return {
      status: 'CREATED',
      rematchMatchId: rematch.matchId,
    };
  }

  expireFinishedMatches(now) {
    for (const match of this.matches.values()) {
      if (match.status !== MatchStatus.FINISHED) {
        continue;
      }

      if (!match.expiresAt || now < match.expiresAt) {
        continue;
      }

      match.status = MatchStatus.EXPIRED;
      this.emitMatchState(match);
    }
  }

  getActiveMatchForUser(userId) {
    const activeMatchId = this.userActiveMatchId.get(userId);
    if (activeMatchId) {
      const activeMatch = this.matches.get(activeMatchId);
      if (activeMatch && activeMatch.status !== MatchStatus.EXPIRED) {
        return activeMatch;
      }
    }

    const lastMatchId = this.userLastMatchId.get(userId);
    if (!lastMatchId) {
      return null;
    }

    const lastMatch = this.matches.get(lastMatchId);
    if (!lastMatch || lastMatch.status === MatchStatus.EXPIRED) {
      return null;
    }

    return lastMatch;
  }

  getMatch(matchId, viewerUserId = null) {
    const match = this.matches.get(matchId);

    if (!match) {
      return null;
    }

    return this.toMatchDto(match, viewerUserId);
  }

  getMatchEvents(matchId) {
    const match = this.getMatchOrThrow(matchId);
    return match.events;
  }

  getAnalyticsEvents({ limit, source, eventType, actorUserId } = {}) {
    const defaultLimit = Math.max(1, this.config.analytics.defaultLimit || 500);
    const maxExportRows = Math.max(defaultLimit, this.config.analytics.maxExportRows || 50000);
    const safeLimit = Math.max(1, Math.min(limit || defaultLimit, maxExportRows));

    let events = [...this.analyticsEvents];

    if (source) {
      events = events.filter((event) => event.source === source);
    }

    if (eventType) {
      events = events.filter((event) => event.eventType === eventType);
    }

    if (actorUserId) {
      events = events.filter((event) => event.actorUserId === actorUserId);
    }

    return events.slice(-safeLimit);
  }

  exportAnalyticsCsv({ limit, source, eventType, actorUserId } = {}) {
    const events = this.getAnalyticsEvents({ limit, source, eventType, actorUserId });
    const header = [
      'event_id',
      'at',
      'event_type',
      'source',
      'actor_user_id',
      'subject_user_id',
      'match_id',
      'round_index',
      'payload_json',
    ];

    const rows = events.map((event) => [
      event.eventId,
      event.at,
      event.eventType,
      event.source,
      event.actorUserId || '',
      event.subjectUserId || '',
      event.matchId || '',
      event.roundIndex == null ? '' : String(event.roundIndex),
      JSON.stringify(event.payload || {}),
    ]);

    return [header, ...rows]
      .map((row) => row.map((value) => csvEscape(value)).join(','))
      .join('\n');
  }

  getPlayerSnapshotInfo(match, playerId) {
    return {
      userId: playerId,
      isBot: isBotUser(playerId),
      shortId: this.getShortUserId(playerId),
      displayNameSnapshot: match.playerDisplayNameSnapshots[playerId] || this.getEffectiveDisplayName(playerId),
      displayNameCurrent: this.getEffectiveDisplayName(playerId),
    };
  }

  toMatchDto(match, viewerUserId = null) {
    const rounds = match.rounds.map((round) => {
      const selectionsLocked = Object.fromEntries(
        match.players.map((playerId) => [playerId, Boolean(round.selections[playerId])])
      );

      const canRevealSelections = round.phase !== RoundPhase.COMMIT;
      const selections = Object.fromEntries(
        match.players.map((playerId) => {
          if (!canRevealSelections && viewerUserId !== playerId) {
            return [playerId, null];
          }

          if (!canRevealSelections && viewerUserId === playerId) {
            return [playerId, round.selections[playerId] ? '__LOCKED__' : null];
          }

          return [playerId, round.selections[playerId]];
        })
      );

      const autoPicked = canRevealSelections ? { ...round.autoPicked } : null;
      const outcome = round.outcome
        ? {
            ...round.outcome,
            playerADisplayNameSnapshot: match.playerDisplayNameSnapshots[round.outcome.playerA] || null,
            playerBDisplayNameSnapshot: match.playerDisplayNameSnapshots[round.outcome.playerB] || null,
            winnerDisplayNameSnapshot: round.outcome.winnerId
              ? match.playerDisplayNameSnapshots[round.outcome.winnerId] || null
              : null,
          }
        : null;

      return {
        roundIndex: round.roundIndex,
        phase: round.phase,
        startedAt: isoTime(round.startedAt),
        deadlineAt: isoTime(round.deadlineAt),
        revealEndsAt: round.revealEndsAt ? isoTime(round.revealEndsAt) : null,
        selections,
        selectionsLocked,
        autoPicked,
        outcome,
      };
    });

    const currentRound = rounds[rounds.length - 1] || null;
    const playersInfo = match.players.map((playerId) => this.getPlayerSnapshotInfo(match, playerId));

    return {
      matchId: match.matchId,
      mode: match.mode,
      status: match.status,
      createdAt: isoTime(match.createdAt),
      startedAt: isoTime(match.startedAt),
      finishedAt: match.finishedAt ? isoTime(match.finishedAt) : null,
      rematchOf: match.rematchOf,
      players: [...match.players],
      playersInfo,
      botProfile: match.botProfile,
      score: { ...match.score },
      winnerId: match.winnerId,
      winnerDisplayNameSnapshot: match.winnerId ? match.playerDisplayNameSnapshots[match.winnerId] || null : null,
      rematchOffers: [...match.rematchOffers],
      currentRound,
      rounds,
      winsToVictory: this.config.gameplay.winsToVictory,
      viewerUserId,
    };
  }
}

export { HttpError };
