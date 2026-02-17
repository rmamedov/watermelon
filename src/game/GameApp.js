import { MicrophoneController } from '../audio/MicrophoneController.js';
import { CharacterRenderer } from './CharacterRenderer.js';
import { ParticleSystem } from './ParticleSystem.js';
import { WindGameLogic } from './WindGameLogic.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export class GameApp {
  constructor(rootElement) {
    this.root = rootElement;

    this.mic = new MicrophoneController({
      // Max sensitivity (lower value => stronger response). Blow-only gate should reject most non-blowing sounds.
      sensitivity: 0.03,
      smoothing: 0.15,
      noiseFloor: 0.008,
    });
    this.logic = new WindGameLogic();
    this.particles = new ParticleSystem(220);
    this.renderer = new CharacterRenderer();

    this.wind = 0;
    this.time = 0;
    this.lastFrameTime = 0;
    this.running = false;

    this.demoMode = false;

    this.viewportWidth = window.innerWidth;
    this.viewportHeight = window.innerHeight;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    this.renderLayout();
    this.bindEvents();
    this.resizeCanvas();
    this.updateMicState('вимкнено');
  }

  renderLayout() {
    this.root.innerHTML = `
      <section id="startScreen" class="screen start-screen">
        <div class="start-card frame">
          <div class="sigil-row" aria-hidden="true">
            <div class="sigil-circle"></div>
            <div class="sigil-sword"></div>
            <div class="sigil-circle"></div>
          </div>
          <h1 class="title">Breath <span>Wind Hero</span></h1>
          <p class="description">Дуй у мікрофон: надуй чек і лусни його до 4 секунд.</p>
          <button id="startBtn" class="primary-btn" type="button">Почати</button>
          <div class="mic-indicator">
            <span>Мікрофон:</span>
            <span id="startMicPill" class="mic-pill"><span id="startMicText">вимкнено</span></span>
          </div>
          <p id="startNotice" class="notice"></p>
        </div>
      </section>

      <section id="gameScreen" class="screen game-screen hidden">
        <canvas id="gameCanvas" aria-label="Wind game canvas"></canvas>

        <div class="hud">
          <div class="hud-panel top-panel">
            <div class="metric-row">
              <div class="metric">Вітер <strong id="windValue">0%</strong></div>
              <div class="metric">Тиск <strong id="pressureValue">0%</strong></div>
              <div class="metric">Час <strong id="timeValue">0.0s</strong></div>
              <div class="metric">Луснуло <strong id="burstValue">0</strong></div>
            </div>

            <div class="wind-meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
              <div id="pressureFill" class="wind-fill"></div>
            </div>

            <p id="goalText" class="goal-text">Ціль: дмухни так, щоб чек луснув до 4 секунд</p>
          </div>

          <div class="hud-panel bottom-panel">
            <div class="button-row">
              <button id="calibrateBtn" class="secondary-btn" type="button">Калібрування</button>
              <button id="muteBtn" class="secondary-btn" type="button">Mute mic</button>
              <button id="stopBtn" class="ghost-btn" type="button">Stop mic</button>
            </div>

            <div id="demoPanel" class="demo-panel hidden">
              <span>Demo wind</span>
              <input id="demoSlider" type="range" min="0" max="100" value="0" step="1" />
              <span id="demoValue">0%</span>
              <button id="retryMicBtn" class="secondary-btn retry-btn" type="button">Спробувати mic знову</button>
            </div>

            <p id="gameMessage" class="game-message"></p>
          </div>
        </div>
      </section>
    `;

    this.startScreen = this.root.querySelector('#startScreen');
    this.gameScreen = this.root.querySelector('#gameScreen');

    this.startBtn = this.root.querySelector('#startBtn');
    this.startMicPill = this.root.querySelector('#startMicPill');
    this.startMicText = this.root.querySelector('#startMicText');
    this.startNotice = this.root.querySelector('#startNotice');

    this.canvas = this.root.querySelector('#gameCanvas');
    this.ctx = this.canvas.getContext('2d');

    this.windValue = this.root.querySelector('#windValue');
    this.pressureValue = this.root.querySelector('#pressureValue');
    this.timeValue = this.root.querySelector('#timeValue');
    this.burstValue = this.root.querySelector('#burstValue');
    this.pressureFill = this.root.querySelector('#pressureFill');
    this.goalText = this.root.querySelector('#goalText');

    this.calibrateBtn = this.root.querySelector('#calibrateBtn');
    this.muteBtn = this.root.querySelector('#muteBtn');
    this.stopBtn = this.root.querySelector('#stopBtn');

    this.demoPanel = this.root.querySelector('#demoPanel');
    this.demoSlider = this.root.querySelector('#demoSlider');
    this.demoValue = this.root.querySelector('#demoValue');
    this.retryMicBtn = this.root.querySelector('#retryMicBtn');

    this.gameMessage = this.root.querySelector('#gameMessage');

    this.messageLockUntil = 0;
  }

  bindEvents() {
    this.startBtn.addEventListener('click', () => {
      this.handleStart().catch((error) => {
        console.error('Start flow failed', error);
      });
    });

    this.calibrateBtn.addEventListener('click', () => {
      if (this.demoMode) {
        this.setGameMessage('У demo-режимі калібрування не потрібне.');
        return;
      }

      const started = this.mic.startCalibration(1300);
      if (started) {
        this.setGameMessage('Калібрую шум. На 1-2 секунди побудь у тиші.');
      }
    });

    this.muteBtn.addEventListener('click', () => {
      if (this.demoMode) {
        this.setGameMessage('Мікрофон неактивний: зараз demo-режим.');
        return;
      }

      const isMuted = this.mic.toggleMute();
      if (isMuted) {
        this.muteBtn.textContent = 'Unmute mic';
        this.updateMicState('mute');
        this.setGameMessage('Мікрофон заглушено.');
      } else {
        this.muteBtn.textContent = 'Mute mic';
        this.updateMicState('увімкнено');
        this.setGameMessage('Мікрофон знову активний.');
      }
    });

    this.stopBtn.addEventListener('click', () => {
      this.switchToDemoMode('Мікрофон зупинено. Продовжуй через повзунок Demo wind.');
    });

    this.demoSlider.addEventListener('input', () => {
      const value = clamp(this.demoSlider.valueAsNumber / 100, 0, 1);
      this.mic.setDemoStrength(value);
      this.demoValue.textContent = `${Math.round(value * 100)}%`;
    });

    this.retryMicBtn.addEventListener('click', () => {
      this.tryEnableMicrophoneAgain().catch((error) => {
        console.error('Retry mic flow failed', error);
      });
    });

    window.addEventListener('resize', () => this.resizeCanvas(), { passive: true });

    window.addEventListener(
      'orientationchange',
      () => {
        setTimeout(() => this.resizeCanvas(), 160);
      },
      { passive: true },
    );

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.lastFrameTime = 0;
      }
    });
  }

  async handleStart() {
    this.startBtn.disabled = true;
    this.setStartNotice('Запитую доступ до мікрофона...');

    try {
      await this.mic.start();
      this.demoMode = false;
      this.demoPanel.classList.add('hidden');

      this.calibrateBtn.disabled = false;
      this.muteBtn.disabled = false;
      this.stopBtn.disabled = false;
      this.muteBtn.textContent = 'Mute mic';

      this.updateMicState('увімкнено');
      this.setStartNotice('Мікрофон активний. Дуй у телефон.');
      this.setGameMessage('Дуй так, щоб надути чек і луснути його до 4 секунд.');
    } catch (error) {
      const isDenied = error && (error.name === 'NotAllowedError' || error.message === 'MIC_UNSUPPORTED');
      if (isDenied) {
        this.switchToDemoMode('Немає доступу до мікрофона. Увімкнено demo-режим.');
      } else {
        this.switchToDemoMode('Помилка аудіо. Увімкнено demo-режим.');
      }
    } finally {
      this.startBtn.disabled = false;
    }

    this.startScreen.classList.add('hidden');
    this.gameScreen.classList.remove('hidden');

    this.logic.reset();
    this.wind = 0;
    this.time = 0;

    if (!this.running) {
      this.running = true;
      requestAnimationFrame((ts) => this.tick(ts));
    }
  }

  switchToDemoMode(message) {
    this.demoMode = true;
    this.mic.setDemoMode(true);

    const initial = clamp(this.demoSlider.valueAsNumber / 100, 0, 1);
    this.mic.setDemoStrength(initial);

    this.demoPanel.classList.remove('hidden');
    this.calibrateBtn.disabled = true;
    this.muteBtn.disabled = true;
    this.stopBtn.disabled = true;

    this.updateMicState('демо');
    this.setStartNotice(message);
    this.setGameMessage(`${message} Рухай повзунок Demo wind.`);
  }

  async tryEnableMicrophoneAgain() {
    this.setGameMessage('Повторно запитую доступ до мікрофона...');
    try {
      await this.mic.start();
      this.demoMode = false;
      this.demoPanel.classList.add('hidden');

      this.calibrateBtn.disabled = false;
      this.muteBtn.disabled = false;
      this.stopBtn.disabled = false;
      this.muteBtn.textContent = 'Mute mic';

      this.updateMicState('увімкнено');
      this.setStartNotice('Мікрофон активний.');
      this.setGameMessage('Мікрофон активний. Дуй у телефон.');
    } catch (_error) {
      this.switchToDemoMode('Доступ до мікрофона знову не надано.');
    }
  }

  setStartNotice(text) {
    this.startNotice.textContent = text;
  }

  setGameMessage(text) {
    this.gameMessage.textContent = text;
    this.messageLockUntil = performance.now() + 1400;
  }

  updateMicState(text) {
    this.startMicText.textContent = text;
    const micOn = text === 'увімкнено' || text === 'демо';
    this.startMicPill.classList.toggle('on', micOn);
  }

  resizeCanvas() {
    this.viewportWidth = window.innerWidth;
    this.viewportHeight = window.innerHeight;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    this.canvas.width = Math.round(this.viewportWidth * this.dpr);
    this.canvas.height = Math.round(this.viewportHeight * this.dpr);
    this.canvas.style.width = `${this.viewportWidth}px`;
    this.canvas.style.height = `${this.viewportHeight}px`;

    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  tick(timestamp) {
    if (!this.running) {
      return;
    }

    if (!this.lastFrameTime) {
      this.lastFrameTime = timestamp;
    }

    const dt = Math.min((timestamp - this.lastFrameTime) / 1000, 0.05);
    this.lastFrameTime = timestamp;
    this.time += dt;

    this.wind = this.mic.update(dt);
    this.logic.update(this.wind, dt);
    this.particles.update(this.wind, dt, this.viewportWidth, this.viewportHeight);

    this.renderFrame();
    this.syncHud();

    requestAnimationFrame((ts) => this.tick(ts));
  }

  renderFrame() {
    this.ctx.clearRect(0, 0, this.viewportWidth, this.viewportHeight);
    const state = this.logic.getUiState(this.wind);
    this.renderer.drawScene(this.ctx, this.viewportWidth, this.viewportHeight, this.wind, this.time, state);
    this.particles.draw(this.ctx);
  }

  syncHud() {
    const state = this.logic.getUiState(this.wind);
    const windPercent = Math.round(this.wind * 100);
    const pressurePercent = Math.round(state.pressure * 100);

    this.windValue.textContent = `${windPercent}%`;
    this.pressureValue.textContent = `${pressurePercent}%`;
    this.timeValue.textContent = `${Math.max(0, state.timeLeft).toFixed(1)}s`;
    this.burstValue.textContent = `${state.burstCount}`;

    this.pressureFill.style.width = `${pressurePercent}%`;
    this.pressureFill.parentElement?.setAttribute('aria-valuenow', `${pressurePercent}`);

    const best =
      state.bestBurstTime === null ? '-' : `${state.bestBurstTime.toFixed(2)}s`;
    this.goalText.textContent = `Ціль: лусни чек до ${state.maxBlowTime.toFixed(0)}s | best ${best}`;

    if (state.message) {
      const now = performance.now();
      const force = state.state === 'burst' || state.state === 'fail';
      if (force || now >= this.messageLockUntil) {
        this.gameMessage.textContent = state.message;
      }
    }
  }
}
