export interface RecorderChunk {
  pcm16Base64: string;
  sampleRateHz: number;
}

export interface PlaybackChunk {
  data: string;
  mimeType?: string;
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function float32ToPcm16Base64(input: Float32Array): string {
  const pcm16 = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const value = Math.max(-1, Math.min(1, input[i]));
    pcm16[i] = value < 0 ? value * 32768 : value * 32767;
  }
  return bytesToBase64(new Uint8Array(pcm16.buffer));
}

function parseSampleRate(mimeType: string | undefined, fallback: number): number {
  if (!mimeType) {
    return fallback;
  }

  const match = /rate=(\d+)/i.exec(mimeType);
  if (!match) {
    return fallback;
  }

  const rate = Number(match[1]);
  if (!Number.isFinite(rate) || rate <= 0) {
    return fallback;
  }

  return Math.floor(rate);
}

export class PushToTalkRecorder {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private processing = false;
  private active = false;

  private readonly onChunk: (chunk: RecorderChunk) => void;

  constructor(onChunk: (chunk: RecorderChunk) => void) {
    this.onChunk = onChunk;
  }

  async start(): Promise<void> {
    await this.ensureReady();
    if (!this.context || !this.processor) {
      return;
    }

    if (this.context.state === 'suspended') {
      await this.context.resume();
    }

    if (!this.processing) {
      this.processor.connect(this.context.destination);
      this.processing = true;
    }

    this.active = true;
  }

  stop(): void {
    this.active = false;
    if (this.processor && this.processing) {
      this.processor.disconnect();
      this.processing = false;
    }
  }

  async destroy(): Promise<void> {
    this.stop();

    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }

    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor = null;
    }

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }

    if (this.context) {
      await this.context.close();
      this.context = null;
    }
  }

  private async ensureReady(): Promise<void> {
    if (this.context && this.processor) {
      return;
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });

    this.context = new AudioContext();
    this.source = this.context.createMediaStreamSource(this.stream);
    this.processor = this.context.createScriptProcessor(2048, 1, 1);

    this.processor.onaudioprocess = (event) => {
      if (!this.active || !this.context) {
        return;
      }
      const input = event.inputBuffer.getChannelData(0);
      const pcm16Base64 = float32ToPcm16Base64(input);
      this.onChunk({
        pcm16Base64,
        sampleRateHz: this.context.sampleRate,
      });
    };

    this.source.connect(this.processor);
  }
}

export class AudioPlayer {
  private readonly context: AudioContext;
  private nextStartTime = 0;

  constructor() {
    this.context = new AudioContext();
  }

  async playChunk(chunk: PlaybackChunk): Promise<void> {
    const buffer = await this.decodeChunk(chunk);
    if (!buffer) {
      return;
    }

    if (this.context.state === 'suspended') {
      await this.context.resume();
    }

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);

    const startTime = Math.max(this.context.currentTime + 0.01, this.nextStartTime);
    source.start(startTime);
    this.nextStartTime = startTime + buffer.duration;
  }

  reset(): void {
    this.nextStartTime = this.context.currentTime;
  }

  async close(): Promise<void> {
    await this.context.close();
  }

  private async decodeChunk(chunk: PlaybackChunk): Promise<AudioBuffer | null> {
    const mimeType = (chunk.mimeType ?? '').toLowerCase();

    if (mimeType.includes('audio/pcm') || mimeType.includes('audio/l16')) {
      return this.decodePcm16Chunk(chunk.data, parseSampleRate(mimeType, 24000));
    }

    return this.decodeEncodedChunk(chunk.data);
  }

  private decodePcm16Chunk(base64Data: string, sampleRateHz: number): AudioBuffer {
    const bytes = base64ToBytes(base64Data);
    const sampleCount = Math.floor(bytes.length / 2);
    const audioBuffer = this.context.createBuffer(1, sampleCount, sampleRateHz);
    const channel = audioBuffer.getChannelData(0);

    for (let i = 0; i < sampleCount; i += 1) {
      const lo = bytes[i * 2];
      const hi = bytes[i * 2 + 1];
      let value = (hi << 8) | lo;
      if (value >= 0x8000) {
        value -= 0x10000;
      }
      channel[i] = value / 32768;
    }

    return audioBuffer;
  }

  private async decodeEncodedChunk(base64Data: string): Promise<AudioBuffer | null> {
    try {
      const bytes = base64ToBytes(base64Data);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return await this.context.decodeAudioData(copy.buffer);
    } catch {
      return null;
    }
  }
}
