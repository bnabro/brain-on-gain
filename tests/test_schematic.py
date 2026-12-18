"""The drawing is the circuit: each lesson's schematic must connect exactly the pins its circuit file does.

site/schematic.js works out what a drawing connects (the editor uses it too); this compares that
with the circuit file, and checks the drawings are drafted cleanly: no wires ending in mid air, no
unconnected pins, a dot at every junction and nowhere else.
"""
import json
import subprocess

import pytest

from engine import lesson as lessons
from engine.circuit import CIRCUITS
from engine.sim import ROOT

LESSONS = sorted(p.parent.name for p in CIRCUITS.glob("*/lesson.yaml"))
CONNECT = ("const S=require('./site/schematic.js');let t='';process.stdin.on('data',d=>t+=d).on('end',()=>{"
           "const j=JSON.parse(t);process.stdout.write(JSON.stringify(S.connect(j.drawing,j.parts)))})")


def connect(drawing, parts):
    done = subprocess.run(["node", "-e", CONNECT], input=json.dumps({"drawing": drawing, "parts": parts}),
                          text=True, capture_output=True, check=True, cwd=ROOT)
    return json.loads(done.stdout)


def groups(net):
    out = {}
    for ref, name in net.items():
        out.setdefault(name, set()).add(ref)
    return {frozenset(g) for g in out.values()}


def circuit_nets(parts):
    net = {}
    for pid, p in parts.items():
        pins = p["pins"]
        for pin, name in (pins.items() if isinstance(pins, dict) else enumerate(pins)):
            net[f"{pid}.{pin}"] = name
    return net


def explain(want, got):
    """Say which pins the drawing joins differently from the circuit."""
    lines = []
    for g in sorted(want - got, key=sorted):
        lines.append("the circuit joins " + ", ".join(sorted(g)))
    for g in sorted(got - want, key=sorted):
        lines.append("the drawing joins " + ", ".join(sorted(g)))
    return "\n".join(lines)


@pytest.mark.parametrize("name", LESSONS)
def test_the_drawing_connects_what_the_circuit_does(name):
    lesson, doc = lessons.load(name)
    parts = doc["parts"]
    result = connect(lesson["drawing"], parts)
    assert not result["problems"], f"{name}:\n" + "\n".join(result["problems"])
    want, got = groups(circuit_nets(parts)), groups(result["net"])
    assert want == got, f"{name}:\n" + explain(want, got)


# --- the rules themselves --------------------------------------------------------------

R = {"kind": "resistor", "pins": ["a", "b"]}


def two(*wires, dots=(), labels=(), grounds=(), parts=None):
    parts = parts or {"R1": {"from": [0, 0], "to": [0, 60]}, "R2": {"from": [100, 0], "to": [100, 60]}}
    drawing = {"parts": parts, "wires": list(wires), "dots": list(dots), "labels": list(labels), "grounds": list(grounds)}
    return connect(drawing, {pid: R for pid in parts})


def test_a_wire_joins_its_ends():
    got = two([0, 0, 100, 0], [0, 60, 100, 60])
    assert got["net"]["R1.0"] == got["net"]["R2.0"] and got["problems"] == []


def test_wires_that_only_cross_do_not_connect():
    parts = {"R1": {"from": [50, -60], "to": [50, -40]}, "R2": {"from": [0, 0], "to": [-60, 0]},
             "R3": {"from": [50, 40], "to": [50, 60]}, "R4": {"from": [100, 0], "to": [160, 0]}}
    drawing = {"parts": parts, "wires": [[50, -40, 50, 40], [0, 0, 100, 0]], "grounds": [[50, -60], [-60, 0], [50, 60], [160, 0]]}
    got = connect(drawing, {pid: R for pid in parts})
    assert got["net"]["R1.1"] == got["net"]["R3.0"] and got["net"]["R2.0"] == got["net"]["R4.0"]
    assert got["net"]["R1.1"] != got["net"]["R2.0"]


def test_a_t_joins_and_needs_a_dot():
    parts = {"R1": {"from": [0, 0], "to": [0, 60]}, "R2": {"from": [100, 0], "to": [100, 60]}, "R3": {"from": [50, 60], "to": [50, 120]}}
    drawing = {"parts": parts, "wires": [[0, 0, 100, 0], [50, 0, 50, 60]], "grounds": [[0, 60], [100, 60], [50, 120]]}
    got = connect(drawing, {pid: R for pid in parts})
    assert got["net"]["R3.0"] == got["net"]["R1.0"]
    assert any("50,0" in p and "needs a dot" in p for p in got["problems"])
    drawing["dots"] = [[50, 0]]
    assert connect(drawing, {pid: R for pid in parts})["problems"] == []


def test_a_dot_where_nothing_joins_is_flagged():
    assert any("fewer than three" in p for p in two([0, 0, 100, 0], [0, 60, 100, 60], dots=[[50, 0]])["problems"])


def test_a_wire_ending_in_mid_air_is_flagged():
    assert any("nothing to connect to" in p for p in two([0, 0, 100, 0], [0, 60, 100, 60], [100, 60, 150, 60])["problems"])


def test_labels_with_the_same_text_are_one_net():
    got = two(labels=[[0, 0, "4.5 V"], [100, 0, "4.5 V"], [0, 60, "a"], [100, 60, "b"]])
    assert got["net"]["R1.0"] == got["net"]["R2.0"] == "4.5 V" and got["net"]["R1.1"] != got["net"]["R2.1"]


def test_grounds_are_all_one_net():
    got = two(grounds=[[0, 60], [100, 60]], labels=[[0, 0, "x"], [100, 0, "y"]])
    assert got["net"]["R1.1"] == got["net"]["R2.1"] == "gnd"


PROBE = ("const S=require('./site/schematic.js');let t='';process.stdin.on('data',d=>t+=d).on('end',()=>{"
         "const j=JSON.parse(t),c=S.circuitFrom(j.drawing,j.parts);"
         "process.stdout.write(JSON.stringify(j.at.map(p=>[c.netAt(p),c.nodeAt(p)])))})")


def probe(drawing, parts, points):
    done = subprocess.run(["node", "-e", PROBE], input=json.dumps({"drawing": drawing, "parts": parts, "at": points}),
                          text=True, capture_output=True, check=True, cwd=ROOT)
    return json.loads(done.stdout)


def test_a_probe_reaches_whatever_net_it_touches():
    """Anywhere along a wire, at a corner, on a pin, a label or a ground reaches that net; empty paper
    reaches nothing, and so does a wire no part connects to."""
    parts = {"R1": {"from": [0, 0], "to": [0, 60]}, "R2": {"from": [100, 0], "to": [100, 60]}}
    drawing = {"parts": parts, "wires": [[0, 0, 0, -20, 100, -20, 100, 0], [200, 0, 260, 0]],
               "labels": [[0, 60, "a"]], "grounds": [[100, 60]]}
    got = probe(drawing, {pid: R for pid in parts}, [[50, -20], [0, -20], [100, 0], [0, 60], [100, 60], [50, 50], [230, 0]])
    top = got[0]
    assert top[1] is not None and [top] * 3 == got[:3]            # along the wire, a corner, a pin: one point
    assert got[3] == ["a", "n_a"] and got[4] == ["gnd", "gnd"]    # a label, a ground
    assert got[5] == [None, None]                                 # empty paper
    assert got[6][0] is not None and got[6][1] is None            # a wire, but no part on it: nothing to measure


def test_parts_missing_from_either_side_are_flagged():
    drawing = {"parts": {"R1": {"from": [0, 0], "to": [0, 60]}, "RX": {"from": [9, 9], "to": [9, 99]}}}
    problems = connect(drawing, {"R1": R, "R2": R})["problems"]
    assert any("RX" in p and "isn't in the circuit" in p for p in problems)
    assert any("R2 is in the circuit but not in the drawing" in p for p in problems)


REBUILD = """
const S=require('./site/schematic.js'), C=require('./site/circuit.js');let t='';process.stdin.on('data',d=>t+=d).on('end',()=>{
  const j=JSON.parse(t), rebuilt=S.circuitFrom(j.drawing, j.doc.parts);
  // The original's output point, found again in the rebuilt circuit through any pin that touches it.
  const [pid, pin] = j.outputPin, made = rebuilt.parts[pid].pins[pin];
  const doc = {...j.doc, parts: rebuilt.parts, output: made};
  const f=[50, 200, 1000, 4000, 12000];
  process.stdout.write(JSON.stringify({original: C.response(j.doc, {}, f), rebuilt: C.response(doc, {}, f), problems: rebuilt.problems}));
})"""


@pytest.mark.parametrize("name", LESSONS)
def test_a_circuit_built_from_the_drawing_alone_sounds_the_same(name):
    """What the editor will do with every drawing: build the circuit from the drawing, then solve it."""
    from engine import circuit
    lesson, doc = lessons.load(name)
    browser_doc = circuit.for_browser(doc)
    pins = circuit_nets(doc["parts"])
    output_pin = next(ref for ref, n in pins.items() if n == doc["output"]).split(".")
    output_pin[1] = int(output_pin[1]) if output_pin[1].isdigit() else output_pin[1]
    done = subprocess.run(["node", "-e", REBUILD], input=json.dumps({"drawing": lesson["drawing"], "doc": browser_doc, "outputPin": output_pin}),
                          text=True, capture_output=True, check=True, cwd=ROOT)
    got = json.loads(done.stdout)
    assert got["problems"] == []
    assert got["rebuilt"] == pytest.approx(got["original"], rel=1e-9)
