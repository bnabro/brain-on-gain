"""The site solves circuits/tube-screamer/circuit.yaml in JavaScript. This checks the sound and
the boost curve against ngspice running the original stage.cir, at the lesson's own settings."""
import json
import subprocess
import numpy as np
import pytest
from engine import circuit
from engine.render import RATE, dry, render
from engine.sim import ROOT, run

DOC = circuit.for_browser(circuit.load("tube-screamer"))

CIRCUIT, SECONDS, LIMIT = "tube-screamer", .8, .03  # 3% rms
CASES = {  # name: (settings for the site, settings for ngspice, ngspice diodes)
    "stock": ({}, {}, "CLIP_SI"),
    "germanium": ({"diodes": "ge"}, {}, "CLIP_GE"),
    "leds": ({"diodes": "led"}, {}, "CLIP_LED"),
    "uneven": ({"diodes": "uneven"}, {}, "CLIP_ASYM"),
    "no_diodes": ({"diodes": "none"}, {}, "CLIP_NONE"),
    "drive_low": ({"rf": 51e3}, {"DRIVE": "0"}, "CLIP_SI"),
    "drive_high": ({"rf": 551e3}, {"DRIVE": "500k"}, "CLIP_SI"),
    "big_bass_cap": ({"cg": 1e-6}, {"CG": "1u"}, "CLIP_SI"),
    "small_bass_cap": ({"cg": 10e-9}, {"CG": "10n"}, "CLIP_SI"),
    "big_smoothing_cap": ({"cf": 1e-9}, {"CF": "1n"}, "CLIP_SI"),
    "low_ground_resistor": ({"rg": 1000}, {"RG": "1k"}, "CLIP_SI"),
    "bright": ({"tone": 1}, {"TONE": "0"}, "CLIP_SI"),
    "dark": ({"tone": 0}, {"TONE": "1"}, "CLIP_SI"),
}


def browser(params, samples, freqs=()):
    done = subprocess.run(["node", str(ROOT / "tests" / "solve.js")], text=True, capture_output=True, check=True,
                          input=json.dumps({"doc": DOC, "params": params, "dry": [float(v) for v in samples], "freqs": list(freqs)}))
    return json.loads(done.stdout)


@pytest.mark.parametrize("name", CASES)
def test_matches_ngspice(name):
    site, spice, diodes = CASES[name]
    stage, out = render(CIRCUIT, {"id": f"js_{name}", "params": spice, "diodes": diodes}, "lead", SECONDS)
    mine = browser(site, dry("lead")[: int(SECONDS * RATE)])
    skip = int(.1 * RATE)
    for label, want, got in (("clipping stage", stage, mine["stage"]), ("output", out, mine["out"])):
        want, got = want[skip:] - np.mean(want[skip:]), np.array(got)[skip:] - np.mean(got[skip:])
        error = np.std(got - want) / np.std(want)
        print(name, label, f"{error:.2%}")
        assert error < LIMIT, f"{name}: {label} is {error:.1%} away from ngspice"


def test_boost_curve_matches_ngspice():
    f, v = run(CIRCUIT, "ac_js", "Vin in 0 DC 0 AC 1", "ac dec 20 60 6k", ["v(o1)"])
    mine = browser({}, np.zeros(100), f.real)["gain"]
    assert np.max(abs(20 * np.log10(abs(v) / mine))) < .6
