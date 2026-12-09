class SoundFxEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private activeBuildupStop: (() => void) | null = null;
  private activeBuildupMasterGain: GainNode | null = null;

  private getContext(allowWhenMuted = false): AudioContext | null {
    if (typeof window === 'undefined' || (!allowWhenMuted && this.muted)) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.activeBuildupMasterGain && this.ctx) {
      try {
        this.activeBuildupMasterGain.gain.setTargetAtTime(
          muted ? 0 : 0.85,
          this.ctx.currentTime,
          0.01
        );
      } catch {
        // ignore audio context teardown errors
      }
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    this.getContext();
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    delaySec = 0
  ): void {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  /**
   * Plays a 3-second suspenseful snare drumroll + ascending score-tally riser
   * while team score bars animate upward, returning an idempotent stop handle.
   */
  startTeamScoreBuildup(durationMs = 3000): () => void {
    if (this.activeBuildupStop) {
      this.activeBuildupStop();
    }

    const ctx = this.getContext(false);
    if (!ctx || durationMs <= 0) {
      return () => {};
    }

    const totalSec = Math.max(0.4, durationMs / 1000);
    const startTime = ctx.currentTime + 0.01;
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(this.muted ? 0 : 0.85, startTime);
    masterGain.connect(ctx.destination);
    this.activeBuildupMasterGain = masterGain;

    // Synthesize a short white-noise buffer for crisp snare drumroll pulses
    const sampleRate = ctx.sampleRate || 44100;
    const noiseLen = Math.max(1, Math.floor(sampleRate * 0.075));
    const noiseBuffer = ctx.createBuffer(1, noiseLen, sampleRate);
    const channelData = noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) {
      channelData[i] = (Math.random() * 2 - 1) * Math.exp((-i / noiseLen) * 3.5);
    }

    const scheduledNodes: Array<OscillatorNode | AudioBufferSourceNode> = [];

    // Continuous subtle pitch riser underneath the drumroll
    const riserOsc = ctx.createOscillator();
    const riserGain = ctx.createGain();
    riserOsc.type = 'triangle';
    riserOsc.frequency.setValueAtTime(196, startTime);
    riserOsc.frequency.exponentialRampToValueAtTime(523.25, startTime + totalSec);
    riserGain.gain.setValueAtTime(0.0001, startTime);
    riserGain.gain.exponentialRampToValueAtTime(0.045, startTime + totalSec * 0.85);
    riserGain.gain.exponentialRampToValueAtTime(0.0001, startTime + totalSec);
    riserOsc.connect(riserGain);
    riserGain.connect(masterGain);
    riserOsc.start(startTime);
    riserOsc.stop(startTime + totalSec + 0.03);
    scheduledNodes.push(riserOsc);

    // Accelerating snare drumroll hits + rising score-tally ticks
    let offset = 0;
    let stepIndex = 0;
    while (offset < totalSec - 0.04) {
      const progress = Math.min(1, offset / totalSec);
      const t = startTime + offset;

      // Snare noise pulse
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1100 + progress * 900, t);
      filter.Q.setValueAtTime(1.1, t);

      const hitGain = ctx.createGain();
      const snareAmp = 0.025 + progress * 0.055;
      hitGain.gain.setValueAtTime(snareAmp, t);
      hitGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);

      noiseSrc.connect(filter);
      filter.connect(hitGain);
      hitGain.connect(masterGain);
      noiseSrc.start(t);
      noiseSrc.stop(t + 0.075);
      scheduledNodes.push(noiseSrc);

      // Every 2nd hit gets a bright ascending score-counter tick
      if (stepIndex % 2 === 0) {
        const tickOsc = ctx.createOscillator();
        const tickGain = ctx.createGain();
        tickOsc.type = 'sine';
        const tickFreq = 360 + progress * 540;
        tickOsc.frequency.setValueAtTime(tickFreq, t);
        tickGain.gain.setValueAtTime(0.0001, t);
        tickGain.gain.exponentialRampToValueAtTime(0.03 + progress * 0.035, t + 0.008);
        tickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
        tickOsc.connect(tickGain);
        tickGain.connect(masterGain);
        tickOsc.start(t);
        tickOsc.stop(t + 0.065);
        scheduledNodes.push(tickOsc);
      }

      // Accelerate interval from ~110ms down to ~48ms near the end
      const intervalSec = 0.11 - progress * 0.062;
      offset += intervalSec;
      stepIndex += 1;
    }

    let cleanedUp = false;
    const stop = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      window.clearTimeout(cleanupTimer);
      if (this.activeBuildupStop === stop) {
        this.activeBuildupStop = null;
      }
      if (this.activeBuildupMasterGain === masterGain) {
        this.activeBuildupMasterGain = null;
      }
      try {
        masterGain.gain.cancelScheduledValues(ctx.currentTime);
        masterGain.gain.setValueAtTime(0, ctx.currentTime);
      } catch {
        // ignore
      }
      for (const node of scheduledNodes) {
        try {
          node.stop();
        } catch {
          // already stopped
        }
        try {
          node.disconnect();
        } catch {
          // ignore
        }
      }
      try {
        masterGain.disconnect();
      } catch {
        // ignore
      }
    };

    const cleanupTimer = window.setTimeout(stop, Math.round(durationMs + 250));
    this.activeBuildupStop = stop;
    return stop;
  }

  /**
   * Plays countdown tick.
   * For <= 10 seconds (urgent), plays a snappy double "Beep Beep" effect.
   */
  playCountdownTick(remainingSec: number): void {
    if (remainingSec <= 0) return;
    if (remainingSec <= 10) {
      // Exciting "Beep Beep" double pulse as time runs low (10s -> 1s)
      const pitchBoost = (11 - remainingSec) * 28;
      this.playTone(880 + pitchBoost, 0.085, 'square', 0.08, 0);
      this.playTone(1140 + pitchBoost, 0.095, 'square', 0.09, 0.11);
    } else {
      // Subtle studio clock tick above 10s
      this.playTone(540, 0.055, 'triangle', 0.05, 0);
    }
  }

  playTimeUp(): void {
    this.playTone(392, 0.15, 'sawtooth', 0.08, 0);
    this.playTone(293.66, 0.28, 'sawtooth', 0.09, 0.14);
  }

  playAnswerLock(): void {
    this.playTone(660, 0.08, 'sine', 0.1, 0);
    this.playTone(880, 0.11, 'sine', 0.1, 0.07);
  }

  playReveal(isCorrect?: boolean): void {
    if (isCorrect === false) {
      this.playTone(310, 0.14, 'triangle', 0.1, 0);
      this.playTone(240, 0.22, 'triangle', 0.1, 0.12);
      return;
    }
    this.playTone(523.25, 0.11, 'triangle', 0.11, 0);
    this.playTone(659.25, 0.11, 'triangle', 0.11, 0.09);
    this.playTone(783.99, 0.18, 'triangle', 0.12, 0.18);
  }

  playPodiumFanfare(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, idx === notes.length - 1 ? 0.38 : 0.13, 'triangle', 0.11, idx * 0.1);
    });
  }

  playReactionPop(): void {
    this.playTone(720, 0.06, 'sine', 0.06, 0);
    this.playTone(960, 0.075, 'sine', 0.055, 0.045);
  }
}

export const soundFx = new SoundFxEngine();
