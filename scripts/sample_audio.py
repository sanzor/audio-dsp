#!/usr/bin/env python3
"""Original sample music for local development, synthesized from code.

No recordings and no third-party material: every note comes from the tables
below, so the repo carries neither audio files nor licences. Output is the
same on every run.

- `song_wav(name)`: a full stereo mix, used for the seeded tracks.
- `stem_wav(song, stem)`: one looping part, used for the seeded sources.
- `python3 scripts/sample_audio.py`: writes everything to `samples/`
  (gitignored), to try uploads in the app.

Standard library only, so it also runs in CI.
"""
import io
import math
import random
import sys
import wave
from array import array
from functools import lru_cache
from pathlib import Path

RATE = 44100
STEPS_PER_BAR = 16
BARS_PER_LOOP = 4

# Chords are MIDI notes, one chord per bar. Patterns are 16 steps per bar.
# Sections list which stems play in each pass of the 4-bar loop.
SONGS = {
    "night-drive": {
        "bpm": 112,
        "chords": [(57, 60, 64), (53, 57, 60), (60, 64, 67), (55, 59, 62)],
        "kick": "x...x...x...x...",
        "snare": "....x.......x...",
        "hat": "..x...x...x...x.",
        "bass": "x.x.x.x.x.x.x.x.",
        "lead": [(0, 76), (3, 74), (6, 72), (10, 69)],
        "sections": [("chords", "bass"), ("drums", "bass", "chords"), ("drums", "bass", "chords", "lead")],
    },
    "slow-tide": {
        "bpm": 76,
        "chords": [(50, 57, 65), (46, 53, 62), (53, 60, 69), (48, 55, 64)],
        "kick": "x.........x.....",
        "snare": "........x.......",
        "hat": "x...x...x...x...",
        "bass": "x.......x.......",
        "lead": [(0, 74), (6, 77), (12, 72)],
        "sections": [("chords", "lead"), ("drums", "bass", "chords", "lead")],
    },
    "broken-clock": {
        "bpm": 132,
        "chords": [(52, 55, 59), (52, 55, 60), (50, 54, 57), (47, 54, 59)],
        "kick": "x..x..x...x..x..",
        "snare": "....x..x.x..x...",
        "hat": "x.xxx.xxx.xxx.xx",
        "bass": "x..x..x...x..x..",
        "lead": [(0, 83), (2, 79), (5, 76), (8, 78), (11, 71)],
        "sections": [
            ("drums",),
            ("drums", "bass"),
            ("drums", "bass", "lead"),
            ("drums", "bass", "chords", "lead"),
        ],
    },
}

# (left, right) level of each stem in the mix.
PAN = {"drums": (0.9, 0.9), "bass": (0.8, 0.8), "chords": (0.75, 0.45), "lead": (0.35, 0.6)}


def _frequency(midi: int) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


def _envelope(index: int, count: int, attack: float, decay: float) -> float:
    t = index / RATE
    release = min(1.0, (count - index) / (0.01 * RATE))
    return min(1.0, t / attack) * math.exp(-t * decay) * release


@lru_cache(maxsize=None)
def _tone(midi: int, seconds: float, harmonics: tuple[float, ...], attack: float, decay: float) -> array:
    step = 2 * math.pi * _frequency(midi) / RATE
    count = int(seconds * RATE)
    return array(
        "f",
        (
            _envelope(i, count, attack, decay)
            * sum(level * math.sin(step * (n + 1) * i) for n, level in enumerate(harmonics))
            for i in range(count)
        ),
    )


@lru_cache(maxsize=None)
def _drum(kind: str) -> array:
    noise = random.Random(kind)
    if kind == "kick":
        count = int(0.28 * RATE)
        # Pitch falls from about 150 Hz to 48 Hz.
        return array(
            "f",
            (
                0.9
                * _envelope(i, count, 0.001, 14)
                * math.sin(2 * math.pi * (48 * i / RATE + 3.4 * (1 - math.exp(-30 * i / RATE))))
                for i in range(count)
            ),
        )
    if kind == "snare":
        count = int(0.18 * RATE)
        return array(
            "f",
            (
                _envelope(i, count, 0.001, 24)
                * (0.35 * noise.uniform(-1, 1) + 0.25 * math.sin(2 * math.pi * 185 * i / RATE))
                for i in range(count)
            ),
        )
    count = int(0.05 * RATE)
    samples = array("f")
    previous = 0.0
    for i in range(count):
        value = noise.uniform(-1, 1)
        samples.append(0.12 * _envelope(i, count, 0.001, 70) * (value - previous))
        previous = value
    return samples


def _add(target: array, source: array, start: int) -> None:
    # Wraps, so notes ringing past the end continue at the start of the loop.
    size = len(target)
    for i, sample in enumerate(source):
        target[(start + i) % size] += sample


@lru_cache(maxsize=None)
def _stem(song_name: str, stem: str) -> array:
    song = SONGS[song_name]
    step = 60 / song["bpm"] / 4 * RATE
    loop = array("f", bytes(4 * int(step * STEPS_PER_BAR * BARS_PER_LOOP)))
    bar_seconds = step * STEPS_PER_BAR / RATE

    for bar, chord in enumerate(song["chords"]):
        first = bar * STEPS_PER_BAR
        if stem == "drums":
            for kind in ("kick", "snare", "hat"):
                for s, mark in enumerate(song[kind]):
                    if mark == "x":
                        _add(loop, _drum(kind), int((first + s) * step))
        elif stem == "bass":
            note = _tone(chord[0] - 24, 1.8 * step / RATE, (0.5, 0.25, 0.12, 0.06), 0.005, 5)
            for s, mark in enumerate(song["bass"]):
                if mark == "x":
                    _add(loop, note, int((first + s) * step))
        elif stem == "chords":
            for midi in chord:
                _add(loop, _tone(midi, bar_seconds, (0.16, 0.05, 0.03), 0.08, 0.7), int(first * step))
        elif stem == "lead":
            for s, midi in song["lead"]:
                _add(loop, _tone(midi, 0.6, (0.22, 0.0, 0.07, 0.0, 0.03), 0.01, 5), int((first + s) * step))
        else:
            raise ValueError(f"unknown stem: {stem}")
    return loop


def _wav(channels: list[list[float]]) -> bytes:
    peak = max(max(abs(sample) for sample in channel) for channel in channels) or 1.0
    scale = 0.8 * 32767 / peak
    pcm = array("h", bytes(2 * len(channels) * len(channels[0])))
    for c, channel in enumerate(channels):
        pcm[c :: len(channels)] = array("h", (int(sample * scale) for sample in channel))
    if sys.byteorder == "big":
        pcm.byteswap()

    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav_file:
        wav_file.setnchannels(len(channels))
        wav_file.setsampwidth(2)
        wav_file.setframerate(RATE)
        wav_file.writeframes(pcm.tobytes())
    return buffer.getvalue()


def song_wav(song_name: str) -> bytes:
    left: list[float] = []
    right: list[float] = []
    for stems in SONGS[song_name]["sections"]:
        parts = [(_stem(song_name, stem), *PAN[stem]) for stem in stems]
        for frame in zip(*(samples for samples, _, _ in parts)):
            left.append(sum(sample * part[1] for sample, part in zip(frame, parts)))
            right.append(sum(sample * part[2] for sample, part in zip(frame, parts)))
    return _wav([left, right])


def stem_wav(song_name: str, stem: str) -> bytes:
    return _wav([list(_stem(song_name, stem))])


def wav_seconds(wav_bytes: bytes) -> float:
    with wave.open(io.BytesIO(wav_bytes)) as wav_file:
        return wav_file.getnframes() / wav_file.getframerate()


def main() -> None:
    target = Path(__file__).resolve().parent.parent / "samples"
    target.mkdir(exist_ok=True)
    files = {f"{song}.wav": song_wav(song) for song in SONGS}
    files |= {f"{song}-{stem}.wav": stem_wav(song, stem) for song in SONGS for stem in PAN}
    for name, data in files.items():
        (target / name).write_bytes(data)
        print(f"samples/{name}: {wav_seconds(data):.1f} s")


if __name__ == "__main__":
    main()
