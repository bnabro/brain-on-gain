"""The parts catalog: only real values, every course circuit buildable from it, and a parts list that adds up."""
from pathlib import Path

import pytest
import yaml

from engine import catalog, circuit
from engine.circuit import CIRCUITS, CircuitError

COURSE = sorted(p.parent.name for p in CIRCUITS.glob("*/circuit.yaml"))

# IEC 60063, typed in here separately so a typo in catalog.yaml can't agree with itself.
E24 = "10 11 12 13 15 16 18 20 22 24 27 30 33 36 39 43 47 51 56 62 68 75 82 91".split()
E12 = "10 12 15 18 22 27 33 39 47 56 68 82".split()
E6 = "10 15 22 33 47 68".split()


@pytest.mark.parametrize("name,table", [("E24", E24), ("E12", E12), ("E6", E6)])
def test_series_are_the_published_ones(name, table):
    assert [round(v * 10) for v in catalog.load()["series"][name]] == [int(t) for t in table]


def test_resistors_run_from_one_ohm_to_ten_megohms_in_e24():
    r = catalog.values("resistor")
    assert r[0] == 1 and r[-1] == 10e6 and len(r) == 24 * 7 + 1
    assert 4.7e3 in r and 51e3 in r and 4.8e3 not in r


def test_capacitor_types_cover_the_range_without_gaps():
    every = catalog.values("capacitor")
    assert every[0] == pytest.approx(1e-12) and every[-1] == pytest.approx(1e-3)
    for v in (51e-12, 3.3e-9, 47e-9, 220e-9, 2.2e-6, 100e-6):
        assert any(catalog.same(v, o) for o in every), v


@pytest.mark.parametrize("value,kind", [("100p", "ceramic"), ("1n", "film"), ("220n", "film"), ("1u", "film"), ("2.2u", "electrolytic")])
def test_a_capacitors_type_follows_its_value(value, kind):
    assert catalog.capacitor_type({"kind": "capacitor", "value": value}) == kind


@pytest.mark.parametrize("name", COURSE)
def test_every_course_circuit_can_be_built_from_real_parts(name):
    assert catalog.problems(circuit.load(name)) == []


@pytest.mark.parametrize("name", COURSE)
def test_stand_ins_say_what_they_stand_for(name):
    for pid, p in circuit.load(name)["parts"].items():
        if "stand_in" in p:
            assert len(p["stand_in"]) > 8, f"{name} {pid}"


def test_every_semiconductor_names_a_model_that_exists():
    models = circuit.models()
    for kind in catalog.SEMICONDUCTORS:
        for name, entry in catalog.load()[kind].items():
            assert str(entry["model"]) in models[kind], f"{name}: no {kind} model {entry['model']}"


def test_every_model_the_course_uses_can_be_bought():
    for name in COURSE:
        for p in circuit.load(name)["parts"].values():
            if p["kind"] in catalog.SEMICONDUCTORS:
                assert catalog.part_number(p)


@pytest.mark.parametrize("bad,says", [
    ({"kind": "resistor", "value": "4.8k"}, "nearest are 4.7kΩ, 5.1kΩ"),
    ({"kind": "capacitor", "value": "50n"}, "isn't a value you can buy"),
    ({"kind": "capacitor", "value": "100p", "type": "electrolytic"}, "isn't a value you can buy"),
    ({"kind": "pot", "value": "200k", "pins": [], "position": 0.5}, "isn't a value you can buy"),
    ({"kind": "pot", "value": "100k", "taper": "sideways"}, "tapers"),
    ({"kind": "diode", "model": "1N914", "part": "1N9999"}, "no diode '1N9999'"),
    ({"kind": "inductor", "value": 1}, "no inductors"),
])
def test_unreal_parts_are_caught_with_a_useful_message(bad, says):
    assert says in catalog.problem("X1", bad)


def test_stand_ins_and_the_signal_are_left_out():
    assert catalog.problem("AMP", {"kind": "resistor", "value": "1.234M", "stand_in": "the amp"}) is None
    assert catalog.problem("IN", {"kind": "input"}) is None


def test_the_tube_screamer_parts_list():
    rows = {r["part"]: r for r in catalog.bom(circuit.load("tube-screamer"))}
    assert rows["JRC4558D"]["quantity"] == 1 and "One chip holds both U1 and U2" in rows["JRC4558D"]["note"]
    assert rows["1N914"]["quantity"] == 2
    assert rows["10kΩ"]["refs"] == ["RB", "R8"] and rows["10kΩ"]["quantity"] == 2
    assert rows["51pF"]["description"].startswith("Ceramic") and rows["47nF"]["description"].startswith("Film")
    assert rows["A500k"]["refs"] == ["DRIVE"]  # an audio-taper Drive, like the original
    assert not any(r["kind"] in ("input", "source") for r in rows.values())


def test_parts_lists_leave_out_the_guitar_and_the_amp():
    refs = {ref for r in catalog.bom(circuit.load("fuzz")) for ref in r["refs"]}
    assert not refs & {"PUL", "PUR", "PUC", "CABLE", "AMP", "GVOL", "IN"}
    assert {"Q1", "Q2", "FUZZ", "VOL", "C2"} <= refs


def test_a_stand_in_needs_a_reason():
    doc = circuit.load("tone-knob")
    doc["parts"]["AMP"]["stand_in"] = ""
    with pytest.raises(CircuitError, match="stand_in"):
        circuit.check(doc)


def test_the_browser_gets_the_whole_catalog():
    c = catalog.for_browser()
    assert set(c) == {"resistor", "capacitor", "pot", "battery", "diode", "transistor", "opamp", "triode", "pentode", "rectifier", "transformer", "packages"}
    assert c["transformer"]["1750H"]["simulation"]["windings"]["speaker"]["ohms"] == 0.41
    assert c["packages"]["noval"]["shape"] == "noval" and c["pot"]["pins"] == [1, 2, 3]
    assert c["opamp"]["JRC4558D"]["channels"] == 2 and c["pot"]["tapers"]["audio"] == "A"
    assert c["triode"]["12AX7"]["channels"] == 2 and c["triode"]["12AX7"]["simulation"]["mu"] == 100
    assert c["pentode"]["6550"]["simulation"]["kg2"] == 4200  # Koren's corrected value, not the 4800 first printed
