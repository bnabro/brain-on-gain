"""Quality gate: does the circuit still behave, and does it still sound the same?"""
import numpy as np
import pytest
from scipy.integrate import solve_ivp
from engine.render import RATE, lesson, render
from engine.sim import ROOT, run

CIRCUIT = "tube-screamer"
SWAPS = [s for s in lesson(CIRCUIT)["swaps"] if not s.get("bypass")]
REFERENCE = ROOT / "tests" / "reference.npz"
CLIP_SECONDS = .8
TOLERANCE = .01  # 1% rms


def excerpt(swap):
    return render(CIRCUIT, swap, "lead", CLIP_SECONDS)[1].astype("f4")


@pytest.mark.parametrize("params,cap", [({}, 47e-9), ({"CG": "220n"}, 220e-9)])
def test_gain_matches_formula(params, cap):
    f, stage = run(CIRCUIT, f"ac_{cap}", "Vin in 0 DC 0 AC 1", "ac dec 200 60 5k", ["v(o1)"], params=params)
    s = 2j * np.pi * f.real
    theory = 1 + 1 / (1 / 301e3 + s * 51e-12) / (4700 + 1 / (s * cap))
    assert np.max(abs(20 * np.log10(abs(stage) / abs(theory)))) < 1


def test_clipping_matches_independent_solver():
    amp, freq, length = .1, 440, .05
    t, out, inv = run(CIRCUIT, "sine", f"Vin in 0 SIN(0 {amp} {freq})", f"tran 1u {length} 0 1u", ["v(o1)", "v(n1)"])
    lead = np.arctan(1 / (2 * np.pi * freq * 1e-6 * 1e4)) / (2 * np.pi * freq)  # input capacitor phase shift

    def stage(now, y):
        i = (amp * np.sin(2 * np.pi * freq * (now + lead)) - y[0]) / 4700
        return [i / 47e-9, (i - y[1] / 301e3 - 2 * 2.52e-9 * np.sinh(y[1] / (1.752 * .02585))) / 59e-12]

    grid = np.linspace(.03, length, 20000)
    other = solve_ivp(stage, (0, length), [0, 0], method="LSODA", rtol=1e-7, atol=1e-9, max_step=2e-6, t_eval=grid).y[1]
    assert np.std(np.interp(grid, t, out - inv) - other) / np.std(other) < .02


@pytest.mark.parametrize("swap", SWAPS, ids=lambda s: s["id"])
def test_sound_has_not_changed(swap):
    want, got = np.load(REFERENCE)[swap["id"]], excerpt(swap)
    skip = int(.05 * RATE)  # ignore the power-up transient
    error = np.std(got[skip:] - want[skip:]) / np.std(want[skip:])
    assert error < TOLERANCE, f"{swap['id']} moved {error:.1%}. If intended, run: python3 -m tests.update_reference"
