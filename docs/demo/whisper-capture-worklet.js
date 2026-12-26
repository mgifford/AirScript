/** Sends microphone samples to the page in blocks of about 100 ms. */
class AirScriptCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(Math.round(sampleRate / 10));
    this.length = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) {
      return true;
    }

    for (const sample of channel) {
      this.buffer[this.length] = sample;
      this.length += 1;
      if (this.length === this.buffer.length) {
        this.port.postMessage(this.buffer);
        this.length = 0;
      }
    }
    return true;
  }
}

registerProcessor('airscript-capture', AirScriptCapture);
