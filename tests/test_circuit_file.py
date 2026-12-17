"""circuit.yaml is the one description of a circuit. These check that it means what it says:
it matches the pedal it was taken from, ngspice and the browser agree on it, and mistakes
in it are caught with a clear message."""
import copy
import json
import subprocess

import numpy as np
import pytest
from scipy.signal import resample_poly

from engine import circuit
from engine.render import OVER, RATE, render
from engine.sim import CIRCUITS, ROOT, WORK, run_text

TONE = circuit.load("ts-tone")
POSITIONS = (0, .1, .25, .5, .75, .9, 1)
FREQS = np.geomspace(30, 16000, 50)


def browser(job):
    done = subprocess.run(["node", str(ROOT / "tests" / "circuit.js")], input=json.dumps(job),
                          text=True, capture_output=True, check=True)
    return json.loads(done.stdout)


def spice_curve(text, tag):
    f, v = run_text(text, tag, "ac dec 20 30 16k", ["v(out)"])
    return np.interp(FREQS, f.real, abs(v))


def db(x):
    return 20 * np.log10(np.asarray(x))


@pytest.mark.parametrize("position", POSITIONS)
def test_file_matches_the_original_pedal(position):
    """The tone section exactly as it appears in tube-screamer/stage.cir, which the site already uses."""
    turn = 1 - position  # stage.cir measures the knob from the other end
    original = f"""* tone section copied from tube-screamer/stage.cir
.include {CIRCUITS / 'parts.lib'}
Vcc vcc 0 9
Vref vref 0 4.5
Vin o1 vref DC 0 AC 1
R7  o1 p2 1k
C5  p2 0 220n
R8  p2 vref 10k
Rt1 p2 w {{20k*(1-{turn})+1}}
Rt2 w n2 {{20k*{turn}+1}}
R9  w w2 220
C6  w2 0 220n
X2  p2 n2 vcc o2 OPAMP4558
R11 o2 n2 1k
C7  o2 out 1u
Rv  out 0 100k
"""
    want = spice_curve(original, f"tone_original_{position}")
    got = spice_curve(circuit.netlist(TONE, {"TONE": position}), f"tone_file_{position}")
    assert np.max(abs(db(got) - db(want))) < .05


@pytest.mark.parametrize("position", POSITIONS)
def test_browser_curve_matches_ngspice(position):
    want = spice_curve(circuit.netlist(TONE, {"TONE": position}), f"tone_curve_{position}")
    got = browser({"doc": circuit.for_browser(TONE), "settings": {"TONE": position}, "freqs": list(FREQS)})["gain"]
    assert np.max(abs(db(got) - db(want))) < .05


DESIGNS = {  # changes the Design step allows
    "small_track": {"TONE": .3, "TONE.track": 2000},
    "big_drain": {"TONE": .9, "R9": 2200, "C6": 47e-9},
    "everything": {"TONE": .7, "TONE.track": 50e3, "R7": 4700, "C5": 47e-9, "R9": 100, "C6": 1e-6, "R11": 10e3},
}


@pytest.mark.parametrize("name", DESIGNS)
def test_browser_curve_matches_ngspice_for_new_designs(name):
    want = spice_curve(circuit.netlist(TONE, DESIGNS[name]), f"tone_design_{name}")
    got = browser({"doc": circuit.for_browser(TONE), "settings": DESIGNS[name], "freqs": list(FREQS)})["gain"]
    assert np.max(abs(db(got) - db(want))) < .05


@pytest.mark.parametrize("position", (0, .5, 1))
def test_browser_sound_matches_ngspice(position):
    """Play the distorted riff through the tone control in both, and compare the waves."""
    clip, _ = render("tube-screamer", {"id": "tone_test"}, "lead", .6)
    WORK.mkdir(exist_ok=True)
    table = WORK / f"tone_input_{position}.txt"
    up = resample_poly(clip, OVER, 1)
    step = 1 / (RATE * OVER)
    np.savetxt(table, np.c_[np.arange(len(up)) * step, up], fmt="%.8g")
    source = (f'AIN %vd([IN+ IN-]) fin\n.model fin filesource (file="{table}" amploffset=[0] amplscale=[1] '
              "timeoffset=0 timescale=1 timerelative=false amplstep=false)")
    t, v = run_text(circuit.netlist(TONE, {"TONE": position}, source), f"tone_sound_{position}",
                    f"tran {step:.9g} {len(clip) / RATE:.9g} 0 {step:.9g}", ["v(out)"])
    want = resample_poly(np.interp(np.arange(len(up)) * step, t, v), 1, OVER)
    mine = browser({"doc": circuit.for_browser(TONE), "settings": {"TONE": position}, "input": list(map(float, clip))})
    skip = int(.05 * RATE)
    got, want = np.array(mine["out"])[skip:], want[skip:len(mine["out"])]
    error = np.std(got - want) / np.std(want)
    print(position, f"{error:.3%}")
    assert error < .01
    assert mine["withinRails"]


def broken(change):
    doc = copy.deepcopy(TONE)
    change(doc["parts"])
    with pytest.raises(circuit.CircuitError) as caught:
        circuit.check(doc)
    return str(caught.value)


def test_mistakes_are_caught_clearly():
    assert "only touch one part" in broken(lambda p: p["R9"].update(pins=["w", "nowhere"]))
    assert "unknown kind" in broken(lambda p: p["R7"].update(kind="resistr"))
    assert "between 0 and 1" in broken(lambda p: p["TONE"].update(position=1.5))
    assert "needs a value" in broken(lambda p: p["C5"].pop("value"))
    assert "pins named" in broken(lambda p: p["U2"].update(pins={"plus": "a", "minus": "b", "out": "o"}))
    assert "no op amp model" in broken(lambda p: p["U2"].update(model="741"))
    with pytest.raises(circuit.CircuitError, match="no part called"):
        circuit.settings(TONE, {"R99": "1k"})


def test_values_read_like_a_parts_list():
    assert circuit.number("4.7k") == 4700
    assert circuit.number("220n") == pytest.approx(220e-9)
    assert circuit.number("1M") == 1e6
    assert circuit.number(9) == 9
    with pytest.raises(circuit.CircuitError):
        circuit.number("lots")


def test_every_part_explains_itself():
    for path in CIRCUITS.glob("*/circuit.yaml"):
        doc = circuit.load(path.parent.name)
        for pid, p in doc["parts"].items():
            assert p.get("name") and p.get("why"), f"{path.parent.name}/{pid} needs a name and a why"
