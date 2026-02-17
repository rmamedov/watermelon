import './style.css';
import { RiveAsparagusDemo } from './rive/RiveAsparagusDemo.js';

const MOVE_ORDER = Object.freeze(['WATERMELON', 'SCISSORS', 'LEAF', 'SPOON', 'FORK']);

const MOVE_META = Object.freeze({
  WATERMELON: {
    icon: '🍉',
    title: 'Кавун',
    power: 'Сильний проти Ножиць і Вилки',
    beats: ['SCISSORS', 'FORK'],
    losesTo: ['LEAF', 'SPOON'],
  },
  SCISSORS: {
    icon: '✂️',
    title: 'Ножиці',
    power: 'Ріжуть Листок і перемагають Ложку',
    beats: ['LEAF', 'SPOON'],
    losesTo: ['WATERMELON', 'FORK'],
  },
  LEAF: {
    icon: '🍃',
    title: 'Листок',
    power: 'Накриває Кавун і Ложку',
    beats: ['SPOON', 'WATERMELON'],
    losesTo: ['SCISSORS', 'FORK'],
  },
  SPOON: {
    icon: '🥄',
    title: 'Ложка',
    power: 'Б’є Вилку і Кавун',
    beats: ['FORK', 'WATERMELON'],
    losesTo: ['SCISSORS', 'LEAF'],
  },
  FORK: {
    icon: '🍴',
    title: 'Вилка',
    power: 'Проколює Листок і Ножиці',
    beats: ['LEAF', 'SCISSORS'],
    losesTo: ['WATERMELON', 'SPOON'],
  },
});

const SCREEN = Object.freeze({
  LOBBY: 'lobby',
  SEARCH: 'search',
  DUEL: 'duel',
  RESULT: 'result',
});

class ApiError extends Error {
  constructor(message, { status = 500, code = 'INTERNAL_ERROR', details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function randomUserId() {
  const suffix = Math.random().toString(36).slice(2, 8);
  return `player-${suffix}`;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new ApiError(payload.error || `Request failed: ${response.status}`, {
      status: response.status,
      code: payload.code || 'INTERNAL_ERROR',
      details: payload.details || null,
    });
  }

  return payload;
}

function moveBadge(move) {
  const meta = MOVE_META[move];
  if (!meta) {
    return move;
  }

  return `${meta.icon} ${meta.title}`;
}

function formatDateTime(isoValue) {
  if (!isoValue) {
    return '';
  }

  const date = new Date(isoValue);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return new Intl.DateTimeFormat('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

class DuelApp {
  constructor(root) {
    this.root = root;
    this.state = {
      screen: SCREEN.LOBBY,
      statusMessage: 'Завантаження...',
      user: null,
      profile: null,
      dailyLimit: null,
      leaderboard: { entries: [] },
      config: {
        roundDeadlineSeconds: 5,
        winsToVictory: 3,
        displayName: {
          minLength: 2,
          maxLength: 20,
          cooldownHours: 24,
        },
      },
      activeMatch: null,
      committedMovesByRound: new Map(),
      lastError: null,
      onboardingOpen: false,
      displayNameModal: {
        open: false,
        mode: 'edit',
        inputValue: '',
        error: null,
        submitting: false,
      },
    };

    this.eventSource = null;
    this.timerAnimationFrame = null;
    this.displayNamePromptSeenKey = 'duel.displayNamePromptSeen';

    this.bootstrap().catch((error) => {
      this.state.lastError = error.message;
      this.state.statusMessage = `Помилка: ${error.message}`;
      this.render();
    });
  }

  applyProfile(profile) {
    if (!profile) {
      return;
    }

    this.state.profile = profile;
    if (this.state.user) {
      this.state.user.displayName = profile.display_name;
      this.state.user.displayNameSource = profile.display_name_source;
      this.state.user.displayNameUpdatedAt = profile.display_name_updated_at;
    }
  }

  getCurrentUserDisplayName() {
    if (this.state.profile?.display_name) {
      return this.state.profile.display_name;
    }

    if (this.state.user?.displayName) {
      return this.state.user.displayName;
    }

    return 'Гравець';
  }

  hasDisplayNamePromptBeenSeen() {
    return localStorage.getItem(this.displayNamePromptSeenKey) === '1';
  }

  markDisplayNamePromptSeen() {
    localStorage.setItem(this.displayNamePromptSeenKey, '1');
  }

  needsDisplayNamePromptBeforeMatch() {
    const source = this.state.profile?.display_name_source;
    return source !== 'user' && !this.hasDisplayNamePromptBeenSeen();
  }

  async bootstrap() {
    const savedUserId = localStorage.getItem('duel.userId') || randomUserId();
    localStorage.setItem('duel.userId', savedUserId);
    this.userId = savedUserId;

    const onboardingSeen = localStorage.getItem('duel.onboardingSeen') === '1';
    this.state.onboardingOpen = !onboardingSeen;

    const bootstrap = await fetchJson(`/api/bootstrap?userId=${encodeURIComponent(this.userId)}`);
    this.state.user = bootstrap.user;
    this.state.dailyLimit = bootstrap.dailyLimit;
    this.state.leaderboard = bootstrap.leaderboard;
    this.state.config = bootstrap.config;
    this.applyProfile(bootstrap.profile);

    if (this.state.profile?.display_name_source === 'user') {
      this.markDisplayNamePromptSeen();
    }

    this.state.statusMessage = 'Готово до дуелі';

    const activeMatchPayload = await fetchJson(`/api/users/${encodeURIComponent(this.userId)}/active-match`);
    if (activeMatchPayload.match) {
      this.applyMatchState(activeMatchPayload.match);
    }

    this.connectEvents();
    this.trackClientEvent('APP_BOOTSTRAP', {
      hasActiveMatch: Boolean(activeMatchPayload.match),
      displayNameSource: this.state.profile?.display_name_source || null,
    });

    if (this.needsDisplayNamePromptBeforeMatch() && !activeMatchPayload.match) {
      this.state.displayNameModal = {
        open: true,
        mode: 'first-entry',
        inputValue: '',
        error: null,
        submitting: false,
      };
      this.state.statusMessage = 'Вкажи імʼя для дуелей або пропусти з автоіменем';
    }

    this.render();
  }

  connectEvents() {
    if (this.eventSource) {
      this.eventSource.close();
    }

    this.eventSource = new EventSource(`/api/events?userId=${encodeURIComponent(this.userId)}`);

    this.eventSource.onmessage = (event) => {
      try {
        const envelope = JSON.parse(event.data);
        this.handleRealtimeEvent(envelope);
      } catch {
        // ignore malformed event
      }
    };

    this.eventSource.onerror = () => {
      this.state.statusMessage = 'Пробуємо перепідключення...';
      this.render();
    };
  }

  handleRealtimeEvent(envelope) {
    const { type, payload } = envelope;

    if (type === 'MATCH_REQUESTED') {
      this.state.screen = SCREEN.SEARCH;
      this.state.statusMessage = 'Шукаємо суперника...';
    }

    if (type === 'MATCH_FOUND') {
      this.state.statusMessage = 'Суперник знайдений';
    }

    if (type === 'BOT_ASSIGNED') {
      this.state.statusMessage = 'PVP не знайдено, підключено адаптивного бота';
    }

    if (type === 'MATCH_STATE') {
      this.applyMatchState(payload);
    }

    if (type === 'DAILY_LIMIT_UPDATED') {
      this.state.dailyLimit = payload;
    }

    if (type === 'LEADERBOARD_UPDATED') {
      this.state.leaderboard = payload;
    }

    this.render();
  }

  applyMatchState(match) {
    this.state.activeMatch = match;

    if (match.status === 'ACTIVE') {
      this.state.screen = SCREEN.DUEL;
      this.state.statusMessage = match.mode === 'PVP' ? 'Дуель у реальному часі' : 'Дуель проти бота';
    } else if (match.status === 'FINISHED') {
      this.state.screen = SCREEN.RESULT;
      this.state.statusMessage = 'Матч завершено';
    } else if (this.state.screen !== SCREEN.SEARCH) {
      this.state.screen = SCREEN.LOBBY;
    }
  }

  getCurrentRound() {
    if (!this.state.activeMatch) {
      return null;
    }

    return this.state.activeMatch.currentRound;
  }

  getOpponentId(match) {
    return match.players.find((playerId) => playerId !== this.userId) || 'unknown';
  }

  getPlayerInfo(match, playerId) {
    if (!match?.playersInfo) {
      return null;
    }

    return match.playersInfo.find((item) => item.userId === playerId) || null;
  }

  getPlayerDisplayName(match, playerId, { preferSnapshot = true } = {}) {
    if (playerId === this.userId && !match) {
      return this.getCurrentUserDisplayName();
    }

    const info = this.getPlayerInfo(match, playerId);
    const snapshot = info?.displayNameSnapshot;
    const current = info?.displayNameCurrent;
    const fallback = playerId?.startsWith('bot:') ? 'Бот' : `Гравець #${String(playerId || '').slice(-4) || '----'}`;

    if (preferSnapshot) {
      return snapshot || current || fallback;
    }

    return current || snapshot || fallback;
  }

  getPlayerShortId(match, playerId) {
    const info = this.getPlayerInfo(match, playerId);
    if (info?.shortId) {
      return info.shortId;
    }

    return String(playerId || '').slice(-4);
  }

  trackClientEvent(eventType, payload = {}) {
    if (!this.userId) {
      return;
    }

    fetch('/api/analytics/client-event', {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        userId: this.userId,
        event_type: eventType,
        payload: {
          ...payload,
          screen: this.state.screen,
          activeMatchId: this.state.activeMatch?.matchId || null,
        },
      }),
    }).catch(() => {
      // Ignore analytics transport errors.
    });
  }

  trackButtonClick(buttonId, payload = {}) {
    this.trackClientEvent('BUTTON_CLICK', {
      buttonId,
      ...payload,
    });
  }

  openDisplayNameModal(mode = 'edit') {
    const defaultValue = this.state.profile?.display_name_source === 'user' ? this.state.profile.display_name || '' : '';
    this.state.displayNameModal = {
      open: true,
      mode,
      inputValue: defaultValue,
      error: null,
      submitting: false,
    };
    this.render();
  }

  closeDisplayNameModal() {
    if (this.state.displayNameModal.submitting) {
      return;
    }

    this.state.displayNameModal = {
      open: false,
      mode: 'edit',
      inputValue: '',
      error: null,
      submitting: false,
    };
    this.render();
  }

  async requestMatchmaking() {
    try {
      this.state.lastError = null;
      await fetchJson('/api/matchmaking/request', {
        method: 'POST',
        body: JSON.stringify({ userId: this.userId }),
      });
      this.state.screen = SCREEN.SEARCH;
      this.state.statusMessage = 'Шукаємо суперника...';
      this.render();
    } catch (error) {
      this.state.lastError = error.message;
      this.state.statusMessage = error.message;
      this.render();
    }
  }

  async onStartBattleClick() {
    this.trackButtonClick('start-battle');

    if (this.needsDisplayNamePromptBeforeMatch()) {
      this.openDisplayNameModal('pre-match');
      this.state.statusMessage = 'Перед першою дуеллю вкажи імʼя або пропусти з автоіменем';
      this.render();
      return;
    }

    await this.requestMatchmaking();
  }

  async saveDisplayName({ useFallback, startMatchAfterSave }) {
    if (this.state.displayNameModal.submitting) {
      return;
    }

    this.state.displayNameModal.submitting = true;
    this.state.displayNameModal.error = null;
    this.state.lastError = null;
    this.render();

    try {
      const payload = await fetchJson('/api/me/profile', {
        method: 'PATCH',
        body: JSON.stringify(
          useFallback
            ? { userId: this.userId, use_fallback: true }
            : { userId: this.userId, display_name: this.state.displayNameModal.inputValue }
        ),
      });

      this.applyProfile(payload);
      this.markDisplayNamePromptSeen();
      this.state.statusMessage = useFallback ? 'Використовується автоімʼя для дуелей' : 'Імʼя збережено';
      this.state.displayNameModal.submitting = false;
      this.closeDisplayNameModal();

      if (startMatchAfterSave) {
        await this.requestMatchmaking();
      }
    } catch (error) {
      this.state.displayNameModal.submitting = false;
      this.state.displayNameModal.error = error.message;
      this.state.lastError = error.message;
      this.state.statusMessage = error.message;
      this.render();
    }
  }

  async onDisplayNameSaveClick() {
    this.trackButtonClick('save-display-name', {
      mode: this.state.displayNameModal.mode,
      inputLength: this.state.displayNameModal.inputValue.length,
    });

    const shouldStart = this.state.displayNameModal.mode === 'pre-match';
    await this.saveDisplayName({
      useFallback: false,
      startMatchAfterSave: shouldStart,
    });
  }

  async onDisplayNameSkipClick() {
    this.trackButtonClick('skip-display-name', {
      mode: this.state.displayNameModal.mode,
    });

    const shouldStart = this.state.displayNameModal.mode === 'pre-match';
    await this.saveDisplayName({
      useFallback: true,
      startMatchAfterSave: shouldStart,
    });
  }

  onOpenProfileEditClick() {
    this.trackButtonClick('open-profile-name');
    this.openDisplayNameModal('edit');
  }

  canCommitMove(round) {
    if (!round || round.phase !== 'COMMIT') {
      return false;
    }

    return !round.selectionsLocked[this.userId];
  }

  getMyMoveForRound(round) {
    if (!round) {
      return null;
    }

    const roundKey = `${this.state.activeMatch.matchId}:${round.roundIndex}`;
    const hidden = round.selections[this.userId] === '__LOCKED__';
    if (hidden) {
      return this.state.committedMovesByRound.get(roundKey) || null;
    }

    return round.selections[this.userId] || null;
  }

  async onMoveClick(move) {
    const match = this.state.activeMatch;
    const round = this.getCurrentRound();

    if (!match || !round || !this.canCommitMove(round)) {
      return;
    }

    this.trackButtonClick('select-move', {
      move,
      matchId: match.matchId,
      roundIndex: round.roundIndex,
    });

    try {
      this.state.lastError = null;
      const roundKey = `${match.matchId}:${round.roundIndex}`;
      this.state.committedMovesByRound.set(roundKey, move);

      await fetchJson(`/api/matches/${encodeURIComponent(match.matchId)}/rounds/${round.roundIndex}/commit`, {
        method: 'POST',
        body: JSON.stringify({
          userId: this.userId,
          move,
        }),
      });

      this.state.statusMessage = 'Хід зафіксовано, очікуємо суперника';
      this.render();
    } catch (error) {
      this.state.lastError = error.message;
      this.state.statusMessage = error.message;
      this.render();
    }
  }

  async onRematchClick() {
    const match = this.state.activeMatch;

    if (!match || match.status !== 'FINISHED') {
      return;
    }

    this.trackButtonClick('rematch', {
      matchId: match.matchId,
    });

    try {
      this.state.lastError = null;
      const response = await fetchJson(`/api/matches/${encodeURIComponent(match.matchId)}/rematch/offer`, {
        method: 'POST',
        body: JSON.stringify({ userId: this.userId }),
      });

      if (response.status === 'PENDING') {
        this.state.statusMessage = 'Запит на реванш відправлено';
      } else if (response.status === 'CREATED') {
        this.state.statusMessage = 'Реванш створено';
      }

      this.render();
    } catch (error) {
      this.state.lastError = error.message;
      this.state.statusMessage = error.message;
      this.render();
    }
  }

  onBackToLobbyClick() {
    this.trackButtonClick('back-lobby');
    this.state.screen = SCREEN.LOBBY;
    this.state.statusMessage = 'Готово до наступної дуелі';
    this.render();
  }

  onOpenRulesClick() {
    this.trackButtonClick('open-rules');
    this.state.onboardingOpen = true;
    this.render();
  }

  onCloseRulesClick() {
    this.trackButtonClick('close-rules');
    this.state.onboardingOpen = false;
    localStorage.setItem('duel.onboardingSeen', '1');
    this.render();
  }

  buildMoveCard(move, round) {
    const meta = MOVE_META[move];
    const myMove = this.getMyMoveForRound(round);
    const isMyLocked = Boolean(round?.selectionsLocked?.[this.userId]);
    const isCurrentSelection = myMove === move;
    const canSelect = this.canCommitMove(round);

    let stateClass = 'idle';

    if (round?.phase === 'REVEAL' || round?.phase === 'CLOSED') {
      stateClass = 'reveal';
    } else if (isMyLocked && isCurrentSelection) {
      stateClass = 'locked';
    } else if (isCurrentSelection) {
      stateClass = 'selected';
    }

    return `
      <button
        class="move-card ${stateClass}"
        data-action="select-move"
        data-move="${move}"
        ${canSelect ? '' : 'disabled'}
      >
        <span class="move-icon">${meta.icon}</span>
        <span class="move-title">${meta.title}</span>
        <span class="move-power">${meta.power}</span>
      </button>
    `;
  }

  renderTopBar() {
    const user = this.state.user;
    const daily = this.state.dailyLimit;
    const displayName = this.getCurrentUserDisplayName();
    const shortId = this.state.profile?.short_id || this.userId.slice(-4);

    return `
      <header class="topbar">
        <div class="identity">
          <span class="label">Гравець</span>
          <strong>${escapeHtml(displayName)}</strong>
          <span class="muted">ID: ${escapeHtml(shortId)}</span>
        </div>
        <div class="capsule">💠 ${user?.currency ?? 0}</div>
        <div class="capsule">Ліміт: ${daily?.remaining ?? '-'} / ${daily?.total ?? '-'}</div>
        <button class="rule-button" data-action="open-rules">Правила</button>
      </header>
    `;
  }

  renderLeaderboard() {
    const leaderboard = this.state.leaderboard;
    if (!leaderboard || leaderboard.entries.length === 0) {
      return '<p class="muted">Лідерборд поки порожній. Стане активним після перших перемог.</p>';
    }

    const items = leaderboard.entries
      .slice(0, 20)
      .map((entry) => {
        const displayName = entry.displayName || `Гравець #${entry.shortId || '----'}`;
        const shortId = entry.shortId ? `#${entry.shortId}` : '';

        return `
          <li class="leader-item">
            <span>#${entry.rank}</span>
            <span class="leader-name">${escapeHtml(displayName)} ${shortId ? `<em>${escapeHtml(shortId)}</em>` : ''}</span>
            <strong>${entry.metricValue}</strong>
          </li>
        `;
      })
      .join('');

    return `
      <ul class="leader-list">${items}</ul>
      <p class="muted">Метрика: ${escapeHtml(leaderboard.metric)}</p>
    `;
  }

  renderProfilePanel() {
    const profile = this.state.profile;
    if (!profile) {
      return '';
    }

    const hasCustomName = profile.display_name_source === 'user';
    const nextChangeAt = profile.display_name_next_change_at ? formatDateTime(profile.display_name_next_change_at) : '';

    return `
      <section class="panel profile-panel">
        <div class="profile-head">
          <h2>Ім’я в дуелях</h2>
          <button class="secondary-button" data-action="open-profile-name">Змінити</button>
        </div>
        <p class="profile-name">${escapeHtml(profile.display_name)}</p>
        <p class="muted">
          Ім’я бачать інші гравці у дуелях та лідерборді.
          ${hasCustomName ? '' : 'Зараз використовується автоімʼя.'}
        </p>
        ${nextChangeAt ? `<p class="muted">Наступна зміна доступна: ${escapeHtml(nextChangeAt)}</p>` : ''}
      </section>
    `;
  }

  renderOnboardingPanel() {
    if (!this.state.onboardingOpen) {
      return '';
    }

    const rows = MOVE_ORDER.map((move) => {
      const meta = MOVE_META[move];
      const beatsText = meta.beats.map((target) => moveBadge(target)).join(', ');
      const losesText = meta.losesTo.map((target) => moveBadge(target)).join(', ');

      return `
        <li class="rule-row">
          <div class="rule-main">
            <strong>${meta.icon} ${meta.title}</strong>
            <span class="muted">${meta.power}</span>
          </div>
          <div class="rule-meta">
            <span class="rule-beat">Бʼє: ${beatsText}</span>
            <span class="rule-lose">Програє: ${losesText}</span>
          </div>
        </li>
      `;
    }).join('');

    return `
      <section class="rules-overlay reveal-in">
        <article class="rules-sheet">
          <div class="rules-header">
            <h2>Онбордінг: хто кого бʼє</h2>
            <button class="secondary-button rules-close" data-action="close-rules">Зрозуміло</button>
          </div>
          <p class="subtitle">Кожен елемент перемагає 2 елементи і програє 2. Нічия - однаковий вибір.</p>
          <ul class="rule-list">${rows}</ul>
        </article>
      </section>
    `;
  }

  renderDisplayNameModal() {
    const modal = this.state.displayNameModal;
    if (!modal.open) {
      return '';
    }

    const isPreMatch = modal.mode === 'pre-match';
    const isFirstEntry = modal.mode === 'first-entry';
    const showSkip = isPreMatch || isFirstEntry;
    const maxLength = this.state.config?.displayName?.maxLength || 20;

    return `
      <section class="rules-overlay reveal-in">
        <article class="rules-sheet name-sheet">
          <div class="rules-header">
            <h2>${isPreMatch ? 'Як тебе називати?' : 'Зміна імені'}</h2>
          </div>
          <p class="subtitle">
            ${
              showSkip
                ? 'Вкажи імʼя для дуелей. Якщо пропустиш, використаємо автоімʼя.'
                : 'Імʼя бачать інші гравці у дуелях та лідерборді.'
            }
          </p>
          <label class="name-input-wrap">
            <span class="label">Ім’я</span>
            <input
              class="name-input"
              data-role="display-name-input"
              type="text"
              maxlength="${maxLength}"
              autocomplete="nickname"
              placeholder="Напр. Марко"
              value="${escapeHtml(modal.inputValue)}"
            />
          </label>
          ${modal.error ? `<p class="error">${escapeHtml(modal.error)}</p>` : ''}
          <div class="name-actions">
            <button class="primary-button" data-action="save-display-name" ${modal.submitting ? 'disabled' : ''}>
              ${isPreMatch ? 'Зберегти і почати' : 'Зберегти'}
            </button>
            ${
              showSkip
                ? `<button class="secondary-button" data-action="skip-display-name" ${modal.submitting ? 'disabled' : ''}>Пропустити</button>`
                : `<button class="secondary-button" data-action="cancel-display-name" ${modal.submitting ? 'disabled' : ''}>Скасувати</button>`
            }
          </div>
        </article>
      </section>
    `;
  }

  renderRoundShowdown(round, opponentId) {
    const match = this.state.activeMatch;
    if (!match || !round?.outcome || (round.phase !== 'REVEAL' && round.phase !== 'CLOSED')) {
      return '';
    }

    const myMove = round.outcome.playerA === this.userId ? round.outcome.moveA : round.outcome.moveB;
    const opponentMove = round.outcome.playerA === this.userId ? round.outcome.moveB : round.outcome.moveA;
    const myMeta = MOVE_META[myMove];
    const opponentMeta = MOVE_META[opponentMove];
    const myName = this.getPlayerDisplayName(match, this.userId);
    const opponentName = this.getPlayerDisplayName(match, opponentId);

    const winner = round.outcome.winnerId;
    const isDraw = round.outcome.winner === 'draw';
    const myWinnerClass = !isDraw && winner === this.userId ? 'winner' : 'loser';
    const opponentWinnerClass = !isDraw && winner === opponentId ? 'winner' : 'loser';

    let headline = 'Нічия';
    if (!isDraw) {
      const winnerName = this.getPlayerDisplayName(match, winner);
      headline = `Раунд виграв(ла): ${winnerName}`;
    }

    return `
      <section class="showdown-panel reveal-in">
        <h2>${escapeHtml(headline)}</h2>
        <p class="status">${escapeHtml(round.outcome.reason)}</p>
        <div class="showdown-grid">
          <article class="showdown-side ${isDraw ? 'draw' : myWinnerClass}">
            <span class="showdown-label">${escapeHtml(myName)} (Ти)</span>
            <span class="showdown-icon">${myMeta?.icon || '❔'}</span>
            <strong>${escapeHtml(myMeta?.title || myMove)}</strong>
            ${!isDraw && winner === this.userId ? '<span class="winner-chip">Переможець</span>' : ''}
          </article>
          <article class="showdown-side ${isDraw ? 'draw' : opponentWinnerClass}">
            <span class="showdown-label">${escapeHtml(opponentName)}</span>
            <span class="showdown-icon">${opponentMeta?.icon || '❔'}</span>
            <strong>${escapeHtml(opponentMeta?.title || opponentMove)}</strong>
            ${!isDraw && winner === opponentId ? '<span class="winner-chip">Переможець</span>' : ''}
          </article>
        </div>
      </section>
    `;
  }

  renderLobbyScreen() {
    const canStart = (this.state.dailyLimit?.remaining || 0) > 0;

    return `
      <section class="screen-card lobby-card reveal-in">
        <h1>Кавун, Ножиці, Листок</h1>
        <p class="subtitle">Дуель до ${this.state.config.winsToVictory} перемог, раунд триває ${this.state.config.roundDeadlineSeconds} секунд.</p>

        <button class="primary-button" data-action="start-battle" ${canStart ? '' : 'disabled'}>
          Почати битву
        </button>
        <button class="secondary-button" data-action="open-rules">Як працюють елементи</button>
        <a class="secondary-button link-button" href="?mode=rive">Rive demo: Asparagus game</a>

        ${this.renderProfilePanel()}

        <section class="panel">
          <h2>Топ гравців</h2>
          ${this.renderLeaderboard()}
        </section>
      </section>
    `;
  }

  renderSearchScreen() {
    return `
      <section class="screen-card search-card reveal-in">
        <div class="orbit"></div>
        <h1>Пошук суперника</h1>
        <p class="subtitle">Чекаємо PVP. Якщо нікого немає, підключимо розумного бота.</p>
        <p class="status">${escapeHtml(this.state.statusMessage)}</p>
      </section>
    `;
  }

  renderDuelScreen() {
    const match = this.state.activeMatch;
    const round = this.getCurrentRound();

    if (!match || !round) {
      return `
        <section class="screen-card reveal-in">
          <h1>Матч не знайдено</h1>
          <button class="secondary-button" data-action="back-lobby">У лобі</button>
        </section>
      `;
    }

    const opponentId = this.getOpponentId(match);
    const myName = this.getPlayerDisplayName(match, this.userId);
    const opponentName = this.getPlayerDisplayName(match, opponentId);
    const myScore = match.score[this.userId] || 0;
    const opponentScore = match.score[opponentId] || 0;

    const opponentLocked = Boolean(round.selectionsLocked[opponentId]);
    const myLocked = Boolean(round.selectionsLocked[this.userId]);

    let roundMessage = 'Обери елемент до дедлайну';
    if (myLocked && !opponentLocked && round.phase === 'COMMIT') {
      roundMessage = 'Твій хід зафіксовано. Очікуємо суперника';
    }

    if ((round.phase === 'REVEAL' || round.phase === 'CLOSED') && round.outcome) {
      if (round.outcome.winner === 'draw') {
        roundMessage = `Нічия: ${round.outcome.reason}. Повторюємо раунд.`;
      } else if (round.outcome.winnerId === this.userId) {
        roundMessage = `Раунд за тобою: ${round.outcome.reason}`;
      } else {
        roundMessage = `Раунд за ${opponentName}: ${round.outcome.reason}`;
      }
    }

    const showSelection = round.phase === 'COMMIT';
    const moveCards = MOVE_ORDER.map((move) => this.buildMoveCard(move, round)).join('');
    const showdown = this.renderRoundShowdown(round, opponentId);

    return `
      <section class="screen-card duel-card reveal-in">
        <div class="duel-head">
          <div>
            <span class="label">${match.mode === 'PVP' ? 'PVP' : 'PVE'}</span>
            <h1>${escapeHtml(myName)} vs ${escapeHtml(opponentName)}</h1>
            <p class="muted">ID суперника: ${escapeHtml(this.getPlayerShortId(match, opponentId))}</p>
          </div>
          <div class="score-pill">${myScore} : ${opponentScore}</div>
        </div>

        <div class="round-strip">
          <div class="round-meta">
            <span>Раунд ${round.roundIndex}</span>
            <span>до ${match.winsToVictory}</span>
          </div>
          <div class="timer-track">
            <div class="timer-fill" data-role="timer-fill"></div>
          </div>
        </div>

        <p class="status">${escapeHtml(roundMessage)}</p>

        ${showdown}
        ${showSelection ? `<div class="move-grid">${moveCards}</div>` : ''}
      </section>
    `;
  }

  renderResultScreen() {
    const match = this.state.activeMatch;

    if (!match) {
      return this.renderLobbyScreen();
    }

    const opponentId = this.getOpponentId(match);
    const myScore = match.score[this.userId] || 0;
    const opponentScore = match.score[opponentId] || 0;
    const isWinner = match.winnerId === this.userId;
    const winnerName = match.winnerId ? this.getPlayerDisplayName(match, match.winnerId) : 'Невідомо';

    return `
      <section class="screen-card result-card reveal-in">
        <h1>${isWinner ? 'Перемога!' : 'Поразка'}</h1>
        <p class="subtitle">Фінальний рахунок: ${myScore} : ${opponentScore}</p>
        <p class="status">Переміг(ла): ${escapeHtml(winnerName)}</p>
        <p class="muted">${escapeHtml(this.state.statusMessage)}</p>

        <div class="result-actions">
          <button class="primary-button" data-action="rematch" ${
            (this.state.dailyLimit?.remaining || 0) > 0 ? '' : 'disabled'
          }>
            Реванш
          </button>
          <button class="secondary-button" data-action="back-lobby">До меню</button>
        </div>
      </section>
    `;
  }

  attachHandlers() {
    this.root.querySelectorAll('[data-action="start-battle"]').forEach((node) => {
      node.addEventListener('click', () => this.onStartBattleClick());
    });

    this.root.querySelectorAll('[data-action="select-move"]').forEach((node) => {
      node.addEventListener('click', () => {
        const { move } = node.dataset;
        if (move) {
          this.onMoveClick(move);
        }
      });
    });

    this.root.querySelectorAll('[data-action="rematch"]').forEach((node) => {
      node.addEventListener('click', () => this.onRematchClick());
    });

    this.root.querySelectorAll('[data-action="back-lobby"]').forEach((node) => {
      node.addEventListener('click', () => this.onBackToLobbyClick());
    });

    this.root.querySelectorAll('[data-action="open-rules"]').forEach((node) => {
      node.addEventListener('click', () => this.onOpenRulesClick());
    });

    this.root.querySelectorAll('[data-action="close-rules"]').forEach((node) => {
      node.addEventListener('click', () => this.onCloseRulesClick());
    });

    this.root.querySelectorAll('[data-action="open-profile-name"]').forEach((node) => {
      node.addEventListener('click', () => this.onOpenProfileEditClick());
    });

    this.root.querySelectorAll('[data-action="save-display-name"]').forEach((node) => {
      node.addEventListener('click', () => this.onDisplayNameSaveClick());
    });

    this.root.querySelectorAll('[data-action="skip-display-name"]').forEach((node) => {
      node.addEventListener('click', () => this.onDisplayNameSkipClick());
    });

    this.root.querySelectorAll('[data-action="cancel-display-name"]').forEach((node) => {
      node.addEventListener('click', () => {
        this.trackButtonClick('cancel-display-name', {
          mode: this.state.displayNameModal.mode,
        });
        this.closeDisplayNameModal();
      });
    });

    this.root.querySelectorAll('[data-role="display-name-input"]').forEach((node) => {
      node.addEventListener('input', () => {
        this.state.displayNameModal.inputValue = node.value;
      });
      node.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          this.onDisplayNameSaveClick();
        }
      });
    });
  }

  scheduleTimerPaint() {
    if (this.timerAnimationFrame) {
      cancelAnimationFrame(this.timerAnimationFrame);
    }

    const paint = () => {
      const round = this.getCurrentRound();
      const timerFill = this.root.querySelector('[data-role="timer-fill"]');

      if (timerFill && round && round.phase === 'COMMIT') {
        const now = Date.now();
        const startedAt = new Date(round.startedAt).getTime();
        const deadlineAt = new Date(round.deadlineAt).getTime();
        const total = Math.max(deadlineAt - startedAt, 1);
        const left = Math.max(deadlineAt - now, 0);
        const ratio = Math.max(Math.min(left / total, 1), 0);
        timerFill.style.transform = `scaleX(${ratio})`;
      }

      this.timerAnimationFrame = requestAnimationFrame(paint);
    };

    this.timerAnimationFrame = requestAnimationFrame(paint);
  }

  render() {
    const bodyByScreen = {
      [SCREEN.LOBBY]: this.renderLobbyScreen(),
      [SCREEN.SEARCH]: this.renderSearchScreen(),
      [SCREEN.DUEL]: this.renderDuelScreen(),
      [SCREEN.RESULT]: this.renderResultScreen(),
    };

    this.root.innerHTML = `
      <main class="app-shell ${this.state.screen}">
        ${this.renderTopBar()}
        ${bodyByScreen[this.state.screen] || this.renderLobbyScreen()}
        ${this.renderOnboardingPanel()}
        ${this.renderDisplayNameModal()}
        <footer class="footnote">
          <span>${escapeHtml(this.state.statusMessage)}</span>
          ${this.state.lastError ? `<span class="error">${escapeHtml(this.state.lastError)}</span>` : ''}
        </footer>
      </main>
    `;

    this.attachHandlers();
    this.scheduleTimerPaint();
  }
}

const root = document.getElementById('app');
if (!root) {
  throw new Error('Root element #app not found');
}

const params = new URLSearchParams(window.location.search);
const mode = params.get('mode');

if (mode === 'rive') {
  document.body.classList.add('mode-rive');
  new RiveAsparagusDemo(root);
} else {
  document.body.classList.remove('mode-rive');
  new DuelApp(root);
}
