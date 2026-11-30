import { concatPcm, hush, tone } from "@/test-support/tasbeeh-voice";

import { createPauseCounter } from "./pause-count";

function run(pcm: Float32Array, mute?: (c: ReturnType<typeof createPauseCounter>) => void) {
  const onHit = jest.fn();
  const counter = createPauseCounter({ onHit });
  mute?.(counter);
  for (let i = 0; i < pcm.length; i += 1600) counter.feed(pcm.subarray(i, i + 1600));
  void counter.finish();
  return onHit;
}

describe("pause count (D24 fallback)", () => {
  it("counts each separate spoken burst once", () => {
    const burst = () => concatPcm(tone(700), hush(800));
    expect(run(concatPcm(hush(500), burst(), burst(), burst()))).toHaveBeenCalledTimes(3);
  });

  it("ignores clicks and coughs shorter than a phrase", () => {
    expect(run(concatPcm(hush(500), tone(80), hush(800)))).not.toHaveBeenCalled();
  });

  it("never counts silence", () => {
    expect(run(hush(5000))).not.toHaveBeenCalled();
  });

  it("ignores speech during a screen-reader announcement", () => {
    const onHit = run(concatPcm(tone(700), hush(800)), (c) => c.mute(5000));
    expect(onHit).not.toHaveBeenCalled();
  });
});

describe("pause count lifecycle", () => {
  const burst = () => concatPcm(hush(500), tone(700), hush(800));
  const feedAll = (counter: ReturnType<typeof createPauseCounter>, pcm: Float32Array) => {
    for (let i = 0; i < pcm.length; i += 1600) counter.feed(pcm.subarray(i, i + 1600));
  };

  it("reports audio time and ignores audio fed after dispose", async () => {
    const onHit = jest.fn();
    const onSpeech = jest.fn();
    const counter = createPauseCounter({ onHit, onSpeech });
    feedAll(counter, hush(1000));
    expect(counter.audioMs).toBe(1000);
    counter.dispose();
    feedAll(counter, burst());
    await counter.finish();
    expect(counter.audioMs).toBe(1000);
    expect(onSpeech).not.toHaveBeenCalled();
    expect(onHit).not.toHaveBeenCalled();
  });

  it("does not flush an open burst on finish after dispose", async () => {
    const onHit = jest.fn();
    const counter = createPauseCounter({ onHit, minSegmentMs: 0 });
    feedAll(counter, concatPcm(hush(500), tone(1500)));
    counter.dispose();
    await counter.finish();
    expect(onHit).not.toHaveBeenCalled();
  });

  it("flushes an open burst on finish while live", async () => {
    const onHit = jest.fn();
    const counter = createPauseCounter({ onHit });
    feedAll(counter, concatPcm(hush(500), tone(1500)));
    await counter.finish();
    expect(onHit).toHaveBeenCalledTimes(1);
  });

  it("drops the burst when the speech-end handler disposes the counter", () => {
    const onHit = jest.fn();
    let counter: ReturnType<typeof createPauseCounter> | null = null;
    counter = createPauseCounter({
      onHit,
      onSpeech: (speaking) => {
        if (!speaking) counter?.dispose();
      },
    });
    feedAll(counter, burst());
    expect(onHit).not.toHaveBeenCalled();
  });
});
