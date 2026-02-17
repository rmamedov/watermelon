import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GameService } from '../backend/services/game-service.js';

function createClock(startAt = Date.parse('2026-02-16T10:00:00.000Z')) {
  let current = startAt;

  return {
    now: () => current,
    advance: (ms) => {
      current += ms;
    },
  };
}

function setupService(configOverrides = {}) {
  const clock = createClock();
  const service = new GameService({
    configOverrides,
    nowFn: clock.now,
  });

  return { service, clock };
}

function createPersistenceFixturePath() {
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'wind-game-state-'));
  return {
    tempDirectory,
    filePath: path.join(tempDirectory, 'state.json'),
  };
}

function findCurrentMatch(service, userId) {
  const match = service.getActiveMatchForUser(userId);
  assert.ok(match, `Expected active match for ${userId}`);
  return match;
}

function getPlayerInfo(matchDto, userId) {
  return matchDto.playersInfo.find((item) => item.userId === userId);
}

test('PVP fallback switches to PVE bot after timeout', () => {
  const { service, clock } = setupService({
    gameplay: {
      matchmakingTimeoutSeconds: 0.05,
      tickIntervalMs: 10,
    },
  });

  service.requestMatchmaking('fallback_user');

  clock.advance(60);
  service.tick();

  const match = findCurrentMatch(service, 'fallback_user');
  assert.equal(match.mode, 'PVE');
  assert.equal(match.status, 'ACTIVE');
});

test('round deadline auto-picks missing move server-side', () => {
  const { service, clock } = setupService({
    gameplay: {
      matchmakingTimeoutSeconds: 0.05,
      roundDeadlineSeconds: 0.1,
      revealDurationSeconds: 0.05,
      winsToVictory: 1,
    },
  });

  service.requestMatchmaking('autopick_user');

  clock.advance(60);
  service.tick();

  const match = findCurrentMatch(service, 'autopick_user');

  clock.advance(120);
  service.tick();

  const firstRound = match.rounds[0];
  assert.ok(firstRound, 'First round must exist');
  assert.notEqual(firstRound.phase, 'COMMIT');
  assert.equal(firstRound.autoPicked.autopick_user, true);
  assert.ok(firstRound.outcome, 'Round must be resolved after deadline');
});

test('match finishes exactly when a player reaches 3 wins', () => {
  const { service, clock } = setupService({
    gameplay: {
      revealDurationSeconds: 0.05,
      roundDeadlineSeconds: 5,
      winsToVictory: 3,
    },
  });

  service.requestMatchmaking('pvp_a');
  service.requestMatchmaking('pvp_b');

  const match = findCurrentMatch(service, 'pvp_a');

  const rounds = [
    ['WATERMELON', 'SCISSORS'],
    ['LEAF', 'SPOON'],
    ['FORK', 'LEAF'],
  ];

  for (let index = 0; index < rounds.length; index += 1) {
    const roundIndex = index + 1;
    const [moveA, moveB] = rounds[index];

    const round = match.rounds[roundIndex - 1];
    assert.equal(round.roundIndex, roundIndex);
    assert.equal(round.phase, 'COMMIT');

    service.submitMove({
      matchId: match.matchId,
      roundIndex,
      userId: 'pvp_a',
      move: moveA,
    });

    service.submitMove({
      matchId: match.matchId,
      roundIndex,
      userId: 'pvp_b',
      move: moveB,
    });

    assert.equal(match.score.pvp_a, roundIndex);

    clock.advance(60);
    service.tick();
  }

  assert.equal(match.status, 'FINISHED');
  assert.equal(match.winnerId, 'pvp_a');
  assert.equal(match.score.pvp_a, 3);
  assert.equal(match.score.pvp_b, 0);
});

test('daily limit blocks sixth duel attempt', () => {
  const { service, clock } = setupService({
    gameplay: {
      winsToVictory: 1,
      revealDurationSeconds: 0.05,
      roundDeadlineSeconds: 5,
    },
    limits: {
      dailyDuels: 5,
    },
  });

  const userA = 'limit_a';
  const userB = 'limit_b';

  for (let duelIndex = 0; duelIndex < 5; duelIndex += 1) {
    service.requestMatchmaking(userA);
    service.requestMatchmaking(userB);

    const match = findCurrentMatch(service, userA);

    service.submitMove({
      matchId: match.matchId,
      roundIndex: 1,
      userId: userA,
      move: 'WATERMELON',
    });

    service.submitMove({
      matchId: match.matchId,
      roundIndex: 1,
      userId: userB,
      move: 'SCISSORS',
    });

    clock.advance(60);
    service.tick();

    assert.equal(match.status, 'FINISHED');
  }

  assert.throws(
    () => service.requestMatchmaking(userA),
    /Daily duel limit reached/
  );

  const dailyLimit = service.getDailyLimit(userA);
  assert.equal(dailyLimit.duelsPlayed, 5);
  assert.equal(dailyLimit.remaining, 0);
});

test('rematch creates a new match with same opponent and consumes limit', () => {
  const { service, clock } = setupService({
    gameplay: {
      winsToVictory: 1,
      revealDurationSeconds: 0.05,
      roundDeadlineSeconds: 5,
    },
  });

  const userA = 'rematch_a';
  const userB = 'rematch_b';

  service.requestMatchmaking(userA);
  service.requestMatchmaking(userB);

  const firstMatch = findCurrentMatch(service, userA);

  service.submitMove({
    matchId: firstMatch.matchId,
    roundIndex: 1,
    userId: userA,
    move: 'WATERMELON',
  });

  service.submitMove({
    matchId: firstMatch.matchId,
    roundIndex: 1,
    userId: userB,
    move: 'SCISSORS',
  });

  clock.advance(60);
  service.tick();

  assert.equal(firstMatch.status, 'FINISHED');

  const pending = service.offerRematch(firstMatch.matchId, userA);
  assert.equal(pending.status, 'PENDING');

  const created = service.offerRematch(firstMatch.matchId, userB);
  assert.equal(created.status, 'CREATED');
  assert.ok(created.rematchMatchId);
  assert.notEqual(created.rematchMatchId, firstMatch.matchId);

  const rematch = service.getMatch(created.rematchMatchId, userA);
  assert.ok(rematch);
  assert.equal(rematch.rematchOf, firstMatch.matchId);
  assert.deepEqual(rematch.players, [userA, userB]);

  const dailyLimit = service.getDailyLimit(userA);
  assert.equal(dailyLimit.duelsPlayed, 2);
  assert.equal(dailyLimit.remaining, 3);
});

test('display name validation rejects invalid values with explicit code', () => {
  const { service } = setupService();
  const userId = 'name_user';

  assert.throws(
    () => service.updateProfile({ userId, displayName: '   ' }),
    (error) => error.code === 'DISPLAY_NAME_INVALID' && error.details?.reason === 'EMPTY'
  );

  assert.throws(
    () => service.updateProfile({ userId, displayName: 'ааааааа' }),
    (error) => error.code === 'DISPLAY_NAME_INVALID' && error.details?.reason === 'REPETITIVE'
  );

  assert.throws(
    () => service.updateProfile({ userId, displayName: 'fuck winner' }),
    (error) => error.code === 'DISPLAY_NAME_INVALID' && error.details?.reason === 'BANNED_WORD'
  );
});

test('display name change cooldown is enforced server-side', () => {
  const { service, clock } = setupService({
    profile: {
      displayNameChangeCooldownHours: 24,
    },
  });

  const userId = 'cooldown_user';

  const first = service.updateProfile({ userId, displayName: 'Марко' });
  assert.equal(first.display_name, 'Марко');

  assert.throws(
    () => service.updateProfile({ userId, displayName: 'Петро' }),
    (error) => error.code === 'DISPLAY_NAME_RATE_LIMIT' && Boolean(error.details?.next_change_at)
  );

  clock.advance(24 * 60 * 60 * 1000 + 1);
  const second = service.updateProfile({ userId, displayName: 'Петро' });
  assert.equal(second.display_name, 'Петро');
});

test('match keeps display name snapshot stable while live profile can change', () => {
  const { service, clock } = setupService({
    gameplay: {
      winsToVictory: 1,
      revealDurationSeconds: 0.05,
      roundDeadlineSeconds: 5,
    },
    profile: {
      displayNameChangeCooldownHours: 0,
    },
  });

  const userA = 'snapshot_a';
  const userB = 'snapshot_b';

  service.updateProfile({ userId: userA, displayName: 'Марко' });
  service.updateProfile({ userId: userB, displayName: 'Іван' });

  service.requestMatchmaking(userA);
  service.requestMatchmaking(userB);

  const match = findCurrentMatch(service, userA);
  const beforeRename = service.getMatch(match.matchId, userA);
  assert.equal(getPlayerInfo(beforeRename, userA).displayNameSnapshot, 'Марко');

  service.updateProfile({ userId: userA, displayName: 'Макс' });

  const duringMatch = service.getMatch(match.matchId, userA);
  assert.equal(getPlayerInfo(duringMatch, userA).displayNameSnapshot, 'Марко');
  assert.equal(getPlayerInfo(duringMatch, userA).displayNameCurrent, 'Макс');

  service.submitMove({
    matchId: match.matchId,
    roundIndex: 1,
    userId: userA,
    move: 'WATERMELON',
  });
  service.submitMove({
    matchId: match.matchId,
    roundIndex: 1,
    userId: userB,
    move: 'SCISSORS',
  });

  clock.advance(60);
  service.tick();

  const finishedMatch = service.getMatch(match.matchId, userA);
  assert.equal(finishedMatch.status, 'FINISHED');
  assert.equal(finishedMatch.winnerId, userA);
  assert.equal(finishedMatch.winnerDisplayNameSnapshot, 'Марко');
});

test('leaderboard entry returns display name and short id', () => {
  const { service, clock } = setupService({
    gameplay: {
      winsToVictory: 1,
      revealDurationSeconds: 0.05,
      roundDeadlineSeconds: 5,
    },
    profile: {
      displayNameChangeCooldownHours: 0,
    },
  });

  const userA = 'leader_1234';
  const userB = 'leader_9876';

  service.updateProfile({ userId: userA, displayName: 'Лідер' });
  service.updateProfile({ userId: userB, displayName: 'Суперник' });

  service.requestMatchmaking(userA);
  service.requestMatchmaking(userB);

  const match = findCurrentMatch(service, userA);
  service.submitMove({
    matchId: match.matchId,
    roundIndex: 1,
    userId: userA,
    move: 'WATERMELON',
  });
  service.submitMove({
    matchId: match.matchId,
    roundIndex: 1,
    userId: userB,
    move: 'SCISSORS',
  });

  clock.advance(60);
  service.tick();

  const leaderboard = service.getLeaderboard();
  const topEntry = leaderboard.entries[0];

  assert.ok(topEntry);
  assert.equal(topEntry.userId, userA);
  assert.equal(topEntry.displayName, 'Лідер');
  assert.equal(topEntry.shortId, userA.slice(-4));
});

test('analytics collects server events and client button clicks with actor id', () => {
  const { service } = setupService({
    gameplay: {
      matchmakingTimeoutSeconds: 0.05,
      tickIntervalMs: 10,
    },
  });

  const userId = 'analytics_user';
  service.requestMatchmaking(userId);
  service.trackClientEvent({
    userId,
    eventType: 'BUTTON_CLICK',
    payload: {
      buttonId: 'start-battle',
      screen: 'lobby',
    },
  });

  const events = service.getAnalyticsEvents({ limit: 50 });
  const hasServerMatchRequested = events.some(
    (event) => event.eventType === 'MATCH_REQUESTED' && event.source === 'server' && event.actorUserId === userId
  );
  const hasClientClick = events.some(
    (event) =>
      event.eventType === 'BUTTON_CLICK' &&
      event.source === 'client' &&
      event.actorUserId === userId &&
      event.payload?.buttonId === 'start-battle'
  );

  assert.equal(hasServerMatchRequested, true);
  assert.equal(hasClientClick, true);
});

test('analytics CSV export returns downloadable rows', () => {
  const { service } = setupService();
  const userId = 'analytics_csv_user';

  service.trackClientEvent({
    userId,
    eventType: 'BUTTON_CLICK',
    payload: {
      buttonId: 'open-rules',
    },
  });

  const csv = service.exportAnalyticsCsv({ limit: 10 });
  const lines = csv.split('\n');

  assert.ok(lines[0].includes('event_id'));
  assert.ok(lines.some((line) => line.includes('BUTTON_CLICK')));
  assert.ok(lines.some((line) => line.includes(userId)));
});

test('leaderboard returns first 20 players even when metric is zero', () => {
  const { service } = setupService({
    leaderboard: {
      maxEntries: 20,
      defaultMetric: 'daily_wins',
    },
  });

  for (let index = 0; index < 25; index += 1) {
    service.ensureUser(`player_${String(index).padStart(2, '0')}`);
  }

  const leaderboard = service.getLeaderboard();
  assert.equal(leaderboard.entries.length, 20);
  assert.equal(leaderboard.entries[0].rank, 1);
  assert.equal(leaderboard.entries[19].rank, 20);
});

test('persistent storage keeps display names and analytics after restart', () => {
  const { tempDirectory, filePath } = createPersistenceFixturePath();

  try {
    const firstClock = createClock();
    const firstService = new GameService({
      nowFn: firstClock.now,
      persistence: {
        enabled: true,
        filePath,
        flushDebounceMs: 0,
      },
    });

    firstService.updateProfile({ userId: 'persist_user', displayName: 'Петро' });
    firstService.trackClientEvent({
      userId: 'persist_user',
      eventType: 'BUTTON_CLICK',
      payload: {
        buttonId: 'start-battle',
      },
    });
    firstService.stop();

    const secondClock = createClock(firstClock.now());
    const secondService = new GameService({
      nowFn: secondClock.now,
      persistence: {
        enabled: true,
        filePath,
        flushDebounceMs: 0,
      },
    });

    const profile = secondService.getProfile('persist_user');
    assert.equal(profile.display_name, 'Петро');

    const events = secondService.getAnalyticsEvents({
      limit: 20,
      actorUserId: 'persist_user',
    });
    assert.equal(
      events.some((event) => event.eventType === 'BUTTON_CLICK' && event.source === 'client'),
      true
    );

    secondService.stop();
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});

test('persistence with zero debounce flushes state immediately', () => {
  const { tempDirectory, filePath } = createPersistenceFixturePath();

  try {
    const { service } = (() => {
      const clock = createClock();
      return {
        service: new GameService({
          nowFn: clock.now,
          persistence: {
            enabled: true,
            filePath,
            flushDebounceMs: 0,
          },
        }),
      };
    })();

    service.updateProfile({ userId: 'sync_flush_user', displayName: 'Марко' });
    service.trackClientEvent({
      userId: 'sync_flush_user',
      eventType: 'BUTTON_CLICK',
      payload: {
        buttonId: 'sync-check',
      },
    });

    const snapshot = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const persistedUser = snapshot.users.find((user) => user.userId === 'sync_flush_user');
    assert.ok(persistedUser);
    assert.equal(persistedUser.displayName, 'Марко');
    assert.ok(snapshot.analyticsEvents.some((event) => event.actorUserId === 'sync_flush_user'));

    service.stop();
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});
