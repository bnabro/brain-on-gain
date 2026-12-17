"""Accept the current sound as the new reference. Run only after listening to the change."""
import numpy as np
from tests.test_circuit import REFERENCE, SWAPS, excerpt

np.savez_compressed(REFERENCE, **{s["id"]: excerpt(s) for s in SWAPS})
print(f"wrote {REFERENCE}")
