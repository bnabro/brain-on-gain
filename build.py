"""Write the finished site to dist/.

index.html is the guided builder, which solves the circuit in the browser.
quick.html is the original comparison page, rendered here with ngspice."""
import json
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from scipy.io import wavfile
from engine.mix import finish
from engine.render import INPUT_PEAK, RATE, dry, lesson, render
from engine.sim import ROOT

CIRCUIT, RIFFS = "tube-screamer", ["lead", "chords"]
SCOPE = dict(riff="lead", start=.9745, seconds=.014)
DIST = ROOT / "dist"


def mp3(x, path):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-",
                    "-c:a", "libmp3lame", "-b:a", "192k", str(path)],
                   input=(x * 32767).astype("<i2").tobytes(), check=True)


def main():
    info = lesson(CIRCUIT)
    shutil.rmtree(DIST, ignore_errors=True)
    shutil.copytree(ROOT / "site", DIST)
    (DIST / "audio").mkdir()
    for riff in RIFFS:
        wavfile.write(DIST / "audio" / f"{riff}.wav", RATE, (dry(riff) / INPUT_PEAK * 32000).astype("<i2"))
    jobs = [(r, s) for r in RIFFS for s in info["swaps"]]
    with ThreadPoolExecutor() as pool:
        results = list(pool.map(lambda j: render(CIRCUIT, j[1], j[0]), jobs))
    x = dry(SCOPE["riff"])
    start = int(SCOPE["start"] * RATE)
    while not x[start] <= 0 < x[start + 1]:
        start += 1
    stop, waves = start + int(SCOPE["seconds"] * RATE), {}
    for (riff, swap), (clip, out) in zip(jobs, results):
        mp3(finish(out.copy()), DIST / "audio" / f"{riff}_{swap['id']}.mp3")
        if riff == SCOPE["riff"]:
            waves[swap["id"]] = [round(float(v), 3) for v in clip[start:stop:2]]
    page = (ROOT / "site" / "quick.html").read_text()
    parts = [[s["id"], s["button"], s["title"], s["text"]] for s in info["swaps"]]
    for mark, value in (("/*WAVES*/", waves), ("/*PARTS*/", parts)):
        assert mark in page
        page = page.replace(mark, json.dumps(value, ensure_ascii=False).replace("<", "\\u003c"))
    (DIST / "quick.html").write_text(page)
    print(f"built {len(jobs)} clips into {DIST}")


if __name__ == "__main__":
    main()
