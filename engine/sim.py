"""Run a circuit in ngspice and read the result."""
import re
import subprocess
import numpy as np
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CIRCUITS = ROOT / "circuits"
WORK = ROOT / ".work"


def run(circuit, tag, source, analysis, vectors, diodes="CLIP_SI", params=None):
    """Simulate circuits/<circuit>/stage.cir and return one array per vector (first is time or frequency)."""
    WORK.mkdir(exist_ok=True)
    text = (CIRCUITS / circuit / "stage.cir").read_text()
    text = text.replace("PARTS", str(CIRCUITS / "parts.lib")).replace("SOURCE", source).replace("DIODES", diodes)
    for name, value in (params or {}).items():
        text, found = re.subn(rf"(?m)^(\.param\b.*?\b{name}=)\S+", rf"\g<1>{value}", text, count=1)
        if not found:
            raise ValueError(f"{circuit} has no parameter {name}")
    return run_text(text, tag, analysis, vectors)


def run_text(text, tag, analysis, vectors):
    """Simulate a netlist given as text. Same return value as run()."""
    WORK.mkdir(exist_ok=True)
    out = WORK / f"{tag}.raw"
    out.unlink(missing_ok=True)
    # rshunt: a million-megohm leak from every point to ground, as every real board and capacitor has. Without it a
    # point joined to the rest only through capacitors (the whole amp's channel mixer) has no DC level at all, ngspice
    # can't find the circuit's resting state, and what it falls back to is wrong. Far too small to change anything else.
    text += "\n".join([
        ".options rshunt=1e12 method=gear reltol=1e-3 abstol=1e-11 vntol=1e-7", ".control", "set filetype=binary",
        analysis, f"write {out} {' '.join(vectors)}", ".endc", ".end", ""])
    deck = WORK / f"{tag}.cir"
    deck.write_text(text)
    done = subprocess.run(["ngspice", "-b", str(deck)], capture_output=True, text=True, cwd=WORK)
    if not out.exists():
        raise RuntimeError(f"ngspice failed on {deck}:\n{(done.stdout + done.stderr)[-3000:]}")
    data = out.read_bytes()
    out.unlink()
    split = data.index(b"Binary:\n")
    header = data[:split].decode()
    count = int(re.search(r"No\. Variables:\s*(\d+)", header)[1])
    kind = "c16" if "complex" in re.search(r"Flags:(.*)", header)[1] else "f8"
    return np.frombuffer(data[split + 8:], dtype=kind).reshape(-1, count).T
