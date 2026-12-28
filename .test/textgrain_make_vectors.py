"""Writes xval-textgrain.json: what OpenAI's reference textGrain returns for
fixed inputs. methods.mjs compares shared/textgrain.ts with it.

Usage: python .test/textgrain_make_vectors.py <checkout of github.com/openai/textgrain>
Needs the blake3 package.
"""
import hashlib
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, sys.argv[1])
from textgrain import DEFAULT_LAYOUT, History, detect, embed  # noqa: E402

NAME = "demo-key-001"
key = hashlib.sha256(NAME.encode()).digest()
rng = random.Random(20261228)
history = History(DEFAULT_LAYOUT)
ids, steps = [], []
for i in range(90):
    # From near certain to wide open, over the site's vocabulary of 16,385.
    size = rng.choice([1, 2, 3, 8, 20, 40])
    tokens = rng.sample(range(16385), size)
    weights = [rng.random() ** rng.choice([1, 4, 12]) + 1e-4 for _ in tokens]
    total = sum(weights)
    probs = [w / total for w in weights]
    # Now and then, repeat an earlier stretch, so repeated contexts occur.
    step = embed(dict(zip(tokens, probs)), history, key)
    if i >= 3:
        steps.append({"ids": tokens, "probs": probs, "marked": step.budget is not None,
                      "odds": [step.probabilities[t] for t in tokens]})
    token = ids[i - 40] if 50 <= i < 56 else rng.choices(tokens, weights=[step.probabilities[t] for t in tokens])[0]
    history.accept(token)
    ids.append(token)

found = detect(ids, key, DEFAULT_LAYOUT, 0.01)
out = {"key": NAME, "ids": ids, "steps": steps, "scored": found.scored, "scoreSum": found.score_sum, "pValue": found.p_value}
Path(__file__).with_name("xval-textgrain.json").write_text(json.dumps(out) + "\n")
