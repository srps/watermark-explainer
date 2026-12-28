"""Writes xval-vllm.json: what vLLM's own keyed draw writes and detects for
fixed inputs. methods.mjs compares shared/gumbel.ts with it.

Usage: python .test/vllm_make_vectors.py <checkout of github.com/vllm-project/vllm>
Needs torch. Only vLLM's watermarking files are loaded, so vLLM itself does
not have to be installed.
"""
import hashlib
import json
import random
import sys
import types
from pathlib import Path

import torch

source = Path(sys.argv[1]) / "vllm"


def module(name, path=None, **members):
    made = types.ModuleType(name)
    if path:
        made.__path__ = [str(path)]
    made.__dict__.update(members)
    sys.modules[name] = made


module("vllm", source)
module("vllm.v1", source / "v1")
module("vllm.v1.watermarking", source / "v1" / "watermarking")
# Names that the files import and the single-key algorithm never uses.
module("vllm.config", source / "config")
module("vllm.config.watermarking", WatermarkPRFName=str, WatermarkContextScope=str, derive_watermark_key=None)
module("vllm.v1.worker")
module("vllm.v1.worker.gpu")
module("vllm.v1.worker.gpu.sample")
module("vllm.v1.worker.gpu.sample.gumbel", gumbel_sample=None)

from vllm.v1.watermarking.gumbel import GumbelWatermarkDetector, GumbelWatermarker  # noqa: E402

NAME = "demo-key-001"
VOCABULARY = 16385
key = int.from_bytes(hashlib.sha256(NAME.encode()).digest()[:8], "big")
writer = GumbelWatermarker(key)
detector = GumbelWatermarkDetector(key)
rng = random.Random(20261228)
ids, steps, seen = [], [], set()
for i in range(400):
    size = rng.choice([1, 2, 3, 8, 20, 40])
    tokens = rng.sample(range(VOCABULARY), size)
    weights = [rng.random() ** rng.choice([1, 4, 12]) + 1e-4 for _ in tokens]
    probs = [w / sum(weights) for w in weights]
    context = tuple(ids[-4:])
    if len(context) == 4 and context not in seen:
        logits = torch.full((1, VOCABULARY), -torch.inf)
        logits[0, tokens] = torch.tensor(probs).log()
        token = int(writer.sample(logits, torch.tensor([context])).token_ids[0])
        steps.append({"context": context, "ids": tokens, "probs": probs, "chosen": token})
    else:
        token = tokens[0]
    if 200 <= i < 210:
        token = ids[i - 100]  # Repeats a stretch, so that repeated contexts occur.
    seen.add(context)
    ids.append(token)


def read(tokens):
    found = detector.detect(tokens)
    return {"ids": tokens, "score": found.score, "pValue": found.p_value, "scored": found.num_scored_tokens}


plain = [rng.randrange(VOCABULARY) for _ in range(150)]
out = {"key": NAME, "steps": steps, "texts": [read(ids), read(ids[:20]), read(ids[90:215]), read(plain)]}
Path(__file__).with_name("xval-vllm.json").write_text(json.dumps(out) + "\n")
print(len(steps), [(t["scored"], t["pValue"]) for t in out["texts"]])
