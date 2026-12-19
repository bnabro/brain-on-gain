"""Solving a circuit in blocks (`split` in its circuit.yaml, Circuit.blocks and Circuit.play in site/circuit.js).
The lesson page solves a split circuit one block after another and keeps each block's result, so turning a knob only
re-solves the blocks it's in. That's only honest if each block hardly loads the one before it: every split is held
here against the same circuit solved all at once."""
import json
import subprocess

import numpy as np
import pytest
import yaml

from engine import circuit
from tests.test_circuit_file import ROOT, browser
from tests.test_tubes import dry

RATE = 48000
SPLIT = sorted(p.parent.name for p in (ROOT / "circuits").glob("*/circuit.yaml") if yaml.safe_load(p.read_text()).get("split"))


def node(script, job):
    done = subprocess.run(["node", "-e", script], input=json.dumps(job), text=True, capture_output=True, check=True, cwd=ROOT)
    return json.loads(done.stdout)


def settings_to_try(name):
    """The lesson's own settings, each step's and each comparison's, and every control at both ends."""
    lesson = yaml.safe_load((ROOT / "circuits" / name / "lesson.yaml").read_text())
    tries = [{}]
    for step in lesson.get("steps", []):
        tries += [step.get("set", {}), {**step.get("set", {}), **step.get("compare", {}).get("settings", {})}]
    for pid, c in lesson.get("controls", {}).items():
        tries += [{pid: c["min"]}, {pid: c["max"]}]
    return [dict(t) for t in {json.dumps(t, sort_keys=True): t for t in tries}.values()]


def test_the_power_amp_splits_between_the_phase_inverter_and_the_power_tubes():
    plan = node("""const C = require("./site/circuit.js"); let t = ""; process.stdin.on("data", (d) => (t += d)).on("end", () =>
        process.stdout.write(JSON.stringify(C.blocks(JSON.parse(t)))));""", circuit.for_browser(circuit.load("power-amp")))
    first, second = plan
    assert {"V3", "V4", "CA", "CB"} <= set(first["parts"]) and not {"V1", "V2", "OT"} & set(first["parts"])
    assert {"V1", "V2", "OT", "SPK"} <= set(second["parts"]) and not {"V3", "V4"} & set(second["parts"])
    assert first["gives"] == second["needs"] == ["xa", "xb"]
    assert set(first["stubs"]) == {"V1:grid", "V2:grid"}  # the power tubes' grid current still loads the phase inverter
    assert first["level"] == second["level"] == ["BIAS"]  # the bias supply only sets the DC level at the cut


@pytest.mark.parametrize("name", SPLIT)
def test_a_split_circuit_sounds_the_same_as_the_whole_circuit(name):
    doc, x = circuit.for_browser(circuit.load(name)), dry("lead")[: int(.4 * RATE)]
    for setting in settings_to_try(name):
        job = {"doc": doc, "settings": {**circuit.settings(circuit.load(name)), **setting}, "input": list(map(float, x))}
        whole, split = np.array(browser(job)["out"]), np.array(browser({**job, "blocks": True})["out"])
        skip = int(.05 * RATE)
        error = np.std(split[skip:] - whole[skip:]) / np.std(whole[skip:])
        print(name, setting, f"{error:.3%}")
        assert error < .005, setting


def test_turning_the_bias_reuses_the_phase_inverter():
    script = """const C = require("./site/circuit.js"), S = require("./site/sound.js"); let t = "";
    process.stdin.on("data", (d) => (t += d)).on("end", () => {
      const job = JSON.parse(t), x = Float64Array.from(job.input), cache = new Map(), keys = [];
      for (const s of job.settings) { C.play(job.doc, s, x, S.RATE, S.OVER, S, cache, "lead"); keys.push([...cache.keys()]); }
      process.stdout.write(JSON.stringify(keys));
    });"""
    doc = circuit.for_browser(circuit.load("power-amp"))
    keys = node(script, {"doc": doc, "input": list(map(float, dry("lead")[: int(.05 * RATE)])),
                         "settings": [{"IN": 1, "BIAS": -39}, {"IN": 1, "BIAS": -50}, {"IN": 2, "BIAS": -50}]})
    assert len(keys[0]) == 2  # the phase inverter, then the power tubes
    assert len(keys[1]) == 3 and keys[0][0] in keys[1]  # new bias: the power tubes again, the phase inverter kept
    assert len(keys[2]) == 4  # new drive: both again (the oldest kept results go first, past four)


def test_a_split_must_name_points_in_the_circuit():
    doc = circuit.load("power-amp")
    for bad in (["nowhere"], ["gnd"], ["spk"]):
        with pytest.raises(circuit.CircuitError, match="split"):
            circuit.check({**doc, "split": bad})
