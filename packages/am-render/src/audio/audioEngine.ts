import type { AmLayer } from '@web-motion/am-core';

interface ActiveAudioInstance {
  layerId: string;
  uri: string;
  source: AudioBufferSourceNode;
  gainNode: GainNode;
  ctxStartTime: number;
  startOffsetSec: number;
  effectiveRate: number;
  inSec: number;
  outSec: number;
  loop: boolean;
}

type AudioContextConstructor = new () => AudioContext;

function getAudioContextCtor(): AudioContextConstructor | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

export class AmAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private buffers = new Map<string, AudioBuffer>();
  private pendingRaw = new Map<string, ArrayBuffer>();
  private decodingUris = new Set<string>();
  private active = new Map<string, ActiveAudioInstance>();

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 1;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.masterGain = master;
      return ctx;
    } catch {
      return null;
    }
  }

  /**
   * Registers an audio file's raw bytes for a media URI.
   * Decodes immediately if the AudioContext has already been initialized,
   * or defers decoding lazily until playback initializes the AudioContext.
   */
  async loadAudioFile(uri: string, data: ArrayBuffer): Promise<void> {
    if (!uri) return;
    // Clone so decodeAudioData detachment never invalidates our stored copy
    const copy = data.slice(0);
    this.pendingRaw.set(uri, copy);
    this.buffers.delete(uri);

    if (this.ctx) {
      await this.decodeUri(uri, this.ctx);
    }
  }

  private async decodeUri(uri: string, ctx: AudioContext): Promise<void> {
    if (this.buffers.has(uri) || this.decodingUris.has(uri)) return;
    const raw = this.pendingRaw.get(uri);
    if (!raw) return;

    this.decodingUris.add(uri);
    try {
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      this.buffers.set(uri, decoded);
    } catch {
      // Ignore malformed/unsupported audio gracefully
    } finally {
      this.decodingUris.delete(uri);
    }
  }

  private stopInstance(layerId: string): void {
    const inst = this.active.get(layerId);
    if (!inst) return;
    this.active.delete(layerId);
    try {
      inst.source.onended = null;
      inst.source.stop();
    } catch {
      // Already stopped
    }
    try {
      inst.source.disconnect();
      inst.gainNode.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }

  private stopAllSources(): void {
    for (const layerId of Array.from(this.active.keys())) {
      this.stopInstance(layerId);
    }
  }

  /**
   * Synchronizes Web Audio playback with the composition timeline for all `<audio>` layers,
   * respecting `startTime`, `endTime`, `inTime`, `outTime`, `loop`, `speed`, and animated `gain`.
   */
  sync(
    layers: AmLayer[],
    timeMs: number,
    playing: boolean,
    playbackRate = 1,
    evaluateGain?: (layer: AmLayer, timeMs: number) => number,
  ): void {
    if (!playing) {
      this.stopAllSources();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const clampedPlaybackRate = Math.max(0.01, Number.isFinite(playbackRate) ? playbackRate : 1);
    const activeLayerIds = new Set<string>();

    for (const layer of layers) {
      if (layer.tag !== 'audio' || layer.hidden) continue;
      if (timeMs < layer.startTime || timeMs >= layer.endTime) continue;

      const uri = layer.src ?? '';
      if (!uri) continue;
      activeLayerIds.add(layer.id);

      const buffer = this.buffers.get(uri);
      if (!buffer) {
        if (this.pendingRaw.has(uri)) {
          void this.decodeUri(uri, ctx);
        }
        continue;
      }

      const layerSpeed = Math.max(0.01, Number.isFinite(layer.speed) ? (layer.speed as number) : 1);
      const effectiveRate = Math.max(0.01, layerSpeed * clampedPlaybackRate);

      const maxDur = Math.max(0.001, buffer.duration);
      const rawInSec = Math.max(0, (layer.inTime ?? 0) / 1000);
      const inSec = Math.min(rawInSec, Math.max(0, maxDur - 0.001));
      const rawOutSec =
        layer.outTime !== undefined && layer.outTime > (layer.inTime ?? 0)
          ? layer.outTime / 1000
          : maxDur;
      const outSec = Math.max(inSec + 0.001, Math.min(maxDur, rawOutSec));
      const clipDur = Math.max(0.001, outSec - inSec);

      const elapsedMediaSec = Math.max(0, (timeMs - layer.startTime) / 1000) * layerSpeed;
      const loop = Boolean(layer.loop);

      let targetOffsetSec: number;
      if (loop) {
        targetOffsetSec = inSec + (elapsedMediaSec % clipDur);
      } else {
        targetOffsetSec = inSec + elapsedMediaSec;
        if (targetOffsetSec >= outSec - 0.001) {
          this.stopInstance(layer.id);
          continue;
        }
      }

      const rawGain = evaluateGain ? evaluateGain(layer, timeMs) : (layer.gain?.value ?? 1);
      const gainValue = Number.isFinite(rawGain) ? Math.max(0, Math.min(4, rawGain)) : 1;

      const existing = this.active.get(layer.id);
      if (existing) {
        const elapsedCtx = Math.max(0, ctx.currentTime - existing.ctxStartTime);
        let expectedOffset = existing.startOffsetSec + elapsedCtx * existing.effectiveRate;
        if (existing.loop) {
          const existingSpan = Math.max(0.001, existing.outSec - existing.inSec);
          expectedOffset =
            existing.inSec +
            ((((expectedOffset - existing.inSec) % existingSpan) + existingSpan) % existingSpan);
        }

        let drift = Math.abs(expectedOffset - targetOffsetSec);
        if (loop && existing.loop) {
          drift = Math.min(drift, Math.abs(clipDur - drift));
        }

        const sameClip =
          existing.uri === uri &&
          existing.loop === loop &&
          Math.abs(existing.inSec - inSec) < 1e-3 &&
          Math.abs(existing.outSec - outSec) < 1e-3;

        if (sameClip && drift <= 0.15) {
          existing.gainNode.gain.setTargetAtTime(gainValue, ctx.currentTime, 0.015);
          if (Math.abs(existing.effectiveRate - effectiveRate) > 1e-4) {
            existing.startOffsetSec = expectedOffset;
            existing.ctxStartTime = ctx.currentTime;
            existing.effectiveRate = effectiveRate;
            existing.source.playbackRate.setTargetAtTime(
              effectiveRate,
              ctx.currentTime,
              0.015,
            );
          }
          continue;
        }

        this.stopInstance(layer.id);
      }

      // Start a fresh AudioBufferSourceNode aligned to targetOffsetSec
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = effectiveRate;

      const gainNode = ctx.createGain();
      gainNode.gain.value = gainValue;

      source.connect(gainNode);
      gainNode.connect(this.masterGain);

      const now = ctx.currentTime;
      const instance: ActiveAudioInstance = {
        layerId: layer.id,
        uri,
        source,
        gainNode,
        ctxStartTime: now,
        startOffsetSec: targetOffsetSec,
        effectiveRate,
        inSec,
        outSec,
        loop,
      };

      source.onended = () => {
        if (this.active.get(layer.id) === instance) {
          this.active.delete(layer.id);
          try {
            gainNode.disconnect();
          } catch {
            // ignore
          }
        }
      };

      if (loop) {
        source.loop = true;
        source.loopStart = inSec;
        source.loopEnd = outSec;
        source.start(now, targetOffsetSec);
      } else {
        const remainingMediaSec = Math.max(0.001, outSec - targetOffsetSec);
        const remainingLayerMediaSec = Math.max(
          0.001,
          ((layer.endTime - timeMs) / 1000) * layerSpeed,
        );
        const playDurSec = Math.min(remainingMediaSec, remainingLayerMediaSec);
        source.start(now, targetOffsetSec, playDurSec);
      }

      this.active.set(layer.id, instance);
    }

    // Stop any running sources for layers that are no longer active
    for (const layerId of Array.from(this.active.keys())) {
      if (!activeLayerIds.has(layerId)) {
        this.stopInstance(layerId);
      }
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.01);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  hasLoadedAudio(uri: string): boolean {
    return this.buffers.has(uri) || this.pendingRaw.has(uri);
  }

  dispose(): void {
    this.stopAllSources();
    this.buffers.clear();
    this.pendingRaw.clear();
    this.decodingUris.clear();
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // ignore
      }
      this.masterGain = null;
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => {});
    }
  }
}
