import { describe, expect, it } from 'vitest';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { buildAudioFrame, patchMp4 } from './mp4QualityBypass';

/** Minimal valid-shaped AVCDecoderConfigurationRecord for mp4-muxer's `avcC` box. */
const FAKE_AVC_DESCRIPTION = new Uint8Array([
  0x01, 0x64, 0x00, 0x33, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x33, 0x01, 0x00, 0x04, 0x68,
  0xee, 0x3c, 0x80,
]);

/** AAC-LC 48kHz stereo AudioSpecificConfig bytes (for `esds` box). */
const FAKE_AAC_48K_STEREO_ASC = new Uint8Array([0x11, 0x90]);

function buildTestMp4(opts: {
  fastStart: false | 'in-memory';
  includeAudio?: boolean;
  audioSampleCount?: number;
  audioSampleSize?: number;
}): Blob {
  const includeAudio = opts.includeAudio !== false;
  const audioSampleCount = opts.audioSampleCount ?? 8;
  const audioSampleSize = opts.audioSampleSize ?? 24;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    fastStart: opts.fastStart,
    firstTimestampBehavior: 'offset',
    video: {
      codec: 'avc',
      width: 720,
      height: 1280,
      frameRate: 30,
    },
    ...(includeAudio
      ? {
          audio: {
            codec: 'aac',
            numberOfChannels: 2,
            sampleRate: 48_000,
          },
        }
      : {}),
  });

  for (let i = 0; i < 6; i++) {
    const isKey = i === 0;
    const videoData = new Uint8Array([
      0x00,
      0x00,
      0x00,
      0x04,
      isKey ? 0x65 : 0x41,
      i,
      0xaa,
      0xbb,
    ]);
    muxer.addVideoChunkRaw(
      videoData,
      isKey ? 'key' : 'delta',
      Math.round((i * 1_000_000) / 30),
      33_333,
      i === 0
        ? {
            decoderConfig: {
              codec: 'avc1.640033',
              description: FAKE_AVC_DESCRIPTION,
            },
          }
        : undefined,
    );
  }

  if (includeAudio) {
    const sampleDurationUs = Math.round((1024 * 1_000_000) / 48_000);
    for (let i = 0; i < audioSampleCount; i++) {
      const audioData = new Uint8Array(audioSampleSize);
      audioData.fill(0x21 + (i & 0x0f));
      muxer.addAudioChunkRaw(
        audioData,
        'key',
        i * sampleDurationUs,
        sampleDurationUs,
        i === 0
          ? {
              decoderConfig: {
                codec: 'mp4a.40.2',
                sampleRate: 48_000,
                numberOfChannels: 2,
                description: FAKE_AAC_48K_STEREO_ASC,
              },
            }
          : undefined,
      );
    }
  }

  muxer.finalize();
  return new Blob([target.buffer], { type: 'video/mp4' });
}

function listTopLevelMp4Boxes(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes: string[] = [];
  let offset = 0;
  while (offset + 8 <= bytes.byteLength) {
    const size = view.getUint32(offset, false);
    let type = '';
    for (let i = 0; i < 4; i++) {
      type += String.fromCharCode(bytes[offset + 4 + i] ?? 0);
    }
    boxes.push(type);
    if (size < 8) break;
    offset += size;
  }
  return boxes;
}

function containsAscii(bytes: Uint8Array, needle: string): boolean {
  const target = new TextEncoder().encode(needle);
  outer: for (let i = 0; i <= bytes.length - target.length; i++) {
    for (let j = 0; j < target.length; j++) {
      if (bytes[i + j] !== target[j]) continue outer;
    }
    return true;
  }
  return false;
}

describe('mp4QualityBypass', () => {
  it('builds a 15-byte ISO/IEC 14496-3 AAC-LC two-LFE PCE frame for 48kHz', () => {
    const frame = buildAudioFrame(3);
    expect(frame).toBeInstanceOf(Uint8Array);
    expect(frame.byteLength).toBe(15);
    // First 3 bits = 5 (ID_PCE = 0b101), followed by 0000 (instance tag) + 01 (AAC-LC)
    expect(frame[0]).toBe(0xa0);
  });

  it('patches an unfragmented mp4-muxer file inline when tail samples >= 15 bytes and is idempotent', async () => {
    const source = buildTestMp4({
      fastStart: false,
      audioSampleCount: 8,
      audioSampleSize: 24,
    });

    const first = await patchMp4(source);
    expect(first.info.status).toBe('patched-inline');
    expect(first.info.sampleRate).toBe(48_000);
    expect(first.info.channels).toBe(2);
    expect(first.blob.type).toBe('video/mp4');

    const bytes = new Uint8Array(await first.blob.arrayBuffer());
    // When moov was already last (fastStart: false), no dead `free` box is created.
    expect(listTopLevelMp4Boxes(bytes)).toEqual(['ftyp', 'mdat', 'moov']);
    // Preserves locked credit metadata in the MP4 comment atom.
    expect(containsAscii(bytes, '@7levia on tiktok')).toBe(true);

    // Re-patching detects the already-patched tail frames.
    const second = await patchMp4(first.blob);
    expect(second.info.status).toBe('already-patched');
  });

  it('appends an extra mdat box when tail audio samples are shorter than 15 bytes', async () => {
    const source = buildTestMp4({
      fastStart: false,
      audioSampleCount: 8,
      audioSampleSize: 6,
    });

    const patched = await patchMp4(source);
    expect(patched.info.status).toBe('patched');

    const bytes = new Uint8Array(await patched.blob.arrayBuffer());
    expect(listTopLevelMp4Boxes(bytes)).toEqual(['ftyp', 'mdat', 'mdat', 'moov']);

    const repatched = await patchMp4(patched.blob);
    expect(repatched.info.status).toBe('already-patched');
  });

  it('also handles fastStart in-memory MP4s where moov precedes mdat', async () => {
    const source = buildTestMp4({
      fastStart: 'in-memory',
      audioSampleCount: 8,
      audioSampleSize: 24,
    });

    const patched = await patchMp4(source);
    expect(patched.info.status).toBe('patched-inline');

    const bytes = new Uint8Array(await patched.blob.arrayBuffer());
    expect(listTopLevelMp4Boxes(bytes)).toEqual(['ftyp', 'free', 'mdat', 'moov']);
  });

  it('rejects video-only MP4s and audio tracks with <= 4 samples', async () => {
    const videoOnly = buildTestMp4({ fastStart: false, includeAudio: false });
    await expect(patchMp4(videoOnly)).rejects.toThrow(/video and audio tracks/i);

    const tooShortAudio = buildTestMp4({ fastStart: false, audioSampleCount: 4 });
    await expect(patchMp4(tooShortAudio)).rejects.toThrow(/more than 4 samples/i);
  });
});
