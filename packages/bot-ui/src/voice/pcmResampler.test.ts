// T3's PcmResampler (the copy beside this file) turns the microphone's rate into the 16 kHz the
// server's speech models take. These pin what transcription relies on.
import { describe, expect, it } from "vite-plus/test";

import { PcmResampler } from "./pcmResampler";

const tone = (frequency: number, rate: number, seconds: number, amplitude = 0.5) =>
  Float32Array.from({ length: Math.round(rate * seconds) }, (_, index) => amplitude * Math.sin((2 * Math.PI * frequency * index) / rate));

const rms = (samples: Float32Array, skip = 0) => {
  let energy = 0;
  for (let index = skip; index < samples.length; index += 1) energy += samples[index]! ** 2;
  return Math.sqrt(energy / Math.max(1, samples.length - skip));
};

/** Zero crossings per second: a tone's frequency, twice. */
const crossingsPerSecond = (samples: Float32Array, rate: number, skip = 0) => {
  let crossings = 0;
  for (let index = skip + 1; index < samples.length; index += 1) if (samples[index - 1]! < 0 !== samples[index]! < 0) crossings += 1;
  return crossings / ((samples.length - skip) / rate);
};

describe("PcmResampler", () => {
  it("turns a second at 48 kHz into a second at 16 kHz, keeping a speech tone's pitch and loudness", () => {
    const input = tone(440, 48_000, 1);
    const output = new PcmResampler(48_000).push(input);
    expect(output.length).toBe(16_000);
    // The filter's first 63 taps are its warm-up: skip them, then pitch and level are the input's.
    expect(Math.abs(crossingsPerSecond(output, 16_000, 63) - 880)).toBeLessThan(5);
    expect(rms(output, 63)).toBeCloseTo(rms(input), 2);
  });

  it("removes what 16 kHz can't hold instead of folding it into the speech band", () => {
    // 12 kHz is above the 8 kHz limit: unfiltered it would alias to a loud 4 kHz tone.
    const output = new PcmResampler(48_000).push(tone(12_000, 48_000, 0.5));
    expect(rms(output, 63)).toBeLessThan(0.01);
  });

  it("gives the same samples whether the audio comes in one block or in the worklet's 128-sample blocks", () => {
    const input = tone(300, 44_100, 0.25);
    const whole = new PcmResampler(44_100).push(input);
    const chunked = new PcmResampler(44_100);
    const parts: Array<number> = [];
    for (let start = 0; start < input.length; start += 128) parts.push(...chunked.push(input.subarray(start, start + 128)));
    expect(parts.length).toBe(whole.length);
    expect(Math.max(...parts.map((value, index) => Math.abs(value - whole[index]!)))).toBeLessThan(1e-6);
  });

  it("flushes the filter's tail at the end, so the last words aren't cut", () => {
    const resampler = new PcmResampler(48_000);
    const body = resampler.push(tone(440, 48_000, 0.1));
    const tail = resampler.flush();
    expect(body.length + tail.length).toBeGreaterThan(1_600);
    expect(tail.length).toBeGreaterThan(0);
  });

  it("passes 16 kHz through untouched and refuses a rate below it", () => {
    const input = tone(440, 16_000, 0.05);
    const passed = new PcmResampler(16_000);
    expect([...passed.push(input)]).toEqual([...input].map((value) => Math.fround(value)));
    expect(passed.flush().length).toBe(0);
    expect(() => new PcmResampler(8_000)).toThrow(/at least 16 kHz/);
  });
});
