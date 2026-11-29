const TARGET_RATE = 16000;
const CHUNK_SAMPLES = TARGET_RATE / 10;

class PracticePcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.pcm = new DataView(new ArrayBuffer(CHUNK_SAMPLES * 2));
    this.samples = 0;
    this.energy = 0;
    this.frameUnits = 0;
    this.weightedFrame = 0;
  }

  append(sample) {
    const clamped = Math.min(1, Math.max(-1, sample));
    const int16 = Math.round(clamped * (clamped < 0 ? 32768 : 32767));
    this.pcm.setInt16(this.samples * 2, int16, true);
    this.samples += 1;
    this.energy += clamped * clamped;
    if (this.samples === CHUNK_SAMPLES) {
      const pcm = this.pcm.buffer;
      const level = Math.sqrt(this.energy / CHUNK_SAMPLES);
      this.port.postMessage({ pcm, level }, [pcm]);
      this.pcm = new DataView(new ArrayBuffer(CHUNK_SAMPLES * 2));
      this.samples = 0;
      this.energy = 0;
    }
  }

  process(inputs, outputs) {
    const input = inputs[0]?.[0];
    const length = input?.length ?? outputs[0]?.[0]?.length ?? 0;
    for (let index = 0; index < length; index += 1) {
      const sample = input?.[index] ?? 0;
      let remaining = TARGET_RATE;
      // Average each output sample over its source period and carry fractions across blocks.
      while (remaining > 0) {
        const weight = Math.min(remaining, sampleRate - this.frameUnits);
        this.weightedFrame += sample * weight;
        this.frameUnits += weight;
        remaining -= weight;
        if (this.frameUnits === sampleRate) {
          this.append(this.weightedFrame / sampleRate);
          this.frameUnits = 0;
          this.weightedFrame = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("practice-pcm", PracticePcmProcessor);
