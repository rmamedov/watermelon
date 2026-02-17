const RIVE_RUNTIME_SCRIPT_URL = 'https://unpkg.com/@rive-app/canvas@2.30.4/rive.js';
const RIVE_FILE_URL = '/asparagus-game.riv';

const STATE_MACHINE_CANDIDATES = Object.freeze([
  'State Machine Wind',
  'State Machine 1',
  'State Machine Zhabofey',
]);

const ROUND_DURATION_SECONDS = 45;
const FAIL_TILT_ABS = 0.96;
const FAIL_HOLD_SECONDS = 0.55;
const BEST_SCORE_STORAGE_KEY = 'rive.asparagus.balance.best';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const rand = (min, max) => min + Math.random() * (max - min);

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function safeName(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function resolveInputType(input, runtime) {
  const enumType = runtime?.StateMachineInputType;
  if (enumType) {
    if (input.type === enumType.Trigger) {
      return 'trigger';
    }
    if (input.type === enumType.Boolean) {
      return 'boolean';
    }
    if (input.type === enumType.Number) {
      return 'number';
    }
  }

  if (typeof input.fire === 'function' && typeof input.value !== 'number' && typeof input.value !== 'boolean') {
    return 'trigger';
  }
  if (typeof input.value === 'boolean') {
    return 'boolean';
  }
  if (typeof input.value === 'number') {
    return 'number';
  }
  if (typeof input.fire === 'function') {
    return 'trigger';
  }

  return 'unknown';
}

function fitValueToInputRange(input, normalized) {
  const bounded = clamp(normalized, 0, 1);
  const min = Number.isFinite(input.min) ? Number(input.min) : 0;
  const max = Number.isFinite(input.max) ? Number(input.max) : 1;

  if (max <= min) {
    return bounded;
  }

  return min + bounded * (max - min);
}

function loadRiveRuntimeScript() {
  if (window.rive?.Rive) {
    return Promise.resolve(window.rive);
  }

  return new Promise((resolve, reject) => {
    const scriptId = 'rive-canvas-runtime';
    const existing = document.getElementById(scriptId);

    if (existing) {
      const startedAt = Date.now();
      const checkReady = () => {
        if (window.rive?.Rive) {
          resolve(window.rive);
          return;
        }
        if (Date.now() - startedAt > 12000) {
          reject(new Error('Rive runtime script timeout'));
          return;
        }
        setTimeout(checkReady, 60);
      };

      checkReady();
      return;
    }

    const script = document.createElement('script');
    script.id = scriptId;
    script.src = RIVE_RUNTIME_SCRIPT_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';

    script.onload = () => {
      if (window.rive?.Rive) {
        resolve(window.rive);
      } else {
        reject(new Error('Rive runtime loaded but window.rive is missing'));
      }
    };

    script.onerror = () => {
      reject(new Error('Failed to load Rive runtime script'));
    };

    document.head.append(script);
  });
}

export class RiveAsparagusDemo {
  constructor(rootElement) {
    this.root = rootElement;

    this.riveRuntime = null;
    this.rive = null;
    this.riveLoaded = false;

    this.numberInputs = [];
    this.booleanInputs = [];
    this.triggerInputs = [];
    this.stateMachineNames = [];
    this.animationNames = [];
    this.characterAnimations = {
      idle: null,
      left: null,
      right: null,
      faceCalm: null,
      facePanic: null,
      faceHappy: null,
    };
    this.currentMovementAnimation = null;
    this.lastEmotionCueTs = 0;

    this.gameRunning = false;
    this.lastFrameTimestamp = 0;
    this.rafId = null;
    this.lastControlTriggerTs = 0;

    this.leftPressed = false;
    this.rightPressed = false;
    this.lastControlDirection = 0;

    this.elapsed = 0;
    this.timeLeft = ROUND_DURATION_SECONDS;
    this.score = 0;
    this.bestScore = Number(localStorage.getItem(BEST_SCORE_STORAGE_KEY) || 0);

    this.tilt = 0;
    this.angularVelocity = 0;
    this.driftTarget = 0;
    this.driftRetargetIn = 0.4;
    this.fallHold = 0;
    this.emotion = '';

    this.renderLayout();
    this.bindEvents();
    this.updateHud();
    this.setEmotion('calm');
    this.setStatus('Завантажую Rive runtime...');

    this.initialize().catch((error) => {
      const details = error instanceof Error ? error.message : String(error);
      this.runtimeStatusNode.textContent = 'error';
      this.runtimeStatusNode.classList.add('error');
      this.startBtn.disabled = true;
      this.leftBtn.disabled = true;
      this.rightBtn.disabled = true;
      this.setStatus(`Не вдалося підключити Rive (${details}).`, 'error');
    });
  }

  renderLayout() {
    this.root.innerHTML = `
      <main class="rive-balance-app">
        <section class="rive-balance-stage">
          <canvas id="riveCanvas" aria-label="Asparagus balance canvas"></canvas>
          <div class="rive-stage-shade"></div>

          <header class="rive-top-hud">
            <div class="rive-top-row">
              <a class="secondary-button link-button rive-back" href="?">Назад</a>
              <span class="capsule">Runtime: <strong id="runtimeStatus">loading...</strong></span>
            </div>
            <div class="rive-stats">
              <div class="rive-stat">
                <span>Час</span>
                <strong id="timeValue">${ROUND_DURATION_SECONDS.toFixed(1)}s</strong>
              </div>
              <div class="rive-stat">
                <span>Рахунок</span>
                <strong id="scoreValue">0</strong>
              </div>
              <div class="rive-stat">
                <span>Best</span>
                <strong id="bestValue">0</strong>
              </div>
              <div class="rive-stat">
                <span>Нахил</span>
                <strong id="tiltValue">0%</strong>
              </div>
            </div>
            <div class="timer-track rive-balance-timer">
              <div id="timerFill" class="timer-fill"></div>
            </div>
          </header>

          <div class="rive-center-line" aria-hidden="true"></div>

          <div class="rive-status-wrap">
            <p id="statusText" class="rive-status">...</p>
          </div>

          <div id="startOverlay" class="rive-start-overlay">
            <article class="rive-start-card">
              <h1>Asparagus Balance</h1>
              <p>Утримуй аспарагус рівно стрілками внизу. Якщо завалиться вбік — програш.</p>
              <button id="startBtn" class="primary-button" type="button" disabled>Почати</button>
            </article>
          </div>
        </section>

        <footer class="rive-controls-bar">
          <button id="leftBtn" class="rive-arrow-btn left" type="button" aria-label="Нахил вліво" disabled>
            <span>←</span>
          </button>
          <button id="rightBtn" class="rive-arrow-btn right" type="button" aria-label="Нахил вправо" disabled>
            <span>→</span>
          </button>
        </footer>
      </main>
    `;

    this.stageNode = this.root.querySelector('.rive-balance-stage');
    this.canvas = this.root.querySelector('#riveCanvas');
    this.runtimeStatusNode = this.root.querySelector('#runtimeStatus');
    this.timeNode = this.root.querySelector('#timeValue');
    this.scoreNode = this.root.querySelector('#scoreValue');
    this.bestNode = this.root.querySelector('#bestValue');
    this.tiltNode = this.root.querySelector('#tiltValue');
    this.timerFill = this.root.querySelector('#timerFill');
    this.statusNode = this.root.querySelector('#statusText');
    this.startOverlay = this.root.querySelector('#startOverlay');
    this.startBtn = this.root.querySelector('#startBtn');
    this.leftBtn = this.root.querySelector('#leftBtn');
    this.rightBtn = this.root.querySelector('#rightBtn');
  }

  bindEvents() {
    this.startBtn.addEventListener('click', () => {
      this.startGame();
    });

    this.bindHold(this.leftBtn, -1);
    this.bindHold(this.rightBtn, 1);

    window.addEventListener('keydown', (event) => {
      if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
        event.preventDefault();
        this.onControlDown(-1);
      }
      if (event.code === 'ArrowRight' || event.code === 'KeyD') {
        event.preventDefault();
        this.onControlDown(1);
      }
    });

    window.addEventListener('keyup', (event) => {
      if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
        event.preventDefault();
        this.onControlUp(-1);
      }
      if (event.code === 'ArrowRight' || event.code === 'KeyD') {
        event.preventDefault();
        this.onControlUp(1);
      }
    });

    window.addEventListener('blur', () => {
      this.releaseControls();
    });

    window.addEventListener('resize', () => this.resizeCanvas(), { passive: true });
    window.addEventListener(
      'orientationchange',
      () => {
        setTimeout(() => this.resizeCanvas(), 130);
      },
      { passive: true },
    );
  }

  bindHold(button, direction) {
    const onDown = (event) => {
      event.preventDefault();
      this.onControlDown(direction);
    };

    const onUp = (event) => {
      event.preventDefault();
      this.onControlUp(direction);
    };

    button.addEventListener('pointerdown', onDown);
    button.addEventListener('pointerup', onUp);
    button.addEventListener('pointercancel', onUp);
    button.addEventListener('pointerleave', onUp);
    button.addEventListener('lostpointercapture', onUp);
  }

  async initialize() {
    this.riveRuntime = await loadRiveRuntimeScript();
    this.runtimeStatusNode.textContent = 'loaded';

    await this.createRiveInstance(STATE_MACHINE_CANDIDATES);
    this.riveLoaded = true;
    this.collectInputs();
    this.collectAnimations();
    this.resizeCanvas();
    this.setStatus('Готово. Тисни "Почати".');
    this.leftBtn.disabled = false;
    this.rightBtn.disabled = false;
    this.startBtn.disabled = false;
  }

  async createRiveInstance(stateMachines) {
    const { Rive, Layout, Fit, Alignment } = this.riveRuntime;

    const create = (machines) =>
      new Promise((resolve, reject) => {
        let settled = false;
        const timeoutId = setTimeout(() => {
          if (settled) {
            return;
          }
          settled = true;
          reject(new Error('Rive load timeout'));
        }, 12000);

        this.rive = new Rive({
          src: RIVE_FILE_URL,
          canvas: this.canvas,
          autoplay: true,
          stateMachines: machines,
          layout: new Layout({
            fit: Fit.Cover,
            alignment: Alignment.Center,
          }),
          onLoad: () => {
            if (settled) {
              return;
            }
            settled = true;
            clearTimeout(timeoutId);
            resolve();
          },
          onLoadError: (error) => {
            if (settled) {
              return;
            }
            settled = true;
            clearTimeout(timeoutId);
            reject(error instanceof Error ? error : new Error(String(error)));
          },
        });
      });

    try {
      await create(stateMachines);
    } catch {
      await create([]);
    }
  }

  getStateMachineNames() {
    if (!this.rive) {
      return [];
    }

    if (Array.isArray(this.rive.stateMachineNames)) {
      return this.rive.stateMachineNames;
    }

    if (typeof this.rive.stateMachineNames === 'function') {
      try {
        const names = this.rive.stateMachineNames();
        return Array.isArray(names) ? names : [];
      } catch {
        return [];
      }
    }

    return [];
  }

  collectInputs() {
    this.numberInputs = [];
    this.booleanInputs = [];
    this.triggerInputs = [];

    this.stateMachineNames = unique([...STATE_MACHINE_CANDIDATES, ...this.getStateMachineNames()]);
    this.stateMachineNames.forEach((machineName) => {
      let inputs = [];
      try {
        inputs = this.rive.stateMachineInputs(machineName) || [];
      } catch {
        inputs = [];
      }

      inputs.forEach((input) => {
        const type = resolveInputType(input, this.riveRuntime);
        const entry = { machineName, input, name: safeName(input.name) };
        if (type === 'number') {
          this.numberInputs.push(entry);
        } else if (type === 'boolean') {
          this.booleanInputs.push(entry);
        } else if (type === 'trigger') {
          this.triggerInputs.push(entry);
        }
      });
    });
  }

  getAnimationNames() {
    if (!this.rive) {
      return [];
    }

    if (Array.isArray(this.rive.animationNames)) {
      return this.rive.animationNames;
    }

    if (typeof this.rive.animationNames === 'function') {
      try {
        const names = this.rive.animationNames();
        return Array.isArray(names) ? names : [];
      } catch {
        return [];
      }
    }

    return [];
  }

  collectAnimations() {
    this.animationNames = this.getAnimationNames();
    const names = this.animationNames;
    const lowerNames = names.map((name) => ({ name, lower: safeName(name) }));

    const pick = (keywords) =>
      lowerNames.find((item) => keywords.some((word) => item.lower.includes(word)))?.name || null;

    this.characterAnimations = {
      idle: pick(['char-idle', 'idle']),
      left: pick(['char-fall-to-left', 'fall-to-left', 'to-left']),
      right: pick(['char-fall-to-right', 'fall-to-right', 'to-right']),
      faceCalm: pick(['char-say', 'speech-char', 'mouth-smile']),
      facePanic: pick(['char-pause', 'cold', 'panic']),
      faceHappy: pick(['mouth-smile', 'char-say']),
    };
  }

  onControlDown(direction) {
    if (direction < 0) {
      this.leftPressed = true;
      this.leftBtn.classList.add('pressed');
    } else {
      this.rightPressed = true;
      this.rightBtn.classList.add('pressed');
    }

    if (!this.gameRunning) {
      return;
    }

    this.triggerControlAnimation(direction);
  }

  onControlUp(direction) {
    if (direction < 0) {
      this.leftPressed = false;
      this.leftBtn.classList.remove('pressed');
    } else {
      this.rightPressed = false;
      this.rightBtn.classList.remove('pressed');
    }
  }

  releaseControls() {
    this.leftPressed = false;
    this.rightPressed = false;
    this.leftBtn.classList.remove('pressed');
    this.rightBtn.classList.remove('pressed');
  }

  startGame() {
    if (!this.riveLoaded) {
      return;
    }

    if (!document.fullscreenElement && document.documentElement?.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }

    this.gameRunning = true;
    this.releaseControls();
    this.elapsed = 0;
    this.timeLeft = ROUND_DURATION_SECONDS;
    this.score = 0;
    this.tilt = 0;
    this.angularVelocity = 0;
    this.driftTarget = 0;
    this.driftRetargetIn = rand(0.35, 0.8);
    this.fallHold = 0;
    this.lastFrameTimestamp = 0;
    this.lastControlDirection = 0;
    this.currentMovementAnimation = null;
    this.startOverlay.classList.add('hidden');
    this.setEmotion('calm');
    this.updateCharacterMovementAnimation(0, 0);
    this.setStatus('Тримай баланс. Кнопки знизу керують нахилом.');
    this.updateHud();
    this.fireGenericTrigger('start');

    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = requestAnimationFrame((ts) => this.tick(ts));
  }

  endGame({ won }) {
    this.gameRunning = false;
    this.releaseControls();

    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      localStorage.setItem(BEST_SCORE_STORAGE_KEY, String(this.bestScore));
    }

    if (won) {
      this.setEmotion('happy');
      this.setStatus(`Перемога. ${this.score} очок за ${ROUND_DURATION_SECONDS} секунд.`, 'success');
    } else {
      this.setEmotion('falling');
      this.setStatus(`Аспарагус впав. Рахунок: ${this.score}. Спробуй ще раз.`, 'warning');
    }

    this.startBtn.textContent = 'Ще раз';
    this.startOverlay.classList.remove('hidden');
    this.updateHud();
    this.fireGenericTrigger(won ? 'win' : 'lose');
  }

  tick(timestamp) {
    if (!this.gameRunning) {
      return;
    }

    if (!this.lastFrameTimestamp) {
      this.lastFrameTimestamp = timestamp;
    }

    const dt = Math.min((timestamp - this.lastFrameTimestamp) / 1000, 0.045);
    this.lastFrameTimestamp = timestamp;

    this.elapsed += dt;
    this.timeLeft = Math.max(0, ROUND_DURATION_SECONDS - this.elapsed);

    this.driftRetargetIn -= dt;
    if (this.driftRetargetIn <= 0) {
      this.driftRetargetIn = rand(0.3, 0.85);
      this.driftTarget = rand(-0.92, 0.92);
    }

    const naturalForce = (this.driftTarget - this.tilt) * 1.55;
    const controlDirection = (this.rightPressed ? 1 : 0) - (this.leftPressed ? 1 : 0);
    const controlForce = controlDirection * 4.2;

    this.angularVelocity += (naturalForce + controlForce) * dt;
    this.angularVelocity *= Math.exp(-3.8 * dt);
    this.tilt = clamp(this.tilt + this.angularVelocity * dt, -1.24, 1.24);

    const absTilt = Math.abs(this.tilt);
    const centeredBonus = clamp(1 - absTilt * 1.15, 0, 1);
    this.score += Math.round((12 + centeredBonus * 18) * dt * 10) / 10;

    if (absTilt > FAIL_TILT_ABS) {
      this.fallHold += dt;
    } else {
      this.fallHold = Math.max(0, this.fallHold - dt * 1.5);
    }

    if (controlDirection !== 0) {
      this.triggerControlAnimation(controlDirection);
    }

    this.syncRiveInputs({
      dt,
      absTilt,
      controlDirection,
      panic: clamp((absTilt - 0.55) / 0.45, 0, 1),
      progress: clamp(this.elapsed / ROUND_DURATION_SECONDS, 0, 1),
    });

    this.updateCharacterMovementAnimation(controlDirection, absTilt);

    if (this.fallHold >= FAIL_HOLD_SECONDS) {
      this.endGame({ won: false });
      return;
    }

    if (this.timeLeft <= 0) {
      this.endGame({ won: true });
      return;
    }

    this.updateEmotion(absTilt, controlDirection);
    this.updateHud();

    this.rafId = requestAnimationFrame((ts) => this.tick(ts));
  }

  triggerControlAnimation(direction) {
    const now = performance.now();
    if (now - this.lastControlTriggerTs < 110) {
      return;
    }

    this.lastControlTriggerTs = now;
    this.lastControlDirection = direction;

    const keywords = direction < 0 ? ['left', 'go-left', 'tap', 'trigger'] : ['right', 'go-right', 'tap', 'trigger'];
    const direct = this.triggerInputs.filter((entry) => keywords.some((word) => entry.name.includes(word)));
    const fallback = this.triggerInputs.filter((entry) => /tap|trigger|play|tilt|asparagus/.test(entry.name));
    const target = direct.length ? direct : fallback.length ? fallback : this.triggerInputs.slice(0, 1);

    target.forEach((entry) => {
      try {
        entry.input.fire();
      } catch {
        // Ignore runtime-specific trigger errors.
      }
    });
  }

  playAnimation(name) {
    if (!name || !this.rive || typeof this.rive.play !== 'function') {
      return;
    }

    try {
      this.rive.play(name);
    } catch {
      // Ignore unavailable animation play in current runtime mode.
    }
  }

  updateCharacterMovementAnimation(controlDirection, absTilt) {
    let key = 'idle';
    if (controlDirection < 0 || this.tilt < -0.2 || (absTilt > 0.7 && this.tilt < 0)) {
      key = 'left';
    } else if (controlDirection > 0 || this.tilt > 0.2 || (absTilt > 0.7 && this.tilt > 0)) {
      key = 'right';
    }

    if (this.currentMovementAnimation === key) {
      return;
    }

    this.currentMovementAnimation = key;
    const target = this.characterAnimations[key];
    if (target) {
      this.playAnimation(target);
      return;
    }

    if (key === 'left') {
      this.fireGenericTrigger('left');
    } else if (key === 'right') {
      this.fireGenericTrigger('right');
    } else {
      this.fireGenericTrigger('calm');
    }
  }

  fireGenericTrigger(kind) {
    if (!this.triggerInputs.length) {
      return;
    }

    const byKind = {
      start: ['start', 'tap', 'trigger', 'play'],
      win: ['win', 'happy', 'smile', 'trigger'],
      lose: ['fall', 'lose', 'panic', 'trigger'],
      left: ['left', 'go-left', 'tilt', 'trigger'],
      right: ['right', 'go-right', 'tilt', 'trigger'],
      calm: ['idle', 'play', 'trigger'],
      focused: ['tilt', 'play', 'trigger'],
      panic: ['panic', 'fall', 'trigger'],
      happy: ['happy', 'smile', 'trigger'],
    };

    const keywords = byKind[kind] || ['trigger'];
    const matched = this.triggerInputs.filter((entry) => keywords.some((word) => entry.name.includes(word)));
    const target = matched.length ? matched : this.triggerInputs.slice(0, 1);

    target.forEach((entry) => {
      try {
        entry.input.fire();
      } catch {
        // Ignore runtime-specific trigger errors.
      }
    });
  }

  syncRiveInputs({ absTilt, controlDirection, panic, progress }) {
    const sideNormalized = clamp((this.tilt + 1) / 2, 0, 1);
    const windNormalized = clamp(absTilt, 0, 1);
    const controlPulse = controlDirection === 0 ? 0.12 : 1;
    const centered = clamp(1 - absTilt, 0, 1);

    this.numberInputs.forEach((entry, index) => {
      let normalized = 0.5;

      if (entry.name.includes('side')) {
        normalized = sideNormalized;
      } else if (entry.name.includes('wind')) {
        normalized = windNormalized;
      } else if (entry.name.includes('asparagus')) {
        normalized = centered;
      } else if (entry.name.includes('theme')) {
        normalized = panic;
      } else {
        if (index % 3 === 0) {
          normalized = sideNormalized;
        } else if (index % 3 === 1) {
          normalized = progress;
        } else {
          normalized = controlPulse;
        }
      }

      try {
        entry.input.value = fitValueToInputRange(entry.input, normalized);
      } catch {
        // Ignore failed writes for unsupported inputs.
      }
    });

    this.booleanInputs.forEach((entry) => {
      let value = false;

      if (entry.name.includes('side') || entry.name.includes('right')) {
        value = this.tilt > 0;
      } else if (entry.name.includes('left')) {
        value = this.tilt < 0;
      } else if (entry.name.includes('panic') || entry.name.includes('fall') || entry.name.includes('danger')) {
        value = panic > 0.52;
      } else if (entry.name.includes('happy') || entry.name.includes('smile')) {
        value = panic < 0.14 && this.gameRunning;
      } else if (entry.name.includes('theme')) {
        value = panic > 0.6;
      } else if (entry.name.includes('pause') || entry.name.includes('stop')) {
        value = !this.gameRunning;
      } else if (entry.name.includes('tilt')) {
        value = absTilt > 0.16;
      }

      try {
        entry.input.value = value;
      } catch {
        // Ignore failed writes for unsupported inputs.
      }
    });
  }

  updateEmotion(absTilt, controlDirection) {
    if (!this.gameRunning) {
      return;
    }

    if (absTilt > 0.88) {
      this.setEmotion('falling');
      return;
    }

    if (absTilt > 0.64) {
      this.setEmotion('panic');
      return;
    }

    if (absTilt > 0.34 || controlDirection !== 0) {
      this.setEmotion('focused');
      return;
    }

    this.setEmotion('calm');
  }

  setEmotion(nextEmotion) {
    if (this.emotion === nextEmotion) {
      return;
    }
    this.emotion = nextEmotion;

    if (this.stageNode) {
      this.stageNode.classList.remove('emotion-calm', 'emotion-focused', 'emotion-panic', 'emotion-falling', 'emotion-happy');
      this.stageNode.classList.add(`emotion-${nextEmotion}`);
    }

    const now = performance.now();
    if (now - this.lastEmotionCueTs < 220) {
      return;
    }
    this.lastEmotionCueTs = now;

    if (nextEmotion === 'happy') {
      if (this.characterAnimations.faceHappy) {
        this.playAnimation(this.characterAnimations.faceHappy);
      }
      this.fireGenericTrigger('happy');
      return;
    }

    if (nextEmotion === 'panic' || nextEmotion === 'falling') {
      if (this.characterAnimations.facePanic) {
        this.playAnimation(this.characterAnimations.facePanic);
      }
      this.fireGenericTrigger('panic');
      return;
    }

    if (this.characterAnimations.faceCalm) {
      this.playAnimation(this.characterAnimations.faceCalm);
    }
    this.fireGenericTrigger(nextEmotion === 'focused' ? 'focused' : 'calm');
  }

  updateHud() {
    this.timeNode.textContent = `${this.timeLeft.toFixed(1)}s`;
    this.scoreNode.textContent = `${Math.floor(this.score)}`;
    this.bestNode.textContent = `${Math.floor(this.bestScore)}`;
    this.tiltNode.textContent = `${Math.round(Math.abs(this.tilt) * 100)}%`;

    const timerRatio = clamp(this.timeLeft / ROUND_DURATION_SECONDS, 0, 1);
    this.timerFill.style.transform = `scaleX(${timerRatio})`;

    if (this.stageNode) {
      const tiltDegrees = clamp(this.tilt * 8, -8, 8);
      const shift = clamp(this.tilt * 14, -14, 14);
      this.stageNode.style.setProperty('--tilt-deg', `${tiltDegrees}deg`);
      this.stageNode.style.setProperty('--tilt-shift', `${shift}px`);
    }
  }

  setStatus(text, mode = 'info') {
    this.statusNode.textContent = text;
    this.statusNode.classList.remove('status-success', 'status-warning', 'status-error');

    if (mode === 'success') {
      this.statusNode.classList.add('status-success');
    } else if (mode === 'warning') {
      this.statusNode.classList.add('status-warning');
    } else if (mode === 'error') {
      this.statusNode.classList.add('status-error');
    }
  }

  resizeCanvas() {
    if (!this.canvas) {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const nextWidth = Math.max(1, Math.round(rect.width * dpr));
    const nextHeight = Math.max(1, Math.round(rect.height * dpr));

    if (this.canvas.width !== nextWidth || this.canvas.height !== nextHeight) {
      this.canvas.width = nextWidth;
      this.canvas.height = nextHeight;
    }

    if (this.rive && typeof this.rive.resizeDrawingSurfaceToCanvas === 'function') {
      this.rive.resizeDrawingSurfaceToCanvas();
    }
  }
}
