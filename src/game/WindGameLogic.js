const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export class WindGameLogic {
  constructor() {
    this.reset();
  }

  reset() {
    // Receipt "pressure" game state.
    this.pressure = 0; // 0..1
    this.blowTime = 0; // seconds in current attempt
    this.attemptGap = 0; // seconds since we last detected blowing

    this.maxBlowTime = 4.0;
    this.blowThreshold = 0.08;

    // Tuned so strong blowing pops quickly; weaker blowing won't make it under 4s.
    this.pumpRate = 0.55; // pressure units per second at wind=1
    this.pumpGamma = 1.35; // reward stronger blowing
    this.deflateRate = 0.65; // pressure units per second when not blowing

    this.state = 'ready'; // ready | burst | fail
    this.stateTimer = 0;

    this.burstCount = 0;
    this.lastBurstTime = null;
    this.bestBurstTime = null;
    this.burstSeed = 1;

    this.message = 'Дуй у мікрофон: надуй чек і лусни його за 4 секунди.';
    this.messageTimer = 0;
  }

  update(wind, dt) {
    this.messageTimer = Math.max(0, this.messageTimer - dt);
    const blowing = wind > this.blowThreshold;

    // Resolve animations / cooldowns.
    if (this.state === 'burst' || this.state === 'fail') {
      this.stateTimer += dt;
      this.pressure = Math.max(0, this.pressure - dt * 0.95);

      if (this.stateTimer >= 1.35) {
        this.state = 'ready';
        this.stateTimer = 0;
        this.pressure = 0;
        this.blowTime = 0;
        this.attemptGap = 0;
      }
      return;
    }

    // Attempt tracking: allow very short dips so input doesn't feel "fragile".
    if (blowing) {
      this.attemptGap = 0;
      this.blowTime += dt;
    } else {
      this.attemptGap += dt;
      // If the player stopped, pressure leaks fast.
      this.pressure = Math.max(0, this.pressure - dt * this.deflateRate);
      if (this.attemptGap >= 0.35 || this.pressure < 0.06) {
        this.blowTime = 0;
      }
    }

    // Pump pressure only while blowing.
    if (blowing) {
      const normalized = clamp((wind - 0.05) / 0.95, 0, 1);
      const pump = Math.pow(normalized, this.pumpGamma) * this.pumpRate;
      this.pressure = clamp(this.pressure + pump * dt, 0, 1.2);
    }

    // Win condition.
    if (this.pressure >= 1) {
      this.state = 'burst';
      this.stateTimer = 0;
      this.burstCount += 1;
      this.lastBurstTime = this.blowTime;
      this.bestBurstTime = this.bestBurstTime === null ? this.lastBurstTime : Math.min(this.bestBurstTime, this.lastBurstTime);
      this.burstSeed = (Math.random() * 1e9) | 0;

      this.message = `Луснув за ${this.lastBurstTime.toFixed(2)}s.`;
      this.messageTimer = 1.2;
      return;
    }

    // Fail condition.
    if (this.blowTime >= this.maxBlowTime && this.pressure < 1) {
      this.state = 'fail';
      this.stateTimer = 0;
      this.message = 'Не встиг. Дуй сильнiше, щоб луснув до 4 секунд.';
      this.messageTimer = 1.2;
      return;
    }

    // Ongoing status message.
    if (blowing) {
      const left = Math.max(0, this.maxBlowTime - this.blowTime);
      this.message = `Тримай тиск... ${left.toFixed(1)}s`;
      this.messageTimer = 0.2;
    } else if (this.pressure > 0.06) {
      this.message = 'Не зупиняйся, інакше чек здується.';
      this.messageTimer = 0.2;
    } else {
      this.message = 'Дуй у мікрофон: надуй чек і лусни його за 4 секунди.';
      this.messageTimer = 0.2;
    }
  }

  getUiState(wind) {
    const timeLeft = Math.max(0, this.maxBlowTime - this.blowTime);
    return {
      wind,
      pressure: clamp(this.pressure, 0, 1),
      blowTime: this.blowTime,
      timeLeft,
      maxBlowTime: this.maxBlowTime,
      state: this.state,
      stateTimer: this.stateTimer,
      burstCount: this.burstCount,
      lastBurstTime: this.lastBurstTime,
      bestBurstTime: this.bestBurstTime,
      burstSeed: this.burstSeed,
      message: this.messageTimer > 0 ? this.message : '',
    };
  }
}
