import http from 'node:http';
import path from 'node:path';
import { URL } from 'node:url';
import { API_CONTRACT, STATE_MACHINE_CONTRACT } from './contracts.js';
import { GameService, HttpError } from './services/game-service.js';

function withCorsHeaders(response) {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(response, statusCode, payload) {
  withCorsHeaders(response);
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(payload));
}

function sendCsv(response, statusCode, csv, filename = 'analytics-events.csv') {
  withCorsHeaders(response);
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'text/csv; charset=utf-8');
  response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  response.end(csv);
}

async function readJsonBody(request) {
  const chunks = [];

  for await (const chunk of request) {
    chunks.push(chunk);
  }

  if (chunks.length === 0) {
    return {};
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) {
    return {};
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
}

function getPathParams(pattern, pathname) {
  const match = pathname.match(pattern);
  if (!match) {
    return null;
  }

  return match.groups || null;
}

export function createGameServer({ port = 8787, configOverrides = {} } = {}) {
  const statePersistenceEnabled = process.env.GAME_STATE_PERSISTENCE !== 'false';
  const stateFilePath = process.env.GAME_STATE_FILE || path.resolve(process.cwd(), 'runtime-data', 'game-state.json');
  const flushDebounceMs = Number(process.env.GAME_STATE_FLUSH_DEBOUNCE_MS || 0);
  const gameService = new GameService({
    configOverrides,
    persistence: {
      enabled: statePersistenceEnabled,
      filePath: stateFilePath,
      flushDebounceMs,
    },
  });
  let keepAliveTimer = null;

  const server = http.createServer(async (request, response) => {
    const method = request.method || 'GET';
    const requestUrl = new URL(request.url || '/', 'http://localhost');
    const pathname = requestUrl.pathname;

    try {
      if (method === 'OPTIONS') {
        withCorsHeaders(response);
        response.statusCode = 204;
        response.end();
        return;
      }

      if (method === 'GET' && pathname === '/api/contracts') {
        sendJson(response, 200, API_CONTRACT);
        return;
      }

      if (method === 'GET' && pathname === '/api/state-machine') {
        sendJson(response, 200, STATE_MACHINE_CONTRACT);
        return;
      }

      if (method === 'GET' && pathname === '/api/bootstrap') {
        const userId = requestUrl.searchParams.get('userId');
        sendJson(response, 200, gameService.getBootstrap(userId));
        return;
      }

      if (method === 'GET' && pathname === '/api/me/profile') {
        const userId = requestUrl.searchParams.get('userId');
        if (!userId) {
          throw new HttpError(400, 'userId is required', { code: 'USER_ID_REQUIRED' });
        }

        sendJson(response, 200, gameService.getProfile(userId));
        return;
      }

      if (method === 'PATCH' && pathname === '/api/me/profile') {
        const body = await readJsonBody(request);
        sendJson(
          response,
          200,
          gameService.updateProfile({
            userId: body.userId,
            displayName: body.display_name,
            useFallback: Boolean(body.use_fallback),
          })
        );
        return;
      }

      if (method === 'GET' && pathname === '/api/events') {
        const userId = requestUrl.searchParams.get('userId');
        if (!userId) {
          throw new HttpError(400, 'userId is required');
        }

        withCorsHeaders(response);
        response.writeHead(200, {
          'Content-Type': 'text/event-stream',
          Connection: 'keep-alive',
          'Cache-Control': 'no-cache',
        });

        response.write(': connected\n\n');
        const unsubscribe = gameService.subscribe(userId, response);

        request.on('close', () => {
          unsubscribe();
        });

        return;
      }

      if (method === 'POST' && pathname === '/api/matchmaking/request') {
        const body = await readJsonBody(request);
        sendJson(response, 200, gameService.requestMatchmaking(body.userId));
        return;
      }

      const activeMatchParams = getPathParams(/^\/api\/users\/(?<userId>[^/]+)\/active-match$/, pathname);
      if (method === 'GET' && activeMatchParams) {
        const { userId } = activeMatchParams;
        const match = gameService.getActiveMatchForUser(userId);
        sendJson(response, 200, {
          match: match ? gameService.toMatchDto(match, userId) : null,
        });
        return;
      }

      const matchParams = getPathParams(/^\/api\/matches\/(?<matchId>[^/]+)$/, pathname);
      if (method === 'GET' && matchParams) {
        const { matchId } = matchParams;
        const viewerUserId = requestUrl.searchParams.get('userId');
        const match = gameService.getMatch(matchId, viewerUserId);

        if (!match) {
          sendJson(response, 404, { error: 'Match not found' });
          return;
        }

        sendJson(response, 200, match);
        return;
      }

      const matchEventsParams = getPathParams(/^\/api\/matches\/(?<matchId>[^/]+)\/events$/, pathname);
      if (method === 'GET' && matchEventsParams) {
        sendJson(response, 200, {
          events: gameService.getMatchEvents(matchEventsParams.matchId),
        });
        return;
      }

      const roundCommitParams = getPathParams(
        /^\/api\/matches\/(?<matchId>[^/]+)\/rounds\/(?<roundIndex>\d+)\/commit$/,
        pathname
      );
      if (method === 'POST' && roundCommitParams) {
        const body = await readJsonBody(request);
        const result = gameService.submitMove({
          matchId: roundCommitParams.matchId,
          roundIndex: Number(roundCommitParams.roundIndex),
          userId: body.userId,
          move: body.move,
        });
        sendJson(response, 200, result);
        return;
      }

      const rematchParams = getPathParams(/^\/api\/matches\/(?<matchId>[^/]+)\/rematch\/offer$/, pathname);
      if (method === 'POST' && rematchParams) {
        const body = await readJsonBody(request);
        const result = gameService.offerRematch(rematchParams.matchId, body.userId);
        sendJson(response, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/leaderboard') {
        const metric = requestUrl.searchParams.get('metric') || undefined;
        const period = requestUrl.searchParams.get('period') || undefined;
        sendJson(response, 200, gameService.getLeaderboard({ metric, period }));
        return;
      }

      if (method === 'GET' && pathname === '/api/analytics/events') {
        const limit = Number(requestUrl.searchParams.get('limit') || 200);
        const source = requestUrl.searchParams.get('source') || undefined;
        const eventType = requestUrl.searchParams.get('eventType') || undefined;
        const actorUserId = requestUrl.searchParams.get('actorUserId') || undefined;
        sendJson(response, 200, {
          events: gameService.getAnalyticsEvents({
            limit,
            source,
            eventType,
            actorUserId,
          }),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/analytics/events.csv') {
        const limit = Number(requestUrl.searchParams.get('limit') || 5000);
        const source = requestUrl.searchParams.get('source') || undefined;
        const eventType = requestUrl.searchParams.get('eventType') || undefined;
        const actorUserId = requestUrl.searchParams.get('actorUserId') || undefined;
        const csv = gameService.exportAnalyticsCsv({
          limit,
          source,
          eventType,
          actorUserId,
        });
        sendCsv(response, 200, csv);
        return;
      }

      if (method === 'POST' && pathname === '/api/analytics/client-event') {
        const body = await readJsonBody(request);
        sendJson(
          response,
          200,
          gameService.trackClientEvent({
            userId: body.userId,
            eventType: body.event_type,
            payload: body.payload || {},
          })
        );
        return;
      }

      sendJson(response, 404, { error: 'Not found' });
    } catch (error) {
      const statusCode = error instanceof HttpError ? error.status : 500;
      sendJson(response, statusCode, {
        error: error.message || 'Internal server error',
        code: error.code || 'INTERNAL_ERROR',
        details: error.details || null,
      });
    }
  });

  async function start() {
    gameService.start();
    keepAliveTimer = setInterval(() => {
      for (const subscribers of gameService.streamSubscribers.values()) {
        for (const subscriber of subscribers) {
          subscriber.write(': keepalive\n\n');
        }
      }
    }, 15000);

    await new Promise((resolve) => {
      server.listen(port, () => resolve());
    });

    const address = server.address();
    const safePort = typeof address === 'object' && address ? address.port : port;

    return {
      port: safePort,
      baseUrl: `http://127.0.0.1:${safePort}`,
    };
  }

  async function stop() {
    if (keepAliveTimer) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }

    gameService.stop();

    await new Promise((resolve) => {
      server.close(() => resolve());
    });
  }

  return {
    start,
    stop,
    server,
    gameService,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 8787);
  const app = createGameServer({ port });
  let isShuttingDown = false;

  const gracefulShutdown = async (signal) => {
    if (isShuttingDown) {
      return;
    }

    isShuttingDown = true;

    try {
      await app.stop();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(`Failed to stop server on ${signal}:`, error);
      process.exit(1);
      return;
    }

    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void gracefulShutdown('SIGTERM');
  });

  process.on('SIGINT', () => {
    void gracefulShutdown('SIGINT');
  });

  app.start().then(({ baseUrl }) => {
    // eslint-disable-next-line no-console
    console.log(`Game backend running on ${baseUrl}`);
  });
}
