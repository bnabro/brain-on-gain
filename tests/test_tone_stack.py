"""The Fender tone stack (circuits/tone-stack): the browser's solver against ngspice at the knob
settings the lesson uses, and the stack doing what the lesson says it does."""
import numpy as np
import pytest

from engine import circuit
from engine.sim import run_text
from tests.test_circuit_file import FREQS, browser, db
from tests.test_tubes import sound

STACK = circuit.load("tone-stack")
KNOBS = {  # treble, bass, middle
    "all_5": {"TREBLE": .5, "BASS": .5, "MID": .5},
    "all_10": {"TREBLE": 1, "BASS": 1, "MID": 1},
    "all_0": {"TREBLE": 0, "BASS": 0, "MID": 0},
    "scooped": {"TREBLE": 1, "BASS": 1, "MID": 0},
    "dark": {"TREBLE": 0, "BASS": 1, "MID": .5},
}


def spice_curve(text, tag):
    """ngspice's curve, sampled finely: the stack's notch is too sharp to interpolate across at 20 points a decade."""
    f, v = run_text(text, tag, "ac dec 400 30 16k", ["v(out)"])
    return np.exp(np.interp(np.log(FREQS), np.log(f.real), np.log(abs(v))))


@pytest.mark.parametrize("name", KNOBS)
def test_the_curve_matches_ngspice(name):
    want = spice_curve(circuit.netlist(STACK, KNOBS[name]), f"stack_{name}")
    got = browser({"doc": circuit.for_browser(STACK), "settings": KNOBS[name], "freqs": list(FREQS)})["gain"]
    assert np.max(abs(db(got) - db(want))) < .05


def test_it_sounds_like_ngspice():
    error, peak = sound(STACK, 1, "stack_sound")
    assert error < .02


def curve(knobs):
    got = browser({"doc": circuit.for_browser(STACK), "settings": knobs, "freqs": list(FREQS)})["gain"]
    return lambda f: float(np.interp(np.log(f), np.log(FREQS), db(np.array(got))))


def test_the_knobs_do_what_the_lesson_says():
    five = curve(KNOBS["all_5"])
    assert five(1000) < five(100) - 3 and five(1000) < five(4000) - 3  # the famous scoop in the middle
    up = lambda knob, f: curve({**KNOBS["all_5"], knob: 1})(f) - five(f)
    assert up("TREBLE", 4000) > 10 and up("TREBLE", 1000) > 10  # more treble, and it fills in the scoop
    assert -3 < up("TREBLE", 80) < -1  # but it's a blend: the bass drops a little
    assert up("BASS", 80) > 5 and abs(up("BASS", 4000)) < 1
    assert up("MID", 1000) > 5 and up("MID", 80) > 2 and up("MID", 4000) > 2  # the mid knob lifts everything
    assert curve(KNOBS["all_0"])(1000) < five(1000) - 40  # all three at 0: almost nothing gets through
