#!/usr/bin/env python3
"""Build deterministic SFT train/validation splits from reviewed game-action templates."""
import json
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCHEMAS = json.loads((ROOT / "scripts/fixtures/game-tools.json").read_text())
OUT = ROOT / "data/lfm-game-tools"
SYSTEM = SCHEMAS["system"]


def tool_example(game, text, name, arguments):
    rendered_args = ", ".join(
        f"{key}={json.dumps(value, ensure_ascii=False)}" if isinstance(value, str)
        else f"{key}={str(value).lower() if isinstance(value, bool) else value}"
        for key, value in arguments.items()
    )
    call = f"<|tool_call_start|>[{name}({rendered_args})]<|tool_call_end|>"
    return {
        "game": game,
        "messages": [
            {"role": "system", "content": SYSTEM},
            {"role": "user", "content": text},
            {"role": "assistant", "content": call},
        ],
        "tools": [{"type": "function", "function": {
            "name": item["name"], "description": item["description"],
            "parameters": item["parameters"]
        }} for item in SCHEMAS[game]],
        "expected_call": {"name": name, "arguments": arguments},
    }


def abstain(game, text, response="Please give me a specific game action."):
    item = tool_example(game, text, "", {})
    item["messages"][-1] = {"role": "assistant", "content": response}
    item["expected_call"] = None
    return item


def build():
    rows = []
    # Leave the exact 20-prompt comparison fixture out of training.
    fire = [(28, 61), (36, 74), (52, 63), (67, 88), (19, 43)]
    for angle, power in fire:
        for text in (f"shoot angle {angle}, power {power}", f"set my shot to {angle} degrees at {power} power"):
            rows.append(tool_example("tanks", text, "fire", {"angle": angle, "power": power}))
    moves = [("north", 8), ("south", 11), ("west", 14), ("east", 7)]
    for direction, distance in moves:
        for text in (f"move {direction} {distance}", f"drive {direction} by {distance} units"):
            rows.append(tool_example("tanks", text, "move", {"direction": direction, "distance": distance}))
    for weapon in ("shell", "bouncer", "cluster"):
        for text in (f"select {weapon}", f"switch weapons to {weapon}"):
            rows.append(tool_example("tanks", text, "select_weapon", {"weapon": weapon}))
    for text in ("new match", "rematch please", "start another round", "reset the tanks for a new game"):
        rows.append(tool_example("tanks", text, "new_match", {}))
    for text in ("fire at angle 40", "shoot with power 60", "hello", "what is wind?", "tell me a joke"):
        rows.append(abstain("tanks", text, "I need both angle and power for a shot." if "angle" in text or "power" in text else "I can help with a tank move."))

    placements = [
        ("gear", "beside", "ramp"), ("ball", "above", "bucket"),
        ("pulley", "left of", "fan"), ("spring", "under", "platform"),
        ("candle", "on top of", "block"), ("ramp", "right of", "basket"),
    ]
    for part, relation, anchor in placements:
        for text in (f"place the {part} {relation} the {anchor}", f"put {part} {relation} {anchor}"):
            rows.append(tool_example("machine", text, "place", {"part": part, "relation": relation, "anchor": anchor}))
    connections = [
        ("fan", "balloon", "rope"), ("bucket", "pulley", "chain"),
        ("lever", "bell", "string"), ("ramp", "basket", "rope"),
    ]
    for source, target, connector in connections:
        for text in (f"connect {source} to {target} using {connector}", f"tie {source} and {target} with {connector}"):
            rows.append(tool_example("machine", text, "connect", {"from": source, "to": target, "with": connector}))
    adjustments = [("fan", "turn clockwise"), ("platform", "move left"), ("lever", "raise slightly"), ("ball", "move down")]
    for part, change in adjustments:
        rows.append(tool_example("machine", f"adjust the {part}: {change}", "adjust", {"part": part, "change": change}))
        rows.append(tool_example("machine", f"{change.capitalize()} the {part}", "adjust", {"part": part, "change": change}))
    for part in ("fan", "balloon", "spring", "candle"):
        for text in (f"remove the {part}", f"take out {part}"):
            rows.append(tool_example("machine", text, "remove", {"part": part}))
    for text in ("run it", "start the machine", "test the setup"):
        rows.append(tool_example("machine", text, "run", {}))
    for text in ("how can I make the puzzle fun?", "what part should I use?", "hello", "make a complete puzzle for me"):
        rows.append(abstain("machine", text, "Tell me a specific part to place, connect, adjust, remove, or run."))

    # Keep the held-out split stable and balanced by game/action type.
    rng = random.Random(350)
    train, validation = [], []
    buckets = {}
    for row in rows:
        call = row.get("expected_call")
        label = call["name"] if call else "no_call"
        buckets.setdefault((row["game"], label), []).append(row)
    for bucket in buckets.values():
        rng.shuffle(bucket)
        holdout = max(1, round(len(bucket) * 0.18)) if len(bucket) > 3 else 1
        validation.extend(bucket[:holdout])
        train.extend(bucket[holdout:])
    OUT.mkdir(parents=True, exist_ok=True)
    for name, data in (("train.jsonl", train), ("validation.jsonl", validation)):
        (OUT / name).write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in data))
    print(json.dumps({"train": len(train), "validation": len(validation), "output": str(OUT)}))


if __name__ == "__main__":
    build()
