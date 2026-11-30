class StreamdiscPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // 48kHz stereo ring buffer (~200ms capacity = 9600 frames)
    this.capacityFrames = 9600;
    this.leftBuf = new Float32Array(this.capacityFrames);
    this.rightBuf = new Float32Array(this.capacityFrames);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.availableFrames = 0;
    this.maxBufferedFrames = 4800; // ~100ms cap to prevent latency drift
    this.meterCounter = 0;
    this.meterPeak = 0;

    this.port.onmessage = (ev) => {
      const data = ev.data;
      if (data === 'reset') {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.availableFrames = 0;
        this.meterPeak = 0;
        return;
      }
      if (!(data instanceof ArrayBuffer)) return;

      const sampleCount = data.byteLength >> 1; // Int16 samples
      const frameCount = sampleCount >> 1; // Stereo frames (L + R)
      if (frameCount <= 0) return;

      const int16 = new Int16Array(data, 0, frameCount * 2);
      const scale = 1 / 32768;

      // If buffer is getting too far behind (>100ms), drop oldest frames to stay low-latency
      if (this.availableFrames + frameCount > this.maxBufferedFrames) {
        const drop = this.availableFrames + frameCount - 1440; // trim back to ~30ms
        if (drop > 0) {
          const actualDrop = Math.min(drop, this.availableFrames);
          this.readIdx = (this.readIdx + actualDrop) % this.capacityFrames;
          this.availableFrames -= actualDrop;
        }
      }

      for (let i = 0; i < frameCount; i++) {
        if (this.availableFrames >= this.capacityFrames) {
          this.readIdx = (this.readIdx + 1) % this.capacityFrames;
          this.availableFrames--;
        }
        this.leftBuf[this.writeIdx] = int16[i * 2] * scale;
        this.rightBuf[this.writeIdx] = int16[i * 2 + 1] * scale;
        this.writeIdx = (this.writeIdx + 1) % this.capacityFrames;
        this.availableFrames++;
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const blockLen = outL.length;

    let blockPeak = 0;
    for (let i = 0; i < blockLen; i++) {
      if (this.availableFrames > 0) {
        const l = this.leftBuf[this.readIdx];
        const r = this.rightBuf[this.readIdx];
        this.readIdx = (this.readIdx + 1) % this.capacityFrames;
        this.availableFrames--;
        outL[i] = l;
        if (outR) outR[i] = r;
        const mag = Math.max(Math.abs(l), Math.abs(r));
        if (mag > blockPeak) blockPeak = mag;
      } else {
        outL[i] = 0;
        if (outR) outR[i] = 0;
      }
    }

    if (blockPeak > this.meterPeak) this.meterPeak = blockPeak;
    this.meterCounter += blockLen;
    if (this.meterCounter >= 2400) {
      // Every ~50ms at 48kHz
      this.port.postMessage({ level: this.meterPeak });
      this.meterCounter = 0;
      this.meterPeak = 0;
    }

    return true;
  }
}

registerProcessor('streamdisc-pcm-processor', StreamdiscPcmProcessor);
