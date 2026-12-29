import { readFileSync } from "node:fs";

// The seeded Gain transform's source: a known-good primitive that compiles.
export const GAIN_SOURCE = readFileSync(
  new URL("../../../database/seeds/transform_wasm/gain.rs", import.meta.url),
  "utf8",
);

// 220 Hz sine, mono 16-bit WAV.
export function sineWav(seconds: number): Buffer {
  const rate = 44100;
  const frames = rate * seconds;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + frames * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // channels
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 8000), 44 + i * 2);
  }
  return wav;
}
