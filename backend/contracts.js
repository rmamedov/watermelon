import { MOVES } from './domain/moves.js';
import { MatchMode, MatchStatus, RoundPhase } from './domain/state-machine.js';

export const API_CONTRACT = Object.freeze({
  version: '1.2.0',
  resources: {
    meProfileGet: {
      method: 'GET',
      path: '/api/me/profile?userId={userId}',
      response: {
        user_id: 'string',
        display_name: 'string',
        display_name_source: ['user', 'fallback'],
        display_name_updated_at: 'string|null',
        display_name_next_change_at: 'string|null',
        display_name_change_cooldown_hours: 'number',
        short_id: 'string',
      },
    },
    meProfilePatch: {
      method: 'PATCH',
      path: '/api/me/profile',
      request: {
        userId: 'string',
        display_name: 'string|null',
        use_fallback: 'boolean',
      },
      response: {
        user_id: 'string',
        display_name: 'string',
        display_name_source: ['user', 'fallback'],
      },
      errors: ['DISPLAY_NAME_INVALID', 'DISPLAY_NAME_RATE_LIMIT'],
    },
    matchmakingRequest: {
      method: 'POST',
      path: '/api/matchmaking/request',
      request: {
        userId: 'string',
      },
      response: {
        requestId: 'string',
        status: MatchStatus.SEARCHING,
      },
    },
    roundCommit: {
      method: 'POST',
      path: '/api/matches/{matchId}/rounds/{roundIndex}/commit',
      request: {
        userId: 'string',
        move: MOVES,
      },
      response: {
        accepted: 'boolean',
        phase: RoundPhase.COMMIT,
      },
    },
    matchGet: {
      method: 'GET',
      path: '/api/matches/{matchId}?userId={viewerUserId}',
      response: {
        matchId: 'string',
        mode: Object.values(MatchMode),
        status: Object.values(MatchStatus),
        players: ['string'],
        playersInfo: [
          {
            userId: 'string',
            isBot: 'boolean',
            shortId: 'string',
            displayNameSnapshot: 'string',
            displayNameCurrent: 'string',
          },
        ],
        winnerDisplayNameSnapshot: 'string|null',
      },
    },
    rematchOffer: {
      method: 'POST',
      path: '/api/matches/{matchId}/rematch/offer',
      request: {
        userId: 'string',
      },
      response: {
        status: ['PENDING', 'CREATED'],
      },
    },
    leaderboard: {
      method: 'GET',
      path: '/api/leaderboard?metric={metric}&period={period}',
      response: {
        metric: 'string',
        period: 'string',
        entries: [
          {
            userId: 'string',
            displayName: 'string',
            shortId: 'string',
            metricValue: 'number',
            rank: 'number',
            period: 'string',
          },
        ],
      },
    },
    analyticsEvents: {
      method: 'GET',
      path: '/api/analytics/events?limit={limit}&source={source}&eventType={eventType}&actorUserId={actorUserId}',
      response: {
        events: [
          {
            eventId: 'string',
            at: 'string',
            eventType: 'string',
            source: ['server', 'client'],
            actorUserId: 'string|null',
            matchId: 'string|null',
            roundIndex: 'number|null',
            payload: 'object',
          },
        ],
      },
    },
    analyticsEventsCsv: {
      method: 'GET',
      path: '/api/analytics/events.csv?limit={limit}',
      response: 'text/csv',
    },
    analyticsClientEvent: {
      method: 'POST',
      path: '/api/analytics/client-event',
      request: {
        userId: 'string',
        event_type: 'string',
        payload: 'object',
      },
      response: {
        accepted: 'boolean',
      },
    },
  },
  enums: {
    moves: MOVES,
    matchMode: Object.values(MatchMode),
    matchStatus: Object.values(MatchStatus),
    roundPhase: Object.values(RoundPhase),
  },
});

export const STATE_MACHINE_CONTRACT = Object.freeze({
  matchStates: Object.values(MatchStatus),
  roundStates: Object.values(RoundPhase),
  transitions: {
    match: [
      { from: MatchStatus.SEARCHING, to: MatchStatus.ACTIVE },
      { from: MatchStatus.ACTIVE, to: MatchStatus.FINISHED },
      { from: MatchStatus.FINISHED, to: MatchStatus.EXPIRED },
    ],
    round: [
      { from: RoundPhase.COMMIT, to: RoundPhase.REVEAL },
      { from: RoundPhase.REVEAL, to: RoundPhase.CLOSED },
      { from: RoundPhase.CLOSED, to: RoundPhase.COMMIT },
    ],
  },
});
