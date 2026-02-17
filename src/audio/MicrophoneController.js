const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const EPS = 1e-12;
const MIN_SPECTRAL_TOTAL = 1e-4; // Below this, spectrum is effectively silence and features are unreliable.

function freqToBin(freqHz, sampleRate, fftSize) {
  const nyquist = sampleRate * 0.5;
  const clamped = Math.min(Math.max(freqHz, 0), nyquist);
  return Math.round((clamped / nyquist) * (fftSize / 2));
}

export class MicrophoneController {
  constructor(options = {}) {
    this.sensitivity = options.sensitivity ?? 0.06;
    this.smoothing = options.smoothing ?? 0.15;
    this.noiseFloor = options.noiseFloor ?? 0.008;

    // When true, convert audio into wind only if it looks like blowing (noise-like + hiss).
    this.blowOnly = options.blowOnly ?? true;
    this.blowFilter = options.blowFilter ?? true;
    // Keep LF turbulence for better blow-vs-speech separation (speech tends to be harmonic/peaky).
    this.hpCutoffHz = options.hpCutoffHz ?? 120;
    this.lpCutoffHz = options.lpCutoffHz ?? 9000;

    this.audioContext = null;
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.hpFilter = null;
    this.lpFilter = null;
    this.silenceGain = null; // Keeps the graph "alive" without producing audible output.
    this.timeDomainData = null;
    this.frequencyData = null;
    this._bandBins = null;

    this.rawStrength = 0;
    this.smoothStrength = 0;
    this.demoStrength = 0;

    this.isActive = false;
    this.isMuted = false;
    this.demoMode = false;

    // Blow gate state.
    this.blowConfidence = 0;
    this.blowActive = false;
    this.blowSustain = 0;

    // Calibrated baselines (dynamic floors).
    this.flatnessFloor = 0.35;
    this.zcrFloor = 0.08;
    this.hfRatioFloor = 0;

    this.isCalibrating = false;
    this.calibrationSamples = [];
    this.calibrationFeatureSums = null;
    this.calibrationEndAt = 0;
  }

  supportsMic() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  async start() {
    if (!this.supportsMic()) {
      throw new Error('MIC_UNSUPPORTED');
    }

    if (!this.audioContext) {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextCtor) {
        throw new Error('AUDIO_CONTEXT_UNSUPPORTED');
      }
      this.audioContext = new AudioContextCtor();
    }

    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        // For a blow-meter game we prefer raw signal. Processing like noise suppression
        // may classify blowing as "noise" and attenuate it heavily on some devices.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    });

    this.source = this.audioContext.createMediaStreamSource(this.stream);
    this.analyser = this.audioContext.createAnalyser();

    // Higher fftSize gives better separation, but costs more CPU. 1024 is a good mobile tradeoff.
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.15;

    if (this.blowFilter) {
      this.hpFilter = this.audioContext.createBiquadFilter();
      this.hpFilter.type = 'highpass';
      this.hpFilter.frequency.value = this.hpCutoffHz;
      this.hpFilter.Q.value = 0.707;

      this.lpFilter = this.audioContext.createBiquadFilter();
      this.lpFilter.type = 'lowpass';
      this.lpFilter.frequency.value = this.lpCutoffHz;
      this.lpFilter.Q.value = 0.707;

      this.source.connect(this.hpFilter);
      this.hpFilter.connect(this.lpFilter);
      this.lpFilter.connect(this.analyser);
    } else {
      this.source.connect(this.analyser);
    }

    // Safari/iOS can stop processing nodes not connected to the destination.
    // Route through a zero-gain node to keep analysis running without feedback.
    this.silenceGain = this.audioContext.createGain();
    this.silenceGain.gain.value = 0;
    this.analyser.connect(this.silenceGain);
    this.silenceGain.connect(this.audioContext.destination);

    this.timeDomainData = new Uint8Array(this.analyser.fftSize);
    this.frequencyData = new Uint8Array(this.analyser.frequencyBinCount);
    this._bandBins = this.computeBandBins();

    this.isActive = true;
    this.isMuted = false;
    this.demoMode = false;

    this.blowConfidence = 0;
    this.blowActive = false;
    this.blowSustain = 0;

    this.startCalibration(1500);
    return true;
  }

  setDemoMode(enabled) {
    this.demoMode = enabled;
    if (enabled) {
      this.stopMicrophone();
    }
  }

  setDemoStrength(value) {
    this.demoStrength = clamp(value, 0, 1);
  }

  toggleMute() {
    if (!this.isActive) {
      return false;
    }
    this.isMuted = !this.isMuted;
    return this.isMuted;
  }

  async stop() {
    this.stopMicrophone();

    if (this.audioContext && this.audioContext.state !== 'closed') {
      try {
        await this.audioContext.close();
      } catch (error) {
        console.warn('Unable to close AudioContext cleanly', error);
      }
      this.audioContext = null;
    }
  }

  stopMicrophone() {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }

    if (this.source) {
      try {
        this.source.disconnect();
      } catch (_error) {
        // Safe to ignore disconnect errors when nodes are already released.
      }
      this.source = null;
    }

    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch (_error) {
        // Safe to ignore disconnect errors when nodes are already released.
      }
      this.analyser = null;
    }

    if (this.silenceGain) {
      try {
        this.silenceGain.disconnect();
      } catch (_error) {
        // ignore
      }
      this.silenceGain = null;
    }

    if (this.hpFilter) {
      try {
        this.hpFilter.disconnect();
      } catch (_error) {
        // ignore
      }
      this.hpFilter = null;
    }

    if (this.lpFilter) {
      try {
        this.lpFilter.disconnect();
      } catch (_error) {
        // ignore
      }
      this.lpFilter = null;
    }

    this.timeDomainData = null;
    this.frequencyData = null;
    this._bandBins = null;

    this.blowConfidence = 0;
    this.blowActive = false;
    this.blowSustain = 0;

    this.isActive = false;
    this.isMuted = false;
  }

  startCalibration(durationMs = 1500) {
    if (!this.isActive || !this.analyser) {
      return false;
    }

    this.isCalibrating = true;
    this.calibrationSamples = [];
    this.calibrationFeatureSums = { flatness: 0, zcr: 0, hfRatio: 0, peakiness: 0, count: 0 };
    this.calibrationEndAt = performance.now() + durationMs;
    return true;
  }

  update(dt = 1 / 60) {
    if (this.demoMode) {
      this.rawStrength = this.demoStrength;
      this.smoothStrength = this.smoothStrength * 0.85 + this.rawStrength * 0.15;
      return this.smoothStrength;
    }

    if (!this.isActive || !this.analyser || !this.timeDomainData || this.isMuted) {
      this.rawStrength = 0;
      this.smoothStrength *= 0.9;
      if (this.smoothStrength < 0.0001) {
        this.smoothStrength = 0;
      }
      return this.smoothStrength;
    }

    this.analyser.getByteTimeDomainData(this.timeDomainData);
    if (this.frequencyData) {
      this.analyser.getByteFrequencyData(this.frequencyData);
    }

    const rms = this.computeRms(this.timeDomainData);
    const ampStrength = clamp((rms - this.noiseFloor) / this.sensitivity, 0, 1);

    const zcr = this.computeZeroCrossingRate(this.timeDomainData);
    const spectral = this.frequencyData && this._bandBins ? this.computeSpectralFeatures(this.frequencyData, this._bandBins) : null;

    if (this.isCalibrating) {
      // Only learn floors from relatively quiet frames. If the player starts blowing immediately,
      // we skip those frames so we don't teach the noise floor to be huge (which kills input).
      const quietFrame = ampStrength < 0.18 && rms < 0.02;
      if (quietFrame) {
        this.calibrationSamples.push(rms);

        // Avoid learning nonsense baselines from near-silence (flatness/hfRatio become meaningless).
        if (spectral && this.calibrationFeatureSums && spectral.total > MIN_SPECTRAL_TOTAL && rms > 0.004) {
          this.calibrationFeatureSums.flatness += spectral.flatness;
          this.calibrationFeatureSums.zcr += zcr;
          this.calibrationFeatureSums.hfRatio += spectral.hfRatio;
          this.calibrationFeatureSums.peakiness += spectral.peakiness;
          this.calibrationFeatureSums.count += 1;
        }
      }

      if (performance.now() >= this.calibrationEndAt) {
        this.finishCalibration();
      }
    }

    let strength = ampStrength;

    if (this.blowOnly && spectral) {
      const confidence = this.computeBlowConfidence(ampStrength, zcr, spectral);

      // Sustain gate to reject short impulses.
      const wantsSustain = confidence > 0.34 && ampStrength > 0.045;
      this.blowSustain += wantsSustain ? dt : -dt * 3.0;
      this.blowSustain = clamp(this.blowSustain, 0, 0.55);
      const sustainOk = this.blowSustain > 0.07;

      // Hysteresis so random noisy sounds don't latch.
      if (!this.blowActive) {
        if (sustainOk && confidence > 0.48) {
          this.blowActive = true;
        }
      } else {
        if (confidence < 0.18 || ampStrength < 0.03) {
          this.blowActive = false;
        }
      }

      strength = this.blowActive ? ampStrength : 0;
    }

    this.rawStrength = strength;
    this.smoothStrength = this.smoothStrength * (1 - this.smoothing) + strength * this.smoothing;
    return this.smoothStrength;
  }

  computeRms(bytes) {
    let sumSquares = 0;
    for (let i = 0; i < bytes.length; i += 1) {
      const centered = (bytes[i] - 128) / 128;
      sumSquares += centered * centered;
    }
    return Math.sqrt(sumSquares / bytes.length);
  }

  computeZeroCrossingRate(bytes) {
    let crossings = 0;
    let prev = (bytes[0] - 128) / 128;
    for (let i = 1; i < bytes.length; i += 1) {
      const v = (bytes[i] - 128) / 128;
      if ((v >= 0 && prev < 0) || (v < 0 && prev >= 0)) {
        crossings += 1;
      }
      prev = v;
    }
    return crossings / (bytes.length - 1);
  }

  computeBandBins() {
    const sampleRate = this.audioContext?.sampleRate ?? 48000;
    const fftSize = this.analyser?.fftSize ?? 1024;

    // Bands chosen empirically to prefer turbulence-like noise (blowing) over speech.
    const lowStart = freqToBin(70, sampleRate, fftSize);
    const lowEnd = freqToBin(380, sampleRate, fftSize);
    const midEnd = freqToBin(2000, sampleRate, fftSize);
    const hiMidEnd = freqToBin(4000, sampleRate, fftSize);
    const highEnd = freqToBin(8000, sampleRate, fftSize);

    const flatStart = freqToBin(260, sampleRate, fftSize);
    const flatEnd = Math.max(flatStart + 8, highEnd);

    return {
      lowStart,
      lowEnd: Math.max(lowStart, lowEnd),
      midEnd: Math.max(lowEnd + 1, midEnd),
      hiMidEnd: Math.max(midEnd + 1, hiMidEnd),
      highEnd: Math.max(hiMidEnd + 1, highEnd),
      flatStart,
      flatEnd,
    };
  }

  computeSpectralFeatures(freqBytes, bins) {
    const { lowStart, lowEnd, midEnd, hiMidEnd, highEnd, flatStart, flatEnd } = bins;
    const end = Math.min(highEnd, freqBytes.length - 1);
    const binHz = (this.audioContext?.sampleRate ?? 48000) / (this.analyser?.fftSize ?? 1024);

    let low = 0;
    let mid = 0;
    let highLo = 0;
    let highHi = 0;

    let sum = 0;
    let sumLog = 0;
    let count = 0;
    let maxP = 0;
    let centroidSum = 0;
    let centroidDen = 0;

    for (let i = lowStart; i <= end; i += 1) {
      const mag = freqBytes[i] / 255;
      const p = mag * mag;

      if (i <= lowEnd) {
        low += p;
      } else if (i <= midEnd) {
        mid += p;
      } else if (i <= hiMidEnd) {
        highLo += p;
      } else {
        highHi += p;
      }

      if (i >= flatStart && i <= flatEnd) {
        sum += p;
        sumLog += Math.log(p + EPS);
        count += 1;
        if (p > maxP) {
          maxP = p;
        }
        centroidSum += i * binHz * p;
        centroidDen += p;
      }
    }

    const high = highLo + highHi;
    const total = low + mid + high;
    if (total < MIN_SPECTRAL_TOTAL || count === 0) {
      return {
        flatness: 0,
        peakiness: 0,
        hfRatio: 0,
        hissSkew: 0,
        centroidHz: 0,
        low,
        mid,
        high,
        total,
        lowShare: 0,
        midShare: 0,
        highShare: 0,
      };
    }

    const mean = sum / count;
    const flatness = Math.exp(sumLog / count) / (mean + EPS);
    const peakiness = maxP / (mean + EPS);
    const denom = low + mid;
    const hfRatio = denom > 1e-6 ? high / denom : 0;
    const invTotal = 1 / (total + EPS);
    const hissSkew = highLo > 1e-9 ? highHi / (highLo + EPS) : 0;
    const centroidHz = centroidDen > 1e-9 ? centroidSum / (centroidDen + EPS) : 0;

    return {
      flatness,
      peakiness,
      hfRatio,
      hissSkew,
      centroidHz,
      low,
      mid,
      high,
      total,
      lowShare: low * invTotal,
      midShare: mid * invTotal,
      highShare: high * invTotal,
    };
  }

  computeBlowConfidence(ampStrength, zcr, spectral) {
    // If we don't have enough spectral energy, treat as non-blowing.
    if (spectral.total < MIN_SPECTRAL_TOTAL || ampStrength < 0.012) {
      this.blowConfidence *= 0.85;
      return this.blowConfidence;
    }

    // Dynamic floors from calibration, with low minimums (devices differ a lot).
    // Keep thresholds bounded so calibration can't make blowing impossible.
    const flatThresh = clamp(this.flatnessFloor + 0.06, 0.32, 0.6);
    const zcrThresh = clamp(this.zcrFloor + 0.02, 0.07, 0.22);
    const hfMin = clamp(this.hfRatioFloor + 0.05, 0.12, 0.45);
    const hfMax = 6.0; // Wide enough to accept real mics, still penalize extreme hiss via other features.

    const flatScore = clamp((spectral.flatness - flatThresh) / 0.38, 0, 1);
    const zcrScore = clamp((zcr - zcrThresh) / 0.34, 0, 1);
    const hfUp = clamp((spectral.hfRatio - hfMin) / 0.9, 0, 1);
    const hfDown = clamp((hfMax - spectral.hfRatio) / 3.5, 0, 1);
    const hfScore = hfUp * hfDown;

    // Penalize harmonic/peaky content (speech/music usually have stronger peaks than turbulence noise).
    const peakPenalty = clamp((spectral.peakiness - 9.5) / 10.0, 0, 1);

    // Penalize sibilant-like spectra (too much 4-8k vs 2-4k).
    const hissPenalty = clamp((spectral.hissSkew - 2.6) / 2.0, 0, 1);

    // Prefer "windy" centroid: too low => voiced vowels; too high => pure hiss.
    const centroid = spectral.centroidHz || 0;
    const centroidLow = clamp((centroid - 900) / 900, 0, 1);
    const centroidHigh = clamp((5500 - centroid) / 2000, 0, 1);
    const centroidScore = centroidLow * centroidHigh;

    // Require low+mid+high presence (wind into mic tends to excite both LF turbulence and HF noise).
    const lowShareScore = clamp((spectral.lowShare - 0.03) / 0.12, 0, 1);
    const midShareScore = clamp((spectral.midShare - 0.08) / 0.18, 0, 1);
    const highShareScore = clamp((spectral.highShare - 0.18) / 0.25, 0, 1);
    const shareScore = lowShareScore * midShareScore * highShareScore;

    // Core requirement: noise-like spectrum AND HF energy in a plausible range.
    // Other terms should bias, not outright kill, so blowing still triggers on different mics.
    let confidence = Math.min(flatScore, hfScore);
    confidence *= 0.7 + 0.3 * zcrScore;
    confidence *= 0.85 + 0.15 * shareScore;
    confidence *= 0.7 + 0.3 * centroidScore;
    confidence *= 1 - peakPenalty * 0.55;
    confidence *= 1 - hissPenalty * 0.25;

    // Volume gating (still needs some above-floor energy).
    confidence *= clamp((ampStrength - 0.02) / 0.25, 0, 1);

    this.blowConfidence = this.blowConfidence * 0.82 + confidence * 0.18;
    return this.blowConfidence;
  }

  finishCalibration() {
    if (this.calibrationSamples.length > 0) {
      const total = this.calibrationSamples.reduce((sum, sample) => sum + sample, 0);
      const avg = total / this.calibrationSamples.length;

      // Keep this capped low so calibration can't brick the input.
      // Blow-only gating is responsible for rejecting non-blow sounds.
      // Keep capped fairly low: we want blowing to register even on aggressive mobile DSP.
      this.noiseFloor = clamp(avg * 1.15 + 0.0015, 0.002, 0.018);
    }

    if (this.calibrationFeatureSums && this.calibrationFeatureSums.count > 8) {
      const c = this.calibrationFeatureSums.count;
      const newFlat = clamp(this.calibrationFeatureSums.flatness / c, 0.05, 0.65);
      const newZcr = clamp(this.calibrationFeatureSums.zcr / c, 0.01, 0.35);
      const newHf = clamp(this.calibrationFeatureSums.hfRatio / c, 0, 2.5);

      // Damp updates so a single calibration can't make thresholds extreme.
      this.flatnessFloor = this.flatnessFloor * 0.7 + newFlat * 0.3;
      this.zcrFloor = this.zcrFloor * 0.7 + newZcr * 0.3;
      this.hfRatioFloor = this.hfRatioFloor * 0.7 + newHf * 0.3;
    }

    this.isCalibrating = false;
    this.calibrationSamples = [];
    this.calibrationFeatureSums = null;

    // Reset gate after calibration so we don't get stuck in a weird state.
    // It should reacquire within a few frames if the user is still blowing.
    this.blowConfidence = 0;
    this.blowActive = false;
    this.blowSustain = 0;
  }

  getWindStrength() {
    return this.smoothStrength;
  }
}
