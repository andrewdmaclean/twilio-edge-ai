#!/usr/bin/env python3
"""Exact-match eval of the LFM2.5 game-tool LoRA (or the base model) on a JSONL split.

Parses LFM's native call format `<|tool_call_start|>[name(arg=value, ...)]<|tool_call_end|>` and compares
the tool name and arguments with `expected_call` (null/missing = the model must not call a tool).
Usage: .venv/bin/python scripts/eval-lfm-games.py [--adapter hf/lfm-game-tools-lora | --no-adapter] [--split validation]
"""
import argparse
import ast
import json
import re
import time
from pathlib import Path

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

CALL = re.compile(r"<\|tool_call_start\|>\s*\[(.*?)\]\s*<\|tool_call_end\|>", re.S)


def parse_call(text):
    m = CALL.search(text)
    if not m:
        return None
    # Argument names can be Python keywords (connect(from=...)), so rename them before parsing.
    src = re.sub(r"\b(from|with|in|is|as|for|if|or|and|not|class|def|return|import|global|lambda)=", r"\1_=", m.group(1).strip())
    try:
        node = ast.parse(src, mode="eval").body
        if isinstance(node, ast.Call):
            return {"name": node.func.id, "arguments": {k.arg.rstrip("_"): ast.literal_eval(k.value) for k in node.keywords}}
    except (SyntaxError, ValueError, AttributeError):
        pass
    return {"name": "<unparseable>", "arguments": {"raw": m.group(1)}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-model", default="hf/lfm2.5-350m")
    ap.add_argument("--adapter", default="hf/lfm-game-tools-lora")
    ap.add_argument("--no-adapter", action="store_true")
    ap.add_argument("--split", default="validation")
    ap.add_argument("--data", default="data/lfm-game-tools")
    args = ap.parse_args()

    tok = AutoTokenizer.from_pretrained(args.base_model, local_files_only=True)
    model = AutoModelForCausalLM.from_pretrained(args.base_model, dtype=torch.float32, local_files_only=True)
    if not args.no_adapter:
        from peft import PeftModel
        model = PeftModel.from_pretrained(model, args.adapter)
    model.eval()

    rows = [json.loads(l) for l in Path(args.data, f"{args.split}.jsonl").read_text().splitlines()]
    correct = 0
    lengths = []
    for r in rows:
        enc = tok.apply_chat_template(r["messages"][:-1], tools=r["tools"], tokenize=True,
                                      add_generation_prompt=True, return_tensors="pt", return_dict=True)
        lengths.append(enc["input_ids"].shape[1])
        t = time.time()
        with torch.no_grad():
            out = model.generate(**enc, max_new_tokens=48, do_sample=False)
        text = tok.decode(out[0, enc["input_ids"].shape[1]:], skip_special_tokens=False)
        got = parse_call(text)
        want = r.get("expected_call")
        ok = (got is None and not want) or (got is not None and want is not None and got == want)
        correct += ok
        print(f"{'✓' if ok else '✗'} {time.time() - t:4.1f}s [{r['game']}] {r['messages'][1]['content']!r}\n"
              f"    want {json.dumps(want)}\n    got  {json.dumps(got)}" + ("" if ok else f"\n    raw  {text.strip()[:160]!r}"))
    print(f"\n{'base' if args.no_adapter else 'adapter'} | {args.split}: {correct}/{len(rows)} exact | "
          f"prompt tokens min {min(lengths)}, median {sorted(lengths)[len(lengths) // 2]}, max {max(lengths)}")


if __name__ == "__main__":
    main()
