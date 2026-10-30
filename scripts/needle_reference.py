"""Run one of Needle's frozen test suites through the official Python engine (libneedle).

Counterpart of scripts/needle-reference.cjs, which runs the same suite through cactus-needle (WASM),
so the two engines can be compared case by case on the same weights.
Usage: HF_HUB_OFFLINE=1 .venv/bin/python scripts/needle_reference.py [productivity|smart_home] [model.cact]
"""

import importlib
import json
import os
import sys
import time

os.environ.setdefault("NEEDLE_TELEMETRY", "0")
os.environ.setdefault("DO_NOT_TRACK", "1")
os.environ.setdefault("HF_HUB_OFFLINE", "1")  # skips needle's download-counter ping, which can hang

import needle  # noqa: E402

suite_name = sys.argv[1] if len(sys.argv) > 1 else "productivity"
weights = sys.argv[2] if len(sys.argv) > 2 else None
suite = importlib.import_module(f"needle.environments.{suite_name}")

t = time.time()
agent = needle.Needle(tools=suite.TOOLS, system=suite.SYSTEM, weights=weights)
print(f"load {int((time.time() - t) * 1000)} ms, {len(suite.TOOLS)} tools")

passed, right, wrong = 0, [], []
for case in suite.TEST_CASES:
    agent.reset()
    t = time.time()
    r = agent.complete(case["query"])
    ms = int((time.time() - t) * 1000)
    calls = r.get("function_calls") or []
    ok = [c["name"] for c in calls] == [c["name"] for c in case["calls"]]
    passed += ok
    conf = r.get("confidence") or 0.0
    (right if ok else wrong).append(conf)
    print(f"{'✓' if ok else '✗'} {ms:4d} ms c={conf:.2f} [{case['category']}] {case['query']} => {json.dumps(calls)}")

avg = lambda a: f"{sum(a) / len(a):.2f}" if a else "-"  # noqa: E731
print(f"\npass {passed}/{len(suite.TEST_CASES)} | mean conf when right {avg(right)}, when wrong {avg(wrong)}")
agent.close()
