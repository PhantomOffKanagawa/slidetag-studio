"""Render the original note score as a quiet, mono WAV. No radio or flash access."""
from pathlib import Path
import json
import math
import struct
import wave

folder = Path(__file__).resolve().parents[1] / "docs" / "firmware"
score = json.loads((folder / "beep-score.json").read_text())
rate = 48000
frames = bytearray()
for note in score["notes"]:
    count = note["on_ms"] * rate // 1000
    for i in range(count):
        phase = 2 * math.pi * note["frequency_hz"] * i / rate
        envelope = min(1, i / 120, (count - i - 1) / 120)
        sample = math.sin(phase) + 0.16 * math.sin(3 * phase)
        frames.extend(struct.pack("<h", round(3200 * envelope * sample)))
    frames.extend(bytes(2 * note["gap_ms"] * rate // 1000))
assert len(frames) == score["duration_ms"] * rate * 2 // 1000
with wave.open(str(folder / "lantern.wav"), "wb") as out:
    out.setparams((1, 2, rate, 0, "NONE", "NONE"))
    out.writeframes(frames)
