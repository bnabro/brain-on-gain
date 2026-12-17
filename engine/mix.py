"""Speaker-style EQ and loudness matching."""
import numpy as np
from scipy.signal import butter, sosfilt, tf2sos
from .render import RATE


def _bell(freq, gain, q):
    a, w = 10 ** (gain / 40), 2 * np.pi * freq / RATE
    alpha, c = np.sin(w) / 2 / q, np.cos(w)
    num, den = [1 + alpha * a, -2 * c, 1 - alpha * a], [1 + alpha / a, -2 * c, 1 - alpha / a]
    return np.r_[num, den][None] / den[0]


# Stands in for an amp and cabinet. A NAM capture would replace this.
SPEAKER = np.vstack([butter(2, 80, "hp", fs=RATE, output="sos"), _bell(110, 3, 1), _bell(450, -3, .8),
                     _bell(2600, 5, 1), butter(4, 4800, "lp", fs=RATE, output="sos")])
_K = np.vstack([tf2sos([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, .73248077421585]),
                tf2sos([1, -2, 1], [1, -1.99004745483398, .99007225036621])])


def loudness(x):
    """Integrated loudness in LUFS (ITU-R BS.1770), for 48 kHz mono."""
    y, n = sosfilt(_K, x), int(.4 * RATE)
    power = np.array([np.mean(y[i:i + n] ** 2) for i in range(0, len(y) - n, n // 4)]) + 1e-12
    level = -.691 + 10 * np.log10(power)
    power, level = power[level > -70], level[level > -70]
    gate = -.691 + 10 * np.log10(power.mean()) - 10
    return -.691 + 10 * np.log10(power[level > gate].mean())


def finish(volts, target=-21.5):
    x = volts - np.mean(volts[len(volts) // 2:])
    x[:480] *= np.linspace(0, 1, 480)
    x[-4800:] *= np.linspace(1, 0, 4800)
    y = sosfilt(SPEAKER, x)
    y *= 10 ** ((target - loudness(y)) / 20)
    if abs(y).max() >= 1:
        raise ValueError("audio would clip: lower the loudness target")
    return y
