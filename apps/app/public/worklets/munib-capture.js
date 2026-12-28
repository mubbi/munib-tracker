class MunibCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input?.[0]?.length) {
      const channels = input.length;
      const frames = input[0].length;
      const out = new Float32Array(frames * channels);
      for (let f = 0; f < frames; f++)
        for (let c = 0; c < channels; c++) out[f * channels + c] = input[c][f];
      this.port.postMessage({ samples: out, channels }, [out.buffer]);
    }
    return true;
  }
}
registerProcessor("munib-capture", MunibCaptureProcessor);
