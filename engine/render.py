"""Play a dry guitar sample through a circuit."""
import json
import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly
from .sim import CIRCUITS, ROOT, WORK, run

RATE = 48000      # output sample rate
OVER = 4          # simulate at 4x to keep distortion products from folding back
INPUT_PEAK = 0.3  # guitar level in volts: an assumption, hotter pickups would be higher


def lesson(circuit):
    return json.loads((CIRCUITS / circuit / "lesson.json").read_text())


def dry(riff):
    rate, x = wavfile.read(ROOT / "samples" / f"{riff}.wav")
    x = x / 32768
    if rate != RATE:
        x = resample_poly(x, RATE // 100, rate // 100)
    return x / abs(x).max() * INPUT_PEAK


def render(circuit, swap, riff, seconds=None):
    """Return (clipping stage, pedal output) in volts at RATE."""
    x = dry(riff)
    if seconds:
        x = x[: int(seconds * RATE)]
    if swap.get("bypass"):
        return x, x
    tag = f"{circuit}_{riff}_{swap['id']}_{len(x)}"
    WORK.mkdir(exist_ok=True)
    sim_rate = RATE * OVER
    up = resample_poly(x, OVER, 1)
    table = WORK / f"{tag}.txt"
    np.savetxt(table, np.c_[np.arange(len(up)) / sim_rate, up], fmt="%.8g")
    source = (f'Af %v([in]) fs\n.model fs filesource (file="{table}" amploffset=[0] amplscale=[1] '
              "timeoffset=0 timescale=1 timerelative=false amplstep=false)")
    step = 1 / sim_rate
    t, clip, out = run(circuit, tag, source,
                       f"save v(o1) v(out)\ntran {step:.9g} {len(x) / RATE:.9g} 0 {step:.9g}",
                       ["v(o1)", "v(out)"], swap.get("diodes", "CLIP_SI"), swap.get("params"))
    table.unlink()
    grid = np.arange(len(up)) / sim_rate
    return tuple(resample_poly(np.interp(grid, t, v), 1, OVER) for v in (clip - 4.5, out))
