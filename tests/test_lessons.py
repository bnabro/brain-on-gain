"""Every lesson must be true. These fill in each lesson's formulas the way the page does, and check
that each question's textbook answer agrees with what the simulated circuit actually does."""
import json
import subprocess

import pytest

from engine import circuit, lesson
from engine.sim import CIRCUITS, ROOT

LESSONS = sorted(p.parent.name for p in CIRCUITS.glob("*/lesson.yaml"))


def filled(name):
    done = subprocess.run(["node", str(ROOT / "tests" / "lesson.js")], input=json.dumps(lesson.for_browser(name)),
                          text=True, capture_output=True, check=True)
    return json.loads(done.stdout)


@pytest.mark.parametrize("name", LESSONS)
def test_every_formula_works(name):
    for step in filled(name):
        assert "error" not in step, f"{name}, step {step['id']}: {step.get('error')}"
        for key, text in step["text"].items():
            assert "{" not in text and "NaN" not in text and "Infinity" not in text, f"{name}/{step['id']}/{key}: {text}"


@pytest.mark.parametrize("name", LESSONS)
def test_textbook_answers_agree_with_the_simulator(name):
    for step in filled(name):
        q = step.get("question")
        if q:
            miss = abs(q["answer"] - q["check"]) / abs(q["check"])
            print(f"{name}/{step['id']}: textbook {q['answer']:.4g}, simulated {q['check']:.4g} ({miss:.1%})")
            assert miss < q["agree"], f"{step['id']}: textbook {q['answer']:.4g} vs simulated {q['check']:.4g}"


@pytest.mark.parametrize("name", LESSONS)
def test_every_part_is_drawn_and_explained(name):
    data, doc = lesson.load(name)
    for pid, p in doc["parts"].items():
        assert pid in data["drawing"]["parts"]
        assert p.get("name") and p.get("why")


def test_mistakes_in_a_lesson_are_caught():
    data, doc = lesson.load("guitar-knobs")
    data["steps"][0]["parts"] = ["NOPE"]
    with pytest.raises(circuit.CircuitError, match="NOPE"):
        lesson.check(data, doc)


def test_course_plan_reads():
    plan = lesson.course()
    built = [item for item in plan["lessons"] if item.get("lesson")]
    assert built and all(item["title"] and item["href"] for item in built)
