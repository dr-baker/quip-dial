import type { MusicLevel } from "../../shared/schemas.js";
import {
  buildTurnaroundCadence,
  generateDynamicPiece,
  type EnergyTier,
  type GeneratedBar,
  type GeneratedPiece,
  type LeadInstrument,
  type MusicMood
} from "./music-generator.js";

export type { EnergyTier, MusicLevel };
export type MusicTrack = "none" | MusicMood;
export type MusicTransitionMode = "layer" | "quantized" | "masked";

export interface MusicCueRequest {
  track: MusicTrack;
  energy: EnergyTier;
  urgent?: boolean;
  transition?: MusicTransitionMode;
  maskStinger?: "none" | "swoosh" | "brass";
}

interface StemBuses {
  drums: GainNode;
  bass: GainNode;
  chords: GainNode;
  lead: GainNode;
  brass: GainNode;
}

interface PendingSwitch {
  piece: GeneratedPiece;
  energy: EnergyTier;
  urgent: boolean;
  quantize: "beat" | "bar";
  useTurnaround: boolean;
  pickupScheduled: boolean;
}

const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;

const STYLE_LABELS: Record<GeneratedPiece["style"], string> = {
  lounge_funk: "Lounge Funk",
  bossa_cafe: "Bossa Cafe",
  quiz_clav: "Quiz Clavinet",
  spy_jazz: "Spy Jazz",
  disco_pop: "Disco Pop",
  brass_show: "Brass Show"
};

const STEM_TARGETS: Record<
  EnergyTier,
  { drums: number; bass: number; chords: number; lead: number; brass: number }
> = {
  calm: { drums: 0.58, bass: 0.8, chords: 0.95, lead: 0.48, brass: 0.0 },
  cooldown: { drums: 0.42, bass: 0.72, chords: 0.94, lead: 0.36, brass: 0.0 },
  lively: { drums: 0.92, bass: 0.96, chords: 0.95, lead: 0.92, brass: 0.22 },
  tense: { drums: 1.0, bass: 1.0, chords: 0.88, lead: 0.54, brass: 0.58 },
  climax: { drums: 1.0, bass: 1.0, chords: 1.0, lead: 0.95, brass: 0.92 }
};

function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function rampParam(param: AudioParam, now: number, target: number, durSec: number): void {
  const maybeHold = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (typeof maybeHold.cancelAndHoldAtTime === "function") {
    maybeHold.cancelAndHoldAtTime(now);
  } else {
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
  }
  param.linearRampToValueAtTime(target, now + Math.max(0.012, durSec));
}

function createStudioImpulse(ctx: AudioContext, durationSec = 0.48): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * durationSec);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      const decay = (1 - i / length) ** 2.6;
      data[i] = (Math.random() * 2 - 1) * decay * 0.42;
    }
  }
  return impulse;
}

export class PartySoundEngine {
  private ctx: AudioContext | null = null;
  private musicMasterGain: GainNode | null = null;
  private phraseGateGain: GainNode | null = null;
  private tailSendGain: GainNode | null = null;
  private stems: StemBuses | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Single authoritative transport state
  private currentPiece: GeneratedPiece | null = null;
  private pendingSwitch: PendingSwitch | null = null;
  private activeTrack: MusicTrack = "none";
  private activeEnergy: EnergyTier = "calm";
  private isUrgent = false;
  private liveBpm = 108;
  private nextStepTime = 0;
  private stepIndex = 0;
  private barIndex = 0;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;

  private sfxEnabled = true;
  private musicLevel: MusicLevel = "on";
  private voiceEnabled = false;
  private duckCount = 0;
  private holdDuckActive = false;
  private holdDuckTimer: ReturnType<typeof setTimeout> | null = null;
  private activeDrumrollCancel: (() => void) | null = null;
  private suppressReactionsUntil = 0;
  private lastReactionAudioAt = 0;
  private isSpeaking = false;
  private activeSpeechRelease: (() => void) | null = null;
  private unlocked = false;
  private onUnlockListeners = new Set<() => void>();

  isUnlocked(): boolean {
    return this.unlocked && this.ctx?.state === "running";
  }

  onUnlockChange(listener: () => void): () => void {
    this.onUnlockListeners.add(listener);
    return () => this.onUnlockListeners.delete(listener);
  }

  private notifyUnlock(): void {
    for (const fn of this.onUnlockListeners) fn();
  }

  private getCurrentTonicMidi(): number {
    return this.pendingSwitch?.piece.keyRoot ?? this.currentPiece?.keyRoot ?? 48;
  }

  private createPhraseRack(ctx: AudioContext, master: GainNode, energy: EnergyTier): {
    phraseGate: GainNode;
    stems: StemBuses;
  } {
    const phraseGate = ctx.createGain();
    phraseGate.gain.value = 1.0;
    phraseGate.connect(master);

    const makeStem = (initial: number): GainNode => {
      const g = ctx.createGain();
      g.gain.value = initial;
      g.connect(phraseGate);
      return g;
    };
    const initMix = STEM_TARGETS[energy];
    const stems: StemBuses = {
      drums: makeStem(initMix.drums),
      bass: makeStem(initMix.bass),
      chords: makeStem(initMix.chords),
      lead: makeStem(initMix.lead),
      brass: makeStem(initMix.brass)
    };
    return { phraseGate, stems };
  }

  private releasePhraseRack(oldGate: GainNode | null, fadeSec: number): void {
    if (!this.ctx || !oldGate) return;
    const now = this.ctx.currentTime;
    rampParam(oldGate.gain, now, 0.0001, fadeSec);
    setTimeout(() => {
      try {
        oldGate.disconnect();
      } catch {
        // Already disconnected.
      }
    }, Math.ceil((fadeSec + 0.08) * 1000));
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtor = window.AudioContext;
      if (!AudioCtor) return null;
      this.ctx = new AudioCtor();
      this.ctx.addEventListener("statechange", () => {
        if (!this.ctx) return;
        const running = this.ctx.state === "running";
        if (this.unlocked !== running) {
          this.unlocked = running;
          this.notifyUnlock();
        }
      });

      const master = this.ctx.createGain();
      master.gain.value = this.targetMusicGain();
      master.connect(this.ctx.destination);
      this.musicMasterGain = master;

      const rack = this.createPhraseRack(this.ctx, master, this.activeEnergy);
      this.phraseGateGain = rack.phraseGate;
      this.stems = rack.stems;

      // Dedicated short room reverb bus downstream of phraseGate so cymbal/swoosh tails ring cleanly across cuts
      const tailSend = this.ctx.createGain();
      tailSend.gain.value = 0.55;
      const convolver = this.ctx.createConvolver();
      convolver.buffer = createStudioImpulse(this.ctx, 0.48);
      const wetReturn = this.ctx.createGain();
      wetReturn.gain.value = 0.55;
      tailSend.connect(convolver);
      convolver.connect(wetReturn);
      wetReturn.connect(master);
      this.tailSendGain = tailSend;

      const sfxGain = this.ctx.createGain();
      sfxGain.gain.value = this.sfxEnabled ? 0.9 : 0;
      sfxGain.connect(this.ctx.destination);
      this.sfxGain = sfxGain;

      const sampleRate = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, Math.floor(sampleRate * 1.2), sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    return this.ctx;
  }

  private targetMusicGain(): number {
    if (this.musicLevel === "off") return 0;
    const base = this.musicLevel === "low" ? 0.11 : 0.27;
    if (this.duckCount > 0) return base * 0.24;
    if (this.holdDuckActive) return base * 0.5; // -6 dB during 850ms ON AIR drumroll hold
    return base;
  }

  duckForHold(durationMs: number): void {
    this.holdDuckActive = true;
    this.syncMusicGain(0.06);
    if (this.holdDuckTimer) clearTimeout(this.holdDuckTimer);
    this.holdDuckTimer = setTimeout(() => {
      this.holdDuckActive = false;
      this.holdDuckTimer = null;
      this.syncMusicGain(0.18);
    }, Math.max(80, durationMs));
  }

  releaseHoldDuck(): void {
    if (this.holdDuckTimer) {
      clearTimeout(this.holdDuckTimer);
      this.holdDuckTimer = null;
    }
    if (this.holdDuckActive) {
      this.holdDuckActive = false;
      this.syncMusicGain(0.12);
    }
  }

  cancelDrumroll(): void {
    if (this.activeDrumrollCancel) {
      const cancel = this.activeDrumrollCancel;
      this.activeDrumrollCancel = null;
      cancel();
    }
    this.releaseHoldDuck();
  }

  cancelSpeech(): void {
    this.activeSpeechRelease?.();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  private syncMusicGain(fadeSec = 0.22): void {
    if (!this.ctx || !this.musicMasterGain) return;
    rampParam(this.musicMasterGain.gain, this.ctx.currentTime, this.targetMusicGain(), fadeSec);
  }

  private syncStemLevels(energy: EnergyTier, fadeSec = 0.22): void {
    if (!this.ctx || !this.stems) return;
    const now = this.ctx.currentTime;
    const target = STEM_TARGETS[energy];
    rampParam(this.stems.drums.gain, now, target.drums, fadeSec);
    rampParam(this.stems.bass.gain, now, target.bass, fadeSec);
    rampParam(this.stems.chords.gain, now, target.chords, fadeSec);
    rampParam(this.stems.lead.gain, now, target.lead, fadeSec);
    rampParam(this.stems.brass.gain, now, target.brass, fadeSec);
  }

  private duckMusicTemporarily(durationMs: number): void {
    this.duckCount += 1;
    this.syncMusicGain(0.08);
    setTimeout(() => {
      this.duckCount = Math.max(0, this.duckCount - 1);
      this.syncMusicGain(0.4);
    }, durationMs);
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const onRunning = () => {
      if (ctx.state !== "running") return;
      this.unlocked = true;
      this.syncMusicGain(0.18);
      if (this.activeTrack !== "none" && this.musicLevel !== "off") {
        if (!this.currentPiece) {
          this.startImmediatePiece(
            generateDynamicPiece({ mood: this.activeTrack }),
            this.activeEnergy,
            this.isUrgent
          );
        }
        this.ensureScheduler();
      }
      this.notifyUnlock();
    };
    if (ctx.state !== "running") {
      void ctx
        .resume()
        .then(onRunning)
        .catch(() => {
          // Browser blocked autoplay until next user gesture.
        });
    } else if (!this.unlocked) {
      onRunning();
    }
  }

  setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
    if (enabled) this.unlock();
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setValueAtTime(enabled ? 0.9 : 0, this.ctx.currentTime);
    }
  }

  setMusicLevel(level: MusicLevel): void {
    this.musicLevel = level;
    if (level !== "off") this.unlock();
    this.syncMusicGain(0.25);
    if (level === "off") {
      this.stopTransport(0.18);
    } else if (this.activeTrack !== "none" && this.isUnlocked()) {
      if (!this.currentPiece) {
        this.startImmediatePiece(
          generateDynamicPiece({ mood: this.activeTrack }),
          this.activeEnergy,
          this.isUrgent
        );
      }
      this.ensureScheduler();
    }
  }

  setVoiceEnabled(enabled: boolean): void {
    this.voiceEnabled = enabled;
    if (!enabled) {
      this.activeSpeechRelease?.();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    }
  }

  cueMusic(req: MusicCueRequest): void {
    const prevTrack = this.activeTrack;
    const prevUrgent = this.isUrgent;
    const prevEnergy = this.activeEnergy;

    this.activeTrack = req.track;
    this.activeEnergy = req.energy;
    this.isUrgent = Boolean(req.urgent);

    if (req.track === "none" || this.musicLevel === "off") {
      this.stopTransport(0.22);
      return;
    }

    if (!this.isUnlocked()) {
      return;
    }

    // Same track: vertical stem layering + smooth single-clock BPM glide (zero clash!)
    if (req.track === prevTrack && this.currentPiece && req.transition !== "masked" && req.transition !== "quantized") {
      if (prevEnergy !== req.energy || prevUrgent !== this.isUrgent) {
        this.syncStemLevels(req.energy, 0.22);
      }
      return;
    }

    // First piece ever or stopped transport: start cleanly immediately
    if (!this.currentPiece) {
      const piece = generateDynamicPiece({ mood: req.track });
      this.startImmediatePiece(piece, req.energy, this.isUrgent);
      this.ensureScheduler();
      return;
    }

    const mode: MusicTransitionMode = req.transition ?? "quantized";

    if (mode === "layer") {
      this.syncStemLevels(req.energy, 0.22);
      return;
    }

    if (mode === "masked") {
      const nextPiece = generateDynamicPiece({
        mood: req.track,
        previousPiece: this.currentPiece,
        preferRelatedKey: false
      });
      this.performMaskedCut(nextPiece, req.energy, this.isUrgent, req.maskStinger ?? "swoosh");
      return;
    }

    // Quantized horizontal switch on next beat boundary with pickup snare fill!
    const nextPiece = generateDynamicPiece({
      mood: req.track,
      previousPiece: this.currentPiece,
      preferRelatedKey: req.track === prevTrack
    });
    this.pendingSwitch = {
      piece: nextPiece,
      energy: req.energy,
      urgent: this.isUrgent,
      quantize: req.track === prevTrack ? "bar" : "beat",
      useTurnaround: req.track === prevTrack,
      pickupScheduled: false
    };
    this.syncStemLevels(req.energy, 0.25);
  }

  forceNextGroove(): string | null {
    this.unlock();
    if (this.activeTrack === "none" || this.musicLevel === "off") return null;
    if (!this.currentPiece) {
      const piece = generateDynamicPiece({ mood: this.activeTrack });
      this.startImmediatePiece(piece, this.activeEnergy, this.isUrgent);
      this.ensureScheduler();
      return this.getNowPlayingLabel();
    }
    // Quantize cleanly to the very next beat (<= 0.5s) with a pickup fill and related key modulation!
    const nextPiece = generateDynamicPiece({
      mood: this.activeTrack,
      previousPiece: this.currentPiece,
      preserveBpm: false,
      preferRelatedKey: true
    });
    this.pendingSwitch = {
      piece: nextPiece,
      energy: this.activeEnergy,
      urgent: this.isUrgent,
      quantize: "beat",
      useTurnaround: true,
      pickupScheduled: false
    };
    return this.formatPieceLabel(nextPiece);
  }

  getNowPlayingLabel(): string | null {
    const piece = this.pendingSwitch?.piece ?? this.currentPiece;
    if (!piece || this.activeTrack === "none" || this.musicLevel === "off") return null;
    return this.formatPieceLabel(piece);
  }

  private formatPieceLabel(piece: GeneratedPiece): string {
    const keyName = NOTE_NAMES[((piece.keyRoot % 12) + 12) % 12] ?? "C";
    const modeTag = piece.isMinor ? "m" : "";
    const bpmShown = Math.round(this.isUrgent ? piece.urgentBpm : piece.bpm);
    return `${STYLE_LABELS[piece.style]} · ${bpmShown} BPM · ${keyName}${modeTag}`;
  }

  private startImmediatePiece(piece: GeneratedPiece, energy: EnergyTier, urgent: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.phraseGateGain) return;
    const now = ctx.currentTime;
    this.currentPiece = piece;
    this.pendingSwitch = null;
    this.liveBpm = urgent ? piece.urgentBpm : piece.bpm;
    this.stepIndex = 0;
    this.barIndex = 0;
    this.nextStepTime = now + 0.05;
    rampParam(this.phraseGateGain.gain, now, 1.0, 0.04);
    this.syncStemLevels(energy, 0.16);
  }

  private performMaskedCut(
    nextPiece: GeneratedPiece,
    energy: EnergyTier,
    urgent: boolean,
    maskStinger: "none" | "swoosh" | "brass"
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicMasterGain) return;
    const now = ctx.currentTime;

    // 1. Isolate and cleanly release the outgoing phrase rack so decaying notes never bleed into the new key
    this.releasePhraseRack(this.phraseGateGain, 0.028);

    // 2. Crash/swoosh tail rings through the downstream Convolver return to bridge the seam
    this.scheduleCrashTail(now + 0.015, 0.12);
    if (maskStinger === "swoosh") {
      this.playSwoosh(0);
    } else if (maskStinger === "brass") {
      this.playSwoosh(0);
      this.playBrassStab(
        [nextPiece.keyRoot + 12, nextPiece.keyRoot + 16, nextPiece.keyRoot + 19],
        0.05,
        0.42,
        0.14
      );
    }

    // 3. Spin up a clean phrase rack gated closed until the new downbeat
    const entryAt = now + 0.14;
    const nextRack = this.createPhraseRack(ctx, this.musicMasterGain, energy);
    nextRack.phraseGate.gain.setValueAtTime(0.0001, now);
    nextRack.phraseGate.gain.setValueAtTime(0.0001, entryAt - 0.015);
    nextRack.phraseGate.gain.linearRampToValueAtTime(1.0, entryAt + 0.02);
    this.phraseGateGain = nextRack.phraseGate;
    this.stems = nextRack.stems;

    this.currentPiece = nextPiece;
    this.pendingSwitch = null;
    this.liveBpm = urgent ? nextPiece.urgentBpm : nextPiece.bpm;
    this.stepIndex = 0;
    this.barIndex = 0;
    this.nextStepTime = entryAt;
    this.ensureScheduler();
  }

  private stopTransport(fadeSec = 0.2): void {
    this.pendingSwitch = null;
    if (this.ctx && this.phraseGateGain) {
      rampParam(this.phraseGateGain.gain, this.ctx.currentTime, 0.0001, fadeSec);
    }
    this.currentPiece = null;
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private ensureScheduler(): void {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => this.scheduleStepWindow(), 25);
  }

  private scheduleStepWindow(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running" || !this.currentPiece || this.musicLevel === "off") {
      return;
    }

    const now = ctx.currentTime;
    // Skip expired steps instead of bunching late notes after background tab throttling
    if (this.nextStepTime < now - 0.08) {
      this.nextStepTime = now + 0.04;
    }

    while (this.nextStepTime < now + 0.12) {
      // Check quantized horizontal switch BEFORE computing stepDur so the incoming piece sets its own tempo cleanly
      if (this.pendingSwitch) {
        const atBoundary =
          this.pendingSwitch.quantize === "bar"
            ? this.stepIndex === 0
            : this.stepIndex % 4 === 0;

        if (atBoundary && this.pendingSwitch.pickupScheduled) {
          const next = this.pendingSwitch;
          this.pendingSwitch = null;
          this.currentPiece = next.piece;
          this.liveBpm = next.urgent ? next.piece.urgentBpm : next.piece.bpm;
          this.stepIndex = 0;
          this.barIndex = 0;
          this.scheduleCrashTail(this.nextStepTime, 0.13);
          this.syncStemLevels(next.energy, 0.15);
        }
      }

      const activePiece = this.currentPiece;
      const targetBpm = this.isUrgent ? activePiece.urgentBpm : activePiece.bpm;
      if (Math.abs(this.liveBpm - targetBpm) > 0.25) {
        this.liveBpm += (targetBpm - this.liveBpm) * 0.08;
      } else {
        this.liveBpm = targetBpm;
      }

      const stepDur = 60 / this.liveBpm / 4;
      const bar = activePiece.bars[this.barIndex % activePiece.bars.length]!;
      // Keep studio swing alive even under urgency!
      const swingAmt = activePiece.swing;
      const swingOffset = this.stepIndex % 2 === 1 ? stepDur * swingAmt : 0;
      const playAt = this.nextStepTime + swingOffset;

      // Inject pickup snare fill / turnaround cadence right before a quantized switch!
      let overrideChord: number[] | null = null;
      let forcePickupSnare = false;
      if (this.pendingSwitch) {
        const stepsUntilBoundary =
          this.pendingSwitch.quantize === "bar"
            ? (16 - this.stepIndex) % 16
            : (4 - (this.stepIndex % 4)) % 4;
        if (stepsUntilBoundary <= 3 && stepsUntilBoundary > 0) {
          this.pendingSwitch.pickupScheduled = true;
          if (stepsUntilBoundary <= 2) {
            forcePickupSnare = true;
          }
          if (this.pendingSwitch.useTurnaround && stepsUntilBoundary === 2) {
            const cadence = buildTurnaroundCadence(this.pendingSwitch.piece.keyRoot);
            overrideChord = cadence.dominantChord;
          }
        } else if (stepsUntilBoundary === 0 && !this.pendingSwitch.pickupScheduled) {
          // Arrived right on a boundary — allow a quick 4-step pickup so the switch feels musical
          this.pendingSwitch.pickupScheduled = true;
          if (this.pendingSwitch.useTurnaround) {
            const cadence = buildTurnaroundCadence(this.pendingSwitch.piece.keyRoot);
            overrideChord = cadence.pivotChord;
          }
        }
      }

      this.triggerBarStep(
        activePiece.leadVoice,
        bar,
        this.stepIndex,
        playAt,
        stepDur,
        overrideChord,
        forcePickupSnare
      );

      this.nextStepTime += stepDur;
      this.stepIndex += 1;
      if (this.stepIndex >= 16) {
        this.stepIndex = 0;
        this.barIndex += 1;

        // Harmonic evolution every 16 bars at exact bar boundary (zero overlapping keys!)
        if (
          this.barIndex >= activePiece.bars.length &&
          !this.pendingSwitch &&
          this.activeTrack !== "none"
        ) {
          this.barIndex = 0;
          const evolved = generateDynamicPiece({
            mood: this.activeTrack,
            previousPiece: activePiece,
            preserveBpm: true,
            preferRelatedKey: true
          });
          this.pendingSwitch = {
            piece: evolved,
            energy: this.activeEnergy,
            urgent: this.isUrgent,
            quantize: "bar",
            useTurnaround: evolved.keyRoot !== activePiece.keyRoot,
            pickupScheduled: true
          };
        }
      }
    }
  }

  private triggerBarStep(
    leadVoice: LeadInstrument,
    bar: GeneratedBar,
    step: number,
    time: number,
    stepDur: number,
    overrideChord: number[] | null,
    forcePickupSnare: boolean
  ): void {
    const stems = this.stems;
    if (!stems) return;

    if (bar.kickSteps.includes(step)) {
      this.scheduleKick(stems.drums, time);
    }
    if (forcePickupSnare) {
      this.scheduleSnare(stems.drums, time, 0.13);
    } else if (bar.snareSteps.includes(step)) {
      this.scheduleSnare(stems.drums, time, bar.isFillBar && step >= 13 ? 0.125 : 0.09);
    }
    if (bar.clapSteps.includes(step)) {
      this.scheduleClap(stems.drums, time);
    }

    const hats = this.isUrgent ? bar.urgentHatSteps : bar.hatSteps;
    if (hats.includes(step)) {
      this.scheduleHat(stems.drums, time, step % 4 === 2 ? 0.078 : 0.042);
    }
    if (bar.rideSteps.includes(step)) {
      this.scheduleRide(stems.drums, time, step % 4 === 0 ? 0.055 : 0.032);
    }

    if (overrideChord) {
      this.scheduleRhodesChord(stems.chords, overrideChord, time, stepDur * 2.2);
    } else if (bar.chordSteps.includes(step)) {
      this.scheduleRhodesChord(stems.chords, bar.chord, time, stepDur * 3.0);
    }

    const bassMidi = bar.bass[step];
    if (bassMidi != null) {
      this.scheduleBassNote(stems.bass, bassMidi, time, stepDur * 1.8);
    }

    const melodyMidi = bar.melody[step];
    if (melodyMidi != null) {
      this.scheduleLeadNote(stems.lead, leadVoice, melodyMidi, time, stepDur * 1.5);
    }

    const brassNotes = bar.brass[step];
    if (brassNotes != null) {
      this.scheduleBrassLayerHit(stems.brass, brassNotes, time, stepDur * 2.4);
    }
  }

  private scheduleCrashTail(time: number, level = 0.12): void {
    if (!this.ctx || !this.tailSendGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 4600;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.0008, time + 0.42);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.tailSendGain);
    src.start(time);
    src.stop(time + 0.46);
  }

  private scheduleKick(bus: GainNode, time: number): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(136, time);
    osc.frequency.exponentialRampToValueAtTime(44, time + 0.11);
    gain.gain.setValueAtTime(0.3, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
    osc.connect(gain);
    gain.connect(bus);
    osc.start(time);
    osc.stop(time + 0.16);
  }

  private scheduleSnare(bus: GainNode, time: number, level = 0.09): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1950;
    filter.Q.value = 1.1;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.085);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(bus);
    src.start(time);
    src.stop(time + 0.095);
  }

  private scheduleClap(bus: GainNode, time: number): void {
    if (!this.ctx || !this.noiseBuffer) return;
    for (const offset of [0, 0.011, 0.022]) {
      const start = time + offset;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1350;
      filter.Q.value = 1.8;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.06, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.055);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(bus);
      src.start(start);
      src.stop(start + 0.065);
    }
  }

  private scheduleHat(bus: GainNode, time: number, level: number): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 7400;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.032);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(bus);
    src.start(time);
    src.stop(time + 0.04);
  }

  private scheduleRide(bus: GainNode, time: number, level: number): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 5400;
    filter.Q.value = 2.6;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.0008, time + 0.14);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(bus);
    src.start(time);
    src.stop(time + 0.15);
  }

  private scheduleRhodesChord(bus: GainNode, notes: readonly number[], time: number, dur: number): void {
    if (!this.ctx) return;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1650, time);
    filter.frequency.exponentialRampToValueAtTime(760, time + dur);
    filter.connect(bus);

    const perNoteGain = 0.082 / Math.max(1, notes.length * 0.68);
    for (const midi of notes) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(midiToHz(midi), time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(perNoteGain, time + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0008, time + dur);
      osc.connect(gain);
      gain.connect(filter);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    }
  }

  private scheduleBassNote(bus: GainNode, midi: number, time: number, dur: number): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(midiToHz(midi), time);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(520, time);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.24, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(bus);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private scheduleBrassLayerHit(bus: GainNode, notes: readonly number[], time: number, dur: number): void {
    if (!this.ctx) return;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(680, time);
    filter.frequency.linearRampToValueAtTime(2000, time + 0.04);
    filter.frequency.exponentialRampToValueAtTime(920, time + dur);
    filter.connect(bus);

    const perNote = 0.048 / Math.max(1, notes.length * 0.7);
    for (const midi of notes) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(midiToHz(midi), time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(perNote, time + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0008, time + dur);
      osc.connect(gain);
      gain.connect(filter);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    }
  }

  private scheduleLeadNote(
    bus: GainNode,
    voice: LeadInstrument,
    midi: number,
    time: number,
    dur: number
  ): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    const hz = midiToHz(midi);

    if (voice === "clav") {
      osc.type = "sawtooth";
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(2400, time);
      filter.frequency.exponentialRampToValueAtTime(480, time + dur * 0.85);
      filter.Q.value = 3.0;
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(0.068, time + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0008, time + dur * 0.9);
    } else if (voice === "brass") {
      osc.type = "sawtooth";
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(620, time);
      filter.frequency.linearRampToValueAtTime(1950, time + 0.045);
      filter.frequency.exponentialRampToValueAtTime(900, time + dur);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(0.062, time + 0.028);
      gain.gain.exponentialRampToValueAtTime(0.0008, time + dur);
    } else if (voice === "vibe") {
      osc.type = "sine";
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(3200, time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(0.11, time + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0008, time + dur * 1.3);
    } else if (voice === "bell") {
      osc.type = "triangle";
      filter.type = "highpass";
      filter.frequency.setValueAtTime(340, time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(0.095, time + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0008, time + dur * 1.1);
    } else {
      osc.type = "sine";
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(2800, time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(0.11, time + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, time + dur);
    }

    osc.frequency.setValueAtTime(hz, time);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(bus);
    osc.start(time);
    osc.stop(time + dur * 1.35 + 0.02);
  }

  speak(text: string): void {
    if (!this.voiceEnabled || typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }
    const cleaned = text.replace(/_{2,}/g, "blank");
    this.activeSpeechRelease?.();
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.rate = 1.05;
    utterance.pitch = 1.0;

    let ducked = false;
    let released = false;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;

    const release = () => {
      if (released) return;
      released = true;
      if (this.activeSpeechRelease === release) {
        this.activeSpeechRelease = null;
      }
      if (safetyTimer) {
        clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      if (ducked) {
        ducked = false;
        this.isSpeaking = false;
        this.duckCount = Math.max(0, this.duckCount - 1);
        this.syncMusicGain(0.4);
      }
    };
    this.activeSpeechRelease = release;

    utterance.onstart = () => {
      if (released || ducked) return;
      ducked = true;
      this.isSpeaking = true;
      this.duckCount += 1;
      this.syncMusicGain(0.15);
      safetyTimer = setTimeout(release, 12000);
    };
    utterance.onend = release;
    utterance.onerror = release;
    window.speechSynthesis.speak(utterance);
  }

  private playTone(params: {
    freq: number;
    endFreq?: number;
    durationSec: number;
    type?: OscillatorType;
    gain?: number;
    delaySec?: number;
  }): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || ctx.state !== "running") return;

    const start = ctx.currentTime + (params.delaySec ?? 0);
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.type = params.type ?? "triangle";
    osc.frequency.setValueAtTime(params.freq, start);
    if (params.endFreq) {
      osc.frequency.exponentialRampToValueAtTime(params.endFreq, start + params.durationSec);
    }

    const peak = params.gain ?? 0.14;
    gainNode.gain.setValueAtTime(0.0001, start);
    gainNode.gain.linearRampToValueAtTime(peak, start + 0.012);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, start + params.durationSec);

    osc.connect(gainNode);
    gainNode.connect(this.sfxGain);
    osc.start(start);
    osc.stop(start + params.durationSec + 0.02);
  }

  private playBrassStab(notes: readonly number[], delaySec = 0, durationSec = 0.55, peak = 0.08): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxGain || this.ctx.state !== "running") return;
    const start = this.ctx.currentTime + delaySec;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(650, start);
    filter.frequency.exponentialRampToValueAtTime(2800, start + 0.07);
    filter.frequency.exponentialRampToValueAtTime(1100, start + durationSec);
    filter.connect(this.sfxGain);

    for (const midi of notes) {
      for (const detune of [-6, 6]) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(midiToHz(midi), start);
        osc.detune.setValueAtTime(detune, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(peak / notes.length, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0008, start + durationSec);
        osc.connect(gain);
        gain.connect(filter);
        osc.start(start);
        osc.stop(start + durationSec + 0.03);
      }
    }
  }

  private playCheerSwell(delaySec = 0, durationSec = 1.05): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxGain || !this.noiseBuffer || this.ctx.state !== "running") {
      return;
    }
    const start = this.ctx.currentTime + delaySec;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(950, start);
    filter.frequency.exponentialRampToValueAtTime(1900, start + durationSec * 0.45);
    filter.frequency.exponentialRampToValueAtTime(1100, start + durationSec);
    filter.Q.value = 0.9;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.11, start + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, start + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(start);
    src.stop(start + durationSec + 0.05);
  }

  private playSwoosh(delaySec = 0): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxGain || !this.noiseBuffer || this.ctx.state !== "running") {
      return;
    }
    const start = this.ctx.currentTime + delaySec;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(420, start);
    filter.frequency.exponentialRampToValueAtTime(2400, start + 0.16);
    filter.Q.value = 1.6;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.11, start + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(start);
    src.stop(start + 0.2);
  }

  playJoin(): void {
    const t = this.getCurrentTonicMidi() + 12;
    this.playTone({ freq: midiToHz(t), durationSec: 0.11, type: "triangle", gain: 0.13 });
    this.playTone({ freq: midiToHz(t + 4), durationSec: 0.12, type: "triangle", gain: 0.13, delaySec: 0.065 });
    this.playTone({ freq: midiToHz(t + 7), durationSec: 0.18, type: "sine", gain: 0.13, delaySec: 0.13 });
  }

  playSubmit(): void {
    const t = this.getCurrentTonicMidi() + 19;
    this.playTone({ freq: midiToHz(t), endFreq: midiToHz(t + 5), durationSec: 0.1, type: "sine", gain: 0.1 });
  }

  private playWarmBrassHit(
    notes: readonly number[],
    delaySec = 0,
    durationSec = 0.35,
    peak = 0.14
  ): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxGain || this.ctx.state !== "running") return;
    const start = this.ctx.currentTime + delaySec;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(800, start);
    filter.frequency.linearRampToValueAtTime(1800, start + Math.min(0.08, durationSec * 0.35));
    filter.frequency.exponentialRampToValueAtTime(800, start + durationSec);
    filter.connect(this.sfxGain);

    const perNote = peak / Math.max(1, notes.length);
    for (const midi of notes) {
      // Warm triangle fundamental + filtered saw at -12 dB (0.25x)
      const tri = this.ctx.createOscillator();
      const triGain = this.ctx.createGain();
      tri.type = "triangle";
      tri.frequency.setValueAtTime(midiToHz(midi), start);
      triGain.gain.setValueAtTime(0.0001, start);
      triGain.gain.linearRampToValueAtTime(perNote, start + 0.012);
      triGain.gain.exponentialRampToValueAtTime(0.0008, start + durationSec);
      tri.connect(triGain);
      triGain.connect(filter);
      tri.start(start);
      tri.stop(start + durationSec + 0.03);

      const saw = this.ctx.createOscillator();
      const sawGain = this.ctx.createGain();
      saw.type = "sawtooth";
      saw.frequency.setValueAtTime(midiToHz(midi), start);
      sawGain.gain.setValueAtTime(0.0001, start);
      sawGain.gain.linearRampToValueAtTime(perNote * 0.25, start + 0.012);
      sawGain.gain.exponentialRampToValueAtTime(0.0008, start + durationSec);
      saw.connect(sawGain);
      sawGain.connect(filter);
      saw.start(start);
      saw.stop(start + durationSec + 0.03);
    }
  }

  playRoundIntro(): void {
    const t = this.getCurrentTonicMidi() + 12;
    this.duckMusicTemporarily(650);
    // Crisp 2-hit 450ms studio station ident before host speaks
    this.playWarmBrassHit([t - 5, t + 2, t + 7], 0, 0.16, 0.14);
    this.playWarmBrassHit([t, t + 4, t + 7, t + 12], 0.16, 0.29, 0.17);
  }

  playReveal(): void {
    const t = this.getCurrentTonicMidi() + 12;
    this.playSwoosh(0);
    this.playTone({ freq: midiToHz(t - 5), endFreq: midiToHz(t + 2), durationSec: 0.14, type: "sine", gain: 0.12, delaySec: 0.04 });
    this.playTone({ freq: midiToHz(t + 7), durationSec: 0.2, type: "triangle", gain: 0.1, delaySec: 0.1 });
  }

  playRevealImpact(): void {
    this.suppressReactionsUntil = Math.max(this.suppressReactionsUntil, Date.now() + 450);
    if (!this.sfxEnabled || !this.ctx || !this.sfxGain || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const t = this.getCurrentTonicMidi() + 12;
    // Tight 120ms kick + studio chord hit landing right on gold flip
    this.scheduleKick(this.sfxGain, now);
    this.playWarmBrassHit([t, t + 4, t + 7], 0, 0.13, 0.13);
  }

  playScoreTick(step = 0): void {
    const hz = 540 + Math.min(step, 14) * 28;
    this.playTone({ freq: hz, durationSec: 0.034, type: "triangle", gain: 0.06 });
  }

  playWinStinger(): void {
    const t = this.getCurrentTonicMidi() + 12;
    this.suppressReactionsUntil = Math.max(this.suppressReactionsUntil, Date.now() + 500);
    this.duckMusicTemporarily(900);
    this.playRevealImpact();
    this.playWarmBrassHit([t + 4, t + 7, t + 12], 0.1, 0.36, 0.16);
    this.playTone({ freq: midiToHz(t + 16), durationSec: 0.28, type: "sine", gain: 0.09, delaySec: 0.14 });
  }

  playScoreboardStinger(): void {
    const t = this.getCurrentTonicMidi() + 12;
    this.duckMusicTemporarily(800);
    this.playWarmBrassHit([t - 5, t - 1, t + 2, t + 7], 0, 0.16, 0.12);
    this.playWarmBrassHit([t, t + 4, t + 7, t + 12], 0.18, 0.42, 0.16);
  }

  playDrumroll(durationMs = 850, quietTailMs = 70): () => void {
    this.cancelDrumroll();
    if (!this.sfxEnabled || !this.ctx || !this.sfxGain || !this.noiseBuffer || this.ctx.state !== "running") {
      return () => {};
    }
    // Skip roll if snapshot arrived too late to fit even a short roll before quietTailMs
    const usableMs = durationMs - quietTailMs - 60;
    if (usableMs < 90) {
      return () => {};
    }

    this.duckForHold(durationMs);
    const activeSec = usableMs / 1000;
    // Up to 6 accelerating strokes (scaled down for short resumed holds), finishing cleanly before quietTailMs
    const allRatios = [0, 0.24, 0.46, 0.65, 0.81, 0.96];
    const strokeCount = usableMs < 240 ? 3 : usableMs < 420 ? 4 : allRatios.length;
    const ratios = allRatios.slice(allRatios.length - strokeCount).map((r, i, arr) => {
      if (arr.length <= 1) return 0;
      const min = arr[0]!;
      const span = Math.max(0.01, arr[arr.length - 1]! - min);
      return (r - min) / span;
    });

    const rollBus = this.ctx.createGain();
    rollBus.gain.value = 1;
    rollBus.connect(this.sfxGain);
    const scheduledSources: AudioScheduledSourceNode[] = [];
    const baseTime = this.ctx.currentTime;

    for (let i = 0; i < ratios.length; i += 1) {
      const start = baseTime + ratios[i]! * activeSec;
      const intensity = 0.55 + (i / Math.max(1, ratios.length - 1)) * 0.45;

      // Short 180 Hz drum body
      const body = this.ctx.createOscillator();
      const bodyGain = this.ctx.createGain();
      body.type = "triangle";
      body.frequency.setValueAtTime(185, start);
      body.frequency.exponentialRampToValueAtTime(128, start + 0.048);
      bodyGain.gain.setValueAtTime(0.08 * intensity, start);
      bodyGain.gain.exponentialRampToValueAtTime(0.001, start + 0.055);
      body.connect(bodyGain);
      bodyGain.connect(rollBus);
      body.start(start);
      body.stop(start + 0.058);
      scheduledSources.push(body);

      // Filtered snare rattle
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1650 + i * 140;
      filter.Q.value = 1.2;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.055 * intensity, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.05);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(rollBus);
      src.start(start);
      src.stop(start + 0.055);
      scheduledSources.push(src);
    }

    let cancelled = false;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      for (const node of scheduledSources) {
        try {
          node.stop();
        } catch {
          // Already ended.
        }
        try {
          node.disconnect();
        } catch {
          // Already disconnected.
        }
      }
      try {
        rollBus.disconnect();
      } catch {
        // Already disconnected.
      }
      this.releaseHoldDuck();
    };
    this.activeDrumrollCancel = cancel;
    return cancel;
  }

  playVotePop(voteIndex = 0): void {
    const t = this.getCurrentTonicMidi() + 12;
    const scaleSteps = [0, 2, 4, 7, 9, 12];
    const midi = t + scaleSteps[Math.min(voteIndex, scaleSteps.length - 1)]!;
    this.playTone({ freq: midiToHz(midi), endFreq: midiToHz(midi + 2), durationSec: 0.062, type: "sine", gain: 0.1 });
  }

  playTick(urgent = false): void {
    if (urgent) {
      this.playTone({ freq: 960, durationSec: 0.05, type: "triangle", gain: 0.14 });
      this.playTone({ freq: 1280, durationSec: 0.045, type: "sine", gain: 0.09, delaySec: 0.08 });
    } else {
      this.playTone({ freq: 680, durationSec: 0.045, type: "triangle", gain: 0.075 });
    }
  }

  playTimeUp(): void {
    const t = this.getCurrentTonicMidi() + 12;
    this.playTone({ freq: midiToHz(t + 12), endFreq: midiToHz(t), durationSec: 0.28, type: "triangle", gain: 0.16 });
    this.playTone({ freq: midiToHz(t + 7), endFreq: midiToHz(t - 5), durationSec: 0.34, type: "triangle", gain: 0.14, delaySec: 0.1 });
  }

  playSweep(): void {
    const t = this.getCurrentTonicMidi() + 12;
    this.suppressReactionsUntil = Math.max(this.suppressReactionsUntil, Date.now() + 700);
    this.duckMusicTemporarily(1300);
    // Single tight kick + 3-hit warm brass figure (no double tonic chord!) + single sparkle
    if (this.sfxEnabled && this.ctx && this.sfxGain && this.ctx.state === "running") {
      this.scheduleKick(this.sfxGain, this.ctx.currentTime);
    }
    this.playWarmBrassHit([t, t + 4, t + 7], 0, 0.14, 0.17);
    this.playWarmBrassHit([t + 4, t + 7, t + 12], 0.14, 0.15, 0.18);
    this.playWarmBrassHit([t + 7, t + 12, t + 16, t + 19], 0.28, 0.36, 0.21);
    this.playTone({ freq: midiToHz(t + 24), durationSec: 0.28, type: "sine", gain: 0.1, delaySec: 0.34 });
  }

  playJinx(): void {
    this.suppressReactionsUntil = Date.now() + 600;
    this.duckMusicTemporarily(1100);
    // Two dry 75ms filtered triangle notes followed by a 120ms receipt-printer rattle
    this.playTone({ freq: 311.13, durationSec: 0.075, type: "triangle", gain: 0.14, delaySec: 0 });
    this.playTone({ freq: 233.08, durationSec: 0.085, type: "triangle", gain: 0.14, delaySec: 0.09 });
    if (this.sfxEnabled && this.ctx && this.sfxGain && this.noiseBuffer && this.ctx.state === "running") {
      for (let i = 0; i < 6; i += 1) {
        const start = this.ctx.currentTime + 0.21 + i * 0.02;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.value = 2600 + (i % 2) * 500;
        filter.Q.value = 3.2;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.08, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.014);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(this.sfxGain);
        src.start(start);
        src.stop(start + 0.018);
      }
    }
  }

  playFanfare(): void {
    const t = this.getCurrentTonicMidi() + 12;
    this.suppressReactionsUntil = Date.now() + 1200;
    this.duckMusicTemporarily(2200);
    this.playWarmBrassHit([t - 5, t + 2, t + 7], 0, 0.18, 0.16);
    this.playWarmBrassHit([t, t + 4, t + 7, t + 12], 0.16, 0.2, 0.18);
    this.playWarmBrassHit([t + 4, t + 7, t + 12, t + 16], 0.34, 0.55, 0.22);
    this.playTone({ freq: midiToHz(t + 24), durationSec: 0.42, type: "triangle", gain: 0.12, delaySec: 0.4 });
    this.playCheerSwell(0.28, 1.15);
  }

  playReaction(kind: "laugh" | "fire" | "clap" | "gasp" = "laugh"): void {
    const now = Date.now();
    if (this.isSpeaking || now < this.suppressReactionsUntil) return;
    if (now - this.lastReactionAudioAt < 180) return;
    this.lastReactionAudioAt = now;

    if (kind === "clap") {
      if (this.sfxEnabled && this.ctx && this.sfxGain && this.noiseBuffer && this.ctx.state === "running") {
        this.scheduleClap(this.sfxGain, this.ctx.currentTime);
      }
      return;
    }
    const t = this.getCurrentTonicMidi() + 19;
    const offset = kind === "fire" ? 4 : kind === "gasp" ? 7 : 0;
    this.playTone({
      freq: midiToHz(t + offset),
      endFreq: midiToHz(t + offset + 3),
      durationSec: 0.06,
      type: "sine",
      gain: 0.055
    });
  }
}

export const soundEngine = new PartySoundEngine();
