import { timeFromFrameNumber, type AmProject } from '@web-motion/am-core';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { patchMp4 } from './mp4QualityBypass.js';

/**
 * Lightweight duck-typed renderer contract consumed by the offline MP4 exporter.
 * Compatible with `AmSceneRenderer` both with and without `renderOfflineAudioMix`.
 */
export interface Mp4ExportRenderer {
  renderFrame(timeMs: number): unknown;
  renderOfflineAudioMix?: (
    totalTimeMs?: number,
    sampleRate?: number,
  ) => Promise<AudioBuffer | null>;
}

export interface Mp4ExportOptions {
  project: AmProject;
  canvas: HTMLCanvasElement;
  renderer: Mp4ExportRenderer;
  /** Output width in pixels (defaults to `project.scene.width`, rounded to even >= 2). */
  width?: number;
  /** Output height in pixels (defaults to `project.scene.height`, rounded to even >= 2). */
  height?: number;
  /** Output frame rate (defaults to `project.scene.fps || 60`). */
  fps?: number;
  /** Target video bitrate in bits/sec (defaults to `8_000_000`). */
  videoBitrate?: number;
  /** Whether to include offline-mixed AAC audio when available (defaults to `true`). */
  includeAudio?: boolean;
  /** Target AAC audio bitrate in bits/sec (defaults to `192_000`). */
  audioBitrate?: number;
  /** Whether to apply TikTok quality compression bypass post-processing (defaults to `false`). */
  tiktokQualityBypass?: boolean;
  /** Optional AbortSignal for cancelling an in-progress export. */
  signal?: AbortSignal;
  /** Optional callback receiving phase, frame count, percent, elapsed time, and ETA updates. */
  onProgress?: (progress: Mp4ExportProgress) => void;
}

export interface Mp4ExportProgress {
  phase: 'preparing' | 'video' | 'audio' | 'muxing' | 'patching' | 'done';
  frame: number;
  totalFrames: number;
  percent: number;
  elapsedMs: number;
  etaMs: number | null;
  message: string;
}

export interface Mp4ExportResult {
  blob: Blob;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  hasAudio: boolean;
  videoCodec: string;
  durationMs: number;
  elapsedMs: number;
  tiktokQualityBypassApplied: boolean;
}

const DEFAULT_FPS = 60;
const DEFAULT_VIDEO_BITRATE = 8_000_000;
const DEFAULT_AUDIO_BITRATE = 192_000;
const DEFAULT_AUDIO_SAMPLE_RATE = 48_000;
const AUDIO_CHUNK_FRAMES = 1024;
const MIN_BYPASS_AUDIO_SAMPLES = AUDIO_CHUNK_FRAMES * 6;
const MAX_VIDEO_QUEUE_SIZE = 6;
const MAX_AUDIO_QUEUE_SIZE = 16;
const UI_YIELD_FRAME_INTERVAL = 4;
const UI_YIELD_AUDIO_CHUNK_INTERVAL = 32;

/**
 * Candidate H.264 / AVC profiles & levels ordered from highest fidelity/level down.
 * `avc1.640033` (High L5.1) is required for 1080×1920 @ 60fps.
 */
const H264_CODEC_CANDIDATES = [
  'avc1.640033', // High L5.1
  'avc1.64002a', // High L4.2
  'avc1.640028', // High L4.0
  'avc1.4d0033', // Main L5.1
  'avc1.4d002a', // Main L4.2
  'avc1.42002a', // Baseline L4.2
  'avc1.42001f', // Baseline L3.1
] as const;

const HW_ACCEL_MODES: readonly HardwareAcceleration[] = [
  'prefer-hardware',
  'no-preference',
];

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Export cancelled', 'AbortError');
  }
  const err = new Error('Export cancelled');
  err.name = 'AbortError';
  return err;
}

function normalizeVideoChunkMeta(
  meta?: EncodedVideoChunkMetadata,
): EncodedVideoChunkMetadata | undefined {
  const decoderConfig = meta?.decoderConfig;
  const desc = decoderConfig?.description;
  if (decoderConfig && desc && ArrayBuffer.isView(desc) && !(desc instanceof Uint8Array)) {
    return {
      ...meta,
      decoderConfig: {
        ...decoderConfig,
        description: new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength),
      },
    };
  }
  return meta;
}

function safeCloseEncoder(encoder: { state: CodecState; close(): void } | null): void {
  if (!encoder || encoder.state === 'closed') {
    return;
  }
  try {
    encoder.close();
  } catch {
    // Ignore close errors during cleanup
  }
}

function createSilentAudioBuffer(
  totalTimeMs: number,
  sampleRate = DEFAULT_AUDIO_SAMPLE_RATE,
  minSamples = 0,
): AudioBuffer {
  const length = Math.max(
    minSamples,
    Math.ceil((Math.max(0, totalTimeMs) / 1000) * sampleRate),
  );
  const channels = [new Float32Array(length), new Float32Array(length)];
  return {
    sampleRate,
    numberOfChannels: 2,
    length,
    duration: length / sampleRate,
    getChannelData(channel: number): Float32Array {
      const ch = channels[channel];
      if (!ch) throw new RangeError(`Invalid channel index ${channel}`);
      return ch;
    },
  } as unknown as AudioBuffer;
}

function padAudioBufferToMinSamples(buffer: AudioBuffer, minSamples: number): AudioBuffer {
  if (buffer.length >= minSamples) {
    return buffer;
  }
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const padded = new Float32Array(minSamples);
    padded.set(buffer.getChannelData(ch));
    channels.push(padded);
  }
  return {
    sampleRate: buffer.sampleRate,
    numberOfChannels: buffer.numberOfChannels,
    length: minSamples,
    duration: minSamples / buffer.sampleRate,
    getChannelData(channel: number): Float32Array {
      const ch = channels[channel];
      if (!ch) throw new RangeError(`Invalid channel index ${channel}`);
      return ch;
    },
  } as unknown as AudioBuffer;
}

/**
 * Returns `true` when the runtime exposes WebCodecs `VideoEncoder` + `VideoFrame`
 * required for frame-accurate offline MP4 export.
 */
export function isWebCodecsMp4Supported(): boolean {
  return (
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof VideoEncoder.isConfigSupported === 'function'
  );
}

/**
 * Rounds any dimension to a positive even integer `>= 2` as required by H.264 / YUV 4:2:0.
 */
export function normalizeEvenDimension(v: number): number {
  if (!Number.isFinite(v) || v <= 2) {
    return 2;
  }
  return Math.max(2, Math.round(v / 2) * 2);
}

/**
 * Computes aspect-ratio-preserving, H.264-even dimensions capped to `maxShortSide`.
 * Passing `maxShortSide = null` preserves the original dimensions (rounded to even integers).
 * Never upscales if the source short side is already `<= maxShortSide`.
 */
export function computeScaledDimensions(
  srcW: number,
  srcH: number,
  maxShortSide: number | null,
): { width: number; height: number } {
  const safeW = Number.isFinite(srcW) && srcW > 0 ? srcW : 2;
  const safeH = Number.isFinite(srcH) && srcH > 0 ? srcH : 2;

  if (maxShortSide === null || !Number.isFinite(maxShortSide) || maxShortSide <= 0) {
    return {
      width: normalizeEvenDimension(safeW),
      height: normalizeEvenDimension(safeH),
    };
  }

  const shortSide = Math.min(safeW, safeH);
  if (shortSide <= maxShortSide) {
    return {
      width: normalizeEvenDimension(safeW),
      height: normalizeEvenDimension(safeH),
    };
  }

  const scale = maxShortSide / shortSide;
  return {
    width: normalizeEvenDimension(safeW * scale),
    height: normalizeEvenDimension(safeH * scale),
  };
}

/**
 * Probes candidate H.264 (AVC) WebCodecs `VideoEncoderConfig`s in priority order,
 * checking `'prefer-hardware'` before `'no-preference'` for each codec string.
 */
export async function probeH264Codec(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null;
  }

  const normW = normalizeEvenDimension(width);
  const normH = normalizeEvenDimension(height);
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : DEFAULT_FPS;
  const safeBitrate =
    Number.isFinite(bitrate) && bitrate > 0 ? Math.round(bitrate) : DEFAULT_VIDEO_BITRATE;

  for (const codec of H264_CODEC_CANDIDATES) {
    for (const hardwareAcceleration of HW_ACCEL_MODES) {
      const candidate: VideoEncoderConfig = {
        codec,
        width: normW,
        height: normH,
        bitrate: safeBitrate,
        framerate: safeFps,
        hardwareAcceleration,
        avc: { format: 'avc' },
      };

      try {
        const support = await VideoEncoder.isConfigSupported(candidate);
        if (support?.supported) {
          return {
            ...candidate,
            ...(support.config ?? {}),
          };
        }
      } catch {
        // Unsupported profile/level combinations may throw on some browsers; try next candidate.
      }
    }
  }

  return null;
}

/**
 * Probes WebCodecs AAC-LC (`mp4a.40.2`) encoding support for the given audio format.
 */
export async function probeAacCodec(
  sampleRate: number,
  numberOfChannels: number,
  bitrate: number,
): Promise<AudioEncoderConfig | null> {
  if (
    typeof AudioEncoder === 'undefined' ||
    typeof AudioData === 'undefined' ||
    typeof AudioEncoder.isConfigSupported !== 'function'
  ) {
    return null;
  }

  if (
    !Number.isFinite(sampleRate) ||
    sampleRate <= 0 ||
    !Number.isInteger(numberOfChannels) ||
    numberOfChannels <= 0
  ) {
    return null;
  }

  const candidate: AudioEncoderConfig = {
    codec: 'mp4a.40.2',
    sampleRate: Math.round(sampleRate),
    numberOfChannels,
    bitrate:
      Number.isFinite(bitrate) && bitrate > 0 ? Math.round(bitrate) : DEFAULT_AUDIO_BITRATE,
  };

  try {
    const support = await AudioEncoder.isConfigSupported(candidate);
    if (support?.supported) {
      return {
        ...candidate,
        ...(support.config ?? {}),
      };
    }
  } catch {
    // Fall back gracefully when AAC encoding is unavailable.
  }

  return null;
}

/**
 * Performs a deterministic, frame-accurate offline MP4 (H.264 + optional AAC) export
 * using WebCodecs (`VideoEncoder` / `AudioEncoder`) and `mp4-muxer`.
 */
export async function exportProjectToMp4(options: Mp4ExportOptions): Promise<Mp4ExportResult> {
  const { project, canvas, renderer, signal, onProgress } = options;
  const startWallMs = nowMs();

  if (signal?.aborted) {
    throw createAbortError();
  }

  if (!isWebCodecsMp4Supported()) {
    throw new Error(
      'WebCodecs MP4 export is not supported in this browser (VideoEncoder/VideoFrame unavailable).',
    );
  }

  const totalTimeMs = project.scene.totalTime;
  if (!Number.isFinite(totalTimeMs) || totalTimeMs <= 0) {
    throw new Error('Project duration must be greater than 0 ms to export MP4.');
  }

  const outW = normalizeEvenDimension(options.width ?? project.scene.width);
  const outH = normalizeEvenDimension(options.height ?? project.scene.height);
  const rawFps = options.fps ?? project.scene.fps;
  const fps = Number.isFinite(rawFps) && rawFps > 0 ? rawFps : DEFAULT_FPS;
  const fphs = Math.max(1, Math.round(fps * 100));
  const totalFrames = Math.max(1, Math.ceil((totalTimeMs / 1000) * fps));
  const videoBitrate =
    options.videoBitrate !== undefined &&
    Number.isFinite(options.videoBitrate) &&
    options.videoBitrate > 0
      ? Math.round(options.videoBitrate)
      : DEFAULT_VIDEO_BITRATE;
  const tiktokQualityBypass = Boolean(options.tiktokQualityBypass);
  const includeAudio = options.includeAudio !== false || tiktokQualityBypass;
  const audioBitrate =
    options.audioBitrate !== undefined &&
    Number.isFinite(options.audioBitrate) &&
    options.audioBitrate > 0
      ? Math.round(options.audioBitrate)
      : DEFAULT_AUDIO_BITRATE;

  const reportProgress = (progress: Mp4ExportProgress): void => {
    onProgress?.(progress);
  };

  let fatalEncoderError: Error | null = null;
  let rejectEncoderError: ((err: Error) => void) | null = null;
  const encoderErrorPromise = new Promise<never>((_resolve, reject) => {
    rejectEncoderError = reject;
  });
  encoderErrorPromise.catch(() => {});

  const recordEncoderError = (prefix: string, err: unknown): void => {
    if (fatalEncoderError) {
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    fatalEncoderError = new Error(`${prefix}: ${message}`);
    rejectEncoderError?.(fatalEncoderError);
  };

  let abortListener: (() => void) | null = null;
  let rejectAbort: ((err: Error) => void) | null = null;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  abortPromise.catch(() => {});

  if (signal) {
    abortListener = () => {
      rejectAbort?.(createAbortError());
    };
    signal.addEventListener('abort', abortListener, { once: true });
  }

  const checkCancelledOrErrored = (): void => {
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (fatalEncoderError) {
      throw fatalEncoderError;
    }
  };

  let videoEncoder: VideoEncoder | null = null;
  let audioEncoder: AudioEncoder | null = null;

  try {
    reportProgress({
      phase: 'preparing',
      frame: 0,
      totalFrames,
      percent: 0,
      elapsedMs: Math.max(0, Math.round(nowMs() - startWallMs)),
      etaMs: null,
      message: `Probing H.264 encoder for ${outW}×${outH} @ ${fps}fps…`,
    });

    const videoConfig = await Promise.race([
      probeH264Codec(outW, outH, fps, videoBitrate),
      abortPromise,
    ]);
    checkCancelledOrErrored();

    if (!videoConfig) {
      throw new Error(
        `No supported H.264 (AVC) VideoEncoder configuration found for ${outW}×${outH} @ ${fps}fps.`,
      );
    }

    let audioBuffer: AudioBuffer | null = null;
    let audioConfig: AudioEncoderConfig | null = null;

    if (includeAudio && typeof renderer.renderOfflineAudioMix === 'function') {
      reportProgress({
        phase: 'preparing',
        frame: 0,
        totalFrames,
        percent: 0,
        elapsedMs: Math.max(0, Math.round(nowMs() - startWallMs)),
        etaMs: null,
        message: 'Mixing offline audio track…',
      });

      audioBuffer = await Promise.race([
        renderer.renderOfflineAudioMix(totalTimeMs, DEFAULT_AUDIO_SAMPLE_RATE),
        abortPromise,
      ]);
      checkCancelledOrErrored();
    }

    if (tiktokQualityBypass) {
      if (!audioBuffer || audioBuffer.length === 0 || audioBuffer.numberOfChannels === 0) {
        audioBuffer = createSilentAudioBuffer(
          totalTimeMs,
          DEFAULT_AUDIO_SAMPLE_RATE,
          MIN_BYPASS_AUDIO_SAMPLES,
        );
      } else if (audioBuffer.length < MIN_BYPASS_AUDIO_SAMPLES) {
        audioBuffer = padAudioBufferToMinSamples(audioBuffer, MIN_BYPASS_AUDIO_SAMPLES);
      }
    }

    if (audioBuffer && audioBuffer.length > 0 && audioBuffer.numberOfChannels > 0) {
      const audioSampleRate = audioBuffer.sampleRate || DEFAULT_AUDIO_SAMPLE_RATE;
      audioConfig = await Promise.race([
        probeAacCodec(audioSampleRate, audioBuffer.numberOfChannels, audioBitrate),
        abortPromise,
      ]);
      checkCancelledOrErrored();

      if (!audioConfig) {
        if (tiktokQualityBypass) {
          throw new Error(
            'TikTok Quality Compress Bypass requires browser AAC audio encoding support (AudioEncoder mp4a.40.2), which is unavailable in this browser. Disable the bypass option to export video-only MP4.',
          );
        }
        audioBuffer = null;
      }
    } else {
      audioBuffer = null;
    }

    const hasAudio = Boolean(audioBuffer && audioConfig);
    const audioSampleRate = audioBuffer?.sampleRate || DEFAULT_AUDIO_SAMPLE_RATE;

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      fastStart: tiktokQualityBypass ? false : 'in-memory',
      firstTimestampBehavior: 'offset',
      video: {
        codec: 'avc',
        width: outW,
        height: outH,
        ...(Number.isInteger(fps) && fps > 0 ? { frameRate: fps } : {}),
      },
      ...(hasAudio && audioBuffer
        ? {
            audio: {
              codec: 'aac',
              numberOfChannels: audioBuffer.numberOfChannels,
              sampleRate: audioSampleRate,
            },
          }
        : {}),
    });

    const frameDurationUs = Math.max(1, Math.round(1_000_000 / fps));
    const keyFrameInterval = Math.max(1, Math.round(fps));

    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          const normalizedMeta = normalizeVideoChunkMeta(meta);
          if (chunk.duration !== null && Number.isFinite(chunk.duration)) {
            muxer.addVideoChunk(chunk, normalizedMeta);
          } else {
            const data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            muxer.addVideoChunkRaw(
              data,
              chunk.type,
              chunk.timestamp,
              frameDurationUs,
              normalizedMeta,
            );
          }
        } catch (err) {
          recordEncoderError('MP4 video muxing failed', err);
        }
      },
      error: (err) => {
        recordEncoderError('VideoEncoder error', err);
      },
    });
    videoEncoder.configure(videoConfig);

    // Optional reusable 2D scaling canvas when output dimensions differ from WebGL canvas backing store.
    let scaleCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
    let scaleCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
    if (outW !== canvas.width || outH !== canvas.height) {
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const el = document.createElement('canvas');
        el.width = outW;
        el.height = outH;
        scaleCanvas = el;
        scaleCtx = el.getContext('2d');
      } else if (typeof OffscreenCanvas !== 'undefined') {
        const el = new OffscreenCanvas(outW, outH);
        scaleCanvas = el;
        scaleCtx = el.getContext('2d');
      }
      if (!scaleCanvas || !scaleCtx) {
        throw new Error('Failed to create 2D scaling canvas for MP4 export.');
      }
      scaleCtx.imageSmoothingEnabled = true;
      scaleCtx.imageSmoothingQuality = 'high';
    }

    const videoPercentCap = hasAudio ? 85 : 95;
    const videoStartWallMs = nowMs();

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      checkCancelledOrErrored();
      if (videoEncoder.state !== 'configured') {
        await Promise.resolve();
        checkCancelledOrErrored();
        throw new Error(`VideoEncoder entered unexpected state: ${videoEncoder.state}`);
      }

      const timeMs = Math.min(totalTimeMs, timeFromFrameNumber(frameIdx, fphs));
      renderer.renderFrame(timeMs);

      let frameSource: CanvasImageSource = canvas;
      if (scaleCanvas && scaleCtx) {
        scaleCtx.clearRect(0, 0, outW, outH);
        scaleCtx.drawImage(canvas, 0, 0, outW, outH);
        frameSource = scaleCanvas;
      }

      const timestamp = Math.round((frameIdx * 1_000_000) / fps);
      const videoFrame = new VideoFrame(frameSource, {
        timestamp,
        duration: frameDurationUs,
      });

      const keyFrame = frameIdx % keyFrameInterval === 0;
      try {
        videoEncoder.encode(videoFrame, { keyFrame });
      } finally {
        videoFrame.close();
      }

      while (videoEncoder.encodeQueueSize > MAX_VIDEO_QUEUE_SIZE) {
        checkCancelledOrErrored();
        await sleepMs(4);
      }

      const completedFrames = frameIdx + 1;
      const now = nowMs();
      const elapsedMs = Math.max(0, Math.round(now - startWallMs));
      const videoElapsedMs = Math.max(0, now - videoStartWallMs);
      const remainingFrames = totalFrames - completedFrames;
      const etaMs =
        completedFrames > 0
          ? Math.max(0, Math.round((videoElapsedMs / completedFrames) * remainingFrames))
          : null;

      reportProgress({
        phase: 'video',
        frame: completedFrames,
        totalFrames,
        percent: Math.min(videoPercentCap, (completedFrames / totalFrames) * videoPercentCap),
        elapsedMs,
        etaMs,
        message: `Encoding video frame ${completedFrames} / ${totalFrames}`,
      });

      if (completedFrames % UI_YIELD_FRAME_INTERVAL === 0) {
        await sleepMs(0);
      }
    }

    checkCancelledOrErrored();
    await Promise.race([videoEncoder.flush(), encoderErrorPromise, abortPromise]);
    checkCancelledOrErrored();
    safeCloseEncoder(videoEncoder);
    videoEncoder = null;

    if (hasAudio && audioBuffer && audioConfig) {
      const numberOfChannels = audioBuffer.numberOfChannels;
      const totalAudioFrames = audioBuffer.length;
      const channelArrays: Float32Array[] = [];
      for (let ch = 0; ch < numberOfChannels; ch++) {
        channelArrays.push(audioBuffer.getChannelData(ch));
      }

      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          try {
            if (chunk.duration !== null && Number.isFinite(chunk.duration)) {
              muxer.addAudioChunk(chunk, meta);
            } else {
              const data = new Uint8Array(chunk.byteLength);
              chunk.copyTo(data);
              const fallbackDurationUs = Math.round(
                (AUDIO_CHUNK_FRAMES * 1_000_000) / audioSampleRate,
              );
              muxer.addAudioChunkRaw(
                data,
                chunk.type,
                chunk.timestamp,
                fallbackDurationUs,
                meta,
              );
            }
          } catch (err) {
            recordEncoderError('MP4 audio muxing failed', err);
          }
        },
        error: (err) => {
          recordEncoderError('AudioEncoder error', err);
        },
      });
      audioEncoder.configure(audioConfig);

      const audioStartWallMs = nowMs();
      let chunkIdx = 0;

      for (let offset = 0; offset < totalAudioFrames; offset += AUDIO_CHUNK_FRAMES) {
        checkCancelledOrErrored();
        if (audioEncoder.state !== 'configured') {
          await Promise.resolve();
          checkCancelledOrErrored();
          throw new Error(`AudioEncoder entered unexpected state: ${audioEncoder.state}`);
        }

        const chunkFrames = Math.min(AUDIO_CHUNK_FRAMES, totalAudioFrames - offset);
        const planar = new Float32Array(chunkFrames * numberOfChannels);
        for (let ch = 0; ch < numberOfChannels; ch++) {
          const src = channelArrays[ch]!;
          planar.set(src.subarray(offset, offset + chunkFrames), ch * chunkFrames);
        }

        const audioTimestampUs = Math.round((offset * 1_000_000) / audioSampleRate);
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: audioSampleRate,
          numberOfFrames: chunkFrames,
          numberOfChannels,
          timestamp: audioTimestampUs,
          data: planar,
        });

        try {
          audioEncoder.encode(audioData);
        } finally {
          audioData.close();
        }

        while (audioEncoder.encodeQueueSize > MAX_AUDIO_QUEUE_SIZE) {
          checkCancelledOrErrored();
          await sleepMs(2);
        }

        chunkIdx++;
        const processedSamples = offset + chunkFrames;
        const audioFraction = totalAudioFrames > 0 ? processedSamples / totalAudioFrames : 1;
        const now = nowMs();
        const audioElapsedMs = Math.max(0, now - audioStartWallMs);
        const etaMs =
          audioFraction > 0
            ? Math.max(0, Math.round((audioElapsedMs / audioFraction) * (1 - audioFraction)))
            : null;

        reportProgress({
          phase: 'audio',
          frame: totalFrames,
          totalFrames,
          percent: Math.min(95, 85 + audioFraction * 10),
          elapsedMs: Math.max(0, Math.round(now - startWallMs)),
          etaMs,
          message: `Encoding AAC audio (${Math.round(audioFraction * 100)}%)…`,
        });

        if (chunkIdx % UI_YIELD_AUDIO_CHUNK_INTERVAL === 0) {
          await sleepMs(0);
        }
      }

      checkCancelledOrErrored();
      await Promise.race([audioEncoder.flush(), encoderErrorPromise, abortPromise]);
      checkCancelledOrErrored();
      safeCloseEncoder(audioEncoder);
      audioEncoder = null;
    }

    checkCancelledOrErrored();
    reportProgress({
      phase: 'muxing',
      frame: totalFrames,
      totalFrames,
      percent: 96,
      elapsedMs: Math.max(0, Math.round(nowMs() - startWallMs)),
      etaMs: null,
      message: 'Finalizing MP4 container…',
    });

    muxer.finalize();
    let blob = new Blob([target.buffer], { type: 'video/mp4' });
    let tiktokQualityBypassApplied = false;

    if (tiktokQualityBypass) {
      checkCancelledOrErrored();
      reportProgress({
        phase: 'patching',
        frame: totalFrames,
        totalFrames,
        percent: 98,
        elapsedMs: Math.max(0, Math.round(nowMs() - startWallMs)),
        etaMs: null,
        message: 'Applying TikTok Quality Compress Bypass…',
      });

      const patched = await Promise.race([patchMp4(blob), abortPromise]);
      checkCancelledOrErrored();
      blob = patched.blob;
      tiktokQualityBypassApplied = true;
    }

    const elapsedMs = Math.max(0, Math.round(nowMs() - startWallMs));

    reportProgress({
      phase: 'done',
      frame: totalFrames,
      totalFrames,
      percent: 100,
      elapsedMs,
      etaMs: 0,
      message: 'MP4 export complete.',
    });

    return {
      blob,
      width: outW,
      height: outH,
      fps,
      totalFrames,
      hasAudio,
      videoCodec: videoConfig.codec,
      durationMs: totalTimeMs,
      elapsedMs,
      tiktokQualityBypassApplied,
    };
  } finally {
    if (signal && abortListener) {
      signal.removeEventListener('abort', abortListener);
    }
    safeCloseEncoder(videoEncoder);
    safeCloseEncoder(audioEncoder);
  }
}
