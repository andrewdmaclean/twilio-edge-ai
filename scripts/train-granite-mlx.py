#!/usr/bin/env python3
"""A measured MLX LoRA trial or one command-data pass. No network or model publishing.

Uses Granite's native JSON call output and assistant-only loss. MLX iterations here are minibatches;
optimizer updates happen every --accumulate minibatches. Original model weights are never overwritten.
"""
import argparse
import importlib.metadata
import json
import math
import os
import statistics
import time
import hashlib
from pathlib import Path


def tokenize_rows(path, tokenizer, max_length=512, strict=True):
    rows = []
    full_tokens = 0
    supervised_tokens = 0
    for line in Path(path).read_text().splitlines():
        messages = json.loads(line)["messages"]
        if not messages or messages[-1].get("role") != "assistant":
            raise ValueError("Final target must be an assistant completion")
        prefix = tokenizer.apply_chat_template(messages[:-1], tokenize=True, add_generation_prompt=True)
        full = tokenizer.apply_chat_template(messages, tokenize=True, add_generation_prompt=False)
        if hasattr(prefix, "keys"):
            prefix = prefix["input_ids"]
        if hasattr(full, "keys"):
            full = full["input_ids"]
        if full[:len(prefix)] != prefix:
            raise ValueError("Assistant-only masking requires an exact chat prefix")
        if len(full) > max_length and strict:
            raise ValueError("Example exceeds max length; refusing silent truncation")
        rows.append((full, len(prefix)))
        full_tokens += len(full)
        supervised_tokens += len(full) - len(prefix)
    if not rows:
        raise ValueError("Training/validation data must contain examples")
    lengths = sorted(len(r[0]) for r in rows)
    return rows, {"examples": len(rows), "input_and_reply_tokens": full_tokens,
                  "supervised_reply_tokens": supervised_tokens, "max_length": max(lengths),
                  "p50": statistics.median(lengths), "p95": lengths[math.ceil(len(lengths) * 0.95) - 1],
                  "over_limits": {str(n): sum(v > n for v in lengths) for n in [256,512,1024,2048]}}


def file_hash(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--phase", choices=["trial", "full"], default="trial")
    parser.add_argument("--base", default="hf/granite-4.0-350m")
    parser.add_argument("--data", default="hf/game-training-v2.1/commands")
    parser.add_argument("--output", required=True)
    parser.add_argument("--trial-batches", type=int, default=20)
    parser.add_argument("--epochs", type=int, default=1)
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--accumulate", type=int, default=4)
    parser.add_argument("--rank", type=int, default=16)
    parser.add_argument("--learning-rate", type=float, default=2e-4)
    parser.add_argument("--dtype", choices=["bfloat16", "float32"], default="bfloat16")
    parser.add_argument("--max-length", type=int, default=512)
    parser.add_argument("--audit-only", action="store_true")
    parser.add_argument("--completion-logits", action="store_true", help="Exact answer loss with vocabulary logits only at supervised positions")
    args = parser.parse_args()
    if min(args.batch_size, args.accumulate, args.rank, args.trial_batches, args.max_length, args.epochs) < 1:
        parser.error("batch size, accumulation, rank, trial batches and max length must be positive")
    output = Path(args.output)
    if any((output / name).exists() for name in ["adapters.safetensors", "plan.json", "token-audit.json"]):
        raise SystemExit("Adapter output already exists; choose a different --output directory")
    output.mkdir(parents=True, exist_ok=True)
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    import mlx.core as mx
    import mlx.nn as nn
    import numpy as np
    import mlx.optimizers as optim
    from mlx.utils import tree_flatten
    from mlx_lm import load
    from mlx_lm.tuner.callbacks import TrainingCallback
    from mlx_lm.tuner.trainer import TrainingArgs, train
    from mlx_lm.tuner.utils import linear_to_lora_layers
    from mlx_batches import complete_batches
    from functools import partial
    batch_iterator = partial(complete_batches, accumulation=args.accumulate)

    if not mx.metal.is_available():
        raise SystemExit("Metal GPU unavailable; refusing an unexpected CPU training run")
    mx.set_default_device(mx.gpu)
    mx.random.seed(350)
    np.random.seed(350)
    started = time.perf_counter()
    model, tokenizer = load(str(Path(args.base)))
    model.set_dtype(getattr(mx, args.dtype))
    train_rows, train_stats = tokenize_rows(Path(args.data) / "train.jsonl", tokenizer, args.max_length, not args.audit_only)
    val_rows, val_stats = tokenize_rows(Path(args.data) / "valid.jsonl", tokenizer, args.max_length, not args.audit_only)
    dataset_manifest = Path(args.data).parent / "manifest.json"
    provenance = {"base_model": str(Path(args.base).resolve()), "base_sha256": file_hash(Path(args.base) / "model.safetensors"),
                  "seed": 350, "numpy_shuffle_seed": 350, "max_sequence_length": args.max_length,
                  "loss_precision": "float32", "padding_in_loss": False,
                  "data_sha256": {name: file_hash(Path(args.data) / name) for name in ["train.jsonl", "valid.jsonl"]},
                  "source_sha256": {name: file_hash(name) for name in [__file__, "scripts/mlx_batches.py", "scripts/convert-mlx-granite-lora.py"]}}
    if dataset_manifest.exists():
        provenance["dataset_manifest"] = json.loads(dataset_manifest.read_text())
    if args.audit_only:
        audit = {"train": train_stats, "validation": val_stats, "tasks": {}, **provenance}
        for split in ["train", "validation", "test", "fresh", "blind"]:
            source = Path(args.data).parent / (split + ".jsonl")
            if not source.exists():
                continue
            grouped = {}
            for line in source.read_text().splitlines():
                row = json.loads(line)
                full = tokenizer.apply_chat_template(row["messages"], tokenize=True, add_generation_prompt=False)
                if hasattr(full, "keys"):
                    full = full["input_ids"]
                grouped.setdefault(row["task"], []).append(len(full))
            for task, values in grouped.items():
                values.sort()
                audit["tasks"][split + "/" + task] = {"examples": len(values), "p50": statistics.median(values),
                    "p95": values[math.ceil(len(values) * .95) - 1], "max": max(values),
                    "over_limits": {str(n): sum(v > n for v in values) for n in [256,512,1024,2048]}}
        (output / "token-audit.json").write_text(json.dumps(audit, indent=2) + "\n")
        print(json.dumps({"train": train_stats, "validation": val_stats, "tasks": audit["tasks"]}), flush=True)
        return
    effective_batch = args.batch_size * args.accumulate
    epoch_updates = math.ceil(len(train_rows) / effective_batch)
    epoch_batches = epoch_updates * args.accumulate
    full_updates = epoch_updates * args.epochs
    full_batches = epoch_batches * args.epochs
    batches = full_batches if args.phase == "full" else math.ceil(args.trial_batches / args.accumulate) * args.accumulate
    updates = batches // args.accumulate
    lora = {"rank": args.rank, "scale": 2.0, "dropout": 0.05,
            "keys": ["self_attn.q_proj", "self_attn.v_proj"]}
    config = {"model": str(Path(args.base).resolve()), "fine_tune_type": "lora",
              "num_layers": len(model.layers), "lora_parameters": lora}
    model.freeze()
    linear_to_lora_layers(model, config["num_layers"], lora)
    mx.eval(model.parameters())
    parameters = dict(tree_flatten(model.trainable_parameters()))
    if not parameters or any(not (k.endswith(".lora_a") or k.endswith(".lora_b")) for k in parameters):
        raise ValueError("Unexpected trainable parameters; base model must remain frozen")
    warmup = min(10, max(1, updates // 10))
    schedule = optim.join_schedules([
        optim.linear_schedule(0.0, args.learning_rate, warmup),
        optim.cosine_decay(args.learning_rate, max(1, updates - warmup), end=args.learning_rate * 0.1),
    ], [warmup])
    optimizer = optim.AdamW(learning_rate=schedule, weight_decay=0.01)
    def full_answer_loss(active, batch, lengths):
        logits = active(batch[:, :-1]).astype(mx.float32)
        steps = mx.arange(1, logits.shape[1] + 1)[None, :]
        mask = (steps >= lengths[:, 0:1]) & (steps < lengths[:, 1:2])
        count = mask.sum()
        return (nn.losses.cross_entropy(logits, batch[:, 1:]) * mask).sum() / mx.maximum(count, 1), count

    loss_options = {"loss": full_answer_loss}
    loss_check = None
    if args.completion_logits:
        if not model.args.tie_word_embeddings:
            raise ValueError("Completion logits currently require Granite's tied embeddings")
        reply_width = max(len(ids) - offset for ids, offset in train_rows + val_rows)

        def answer_loss(active, batch, lengths):
            hidden = active.model(batch[:, :-1])
            positions = lengths[:, 0:1] - 1 + mx.arange(reply_width)[None, :]
            safe = mx.clip(positions, 0, hidden.shape[1] - 1)
            selected = mx.take_along_axis(hidden, safe[:, :, None], axis=1)
            logits = (active.model.embed_tokens.as_linear(selected) / active.logits_scaling).astype(mx.float32)
            targets = mx.take_along_axis(batch[:, 1:], safe, axis=1)
            mask = (positions >= 0) & (positions < lengths[:, 1:2] - 1)
            count = mask.sum()
            return (nn.losses.cross_entropy(logits, targets).astype(mx.float32) * mask).sum() / mx.maximum(count, 1), count

        probe, lengths = next(batch_iterator(train_rows[:8], args.batch_size, args.max_length))
        model.eval()
        reference, _ = full_answer_loss(model, probe, lengths)
        reduced, _ = answer_loss(model, probe, lengths)
        mx.eval(reference, reduced)
        loss_check = {"reference": reference.item(), "completion_only": reduced.item()}
        if abs(loss_check["reference"] - loss_check["completion_only"]) > .03:
            raise ValueError("Completion-only loss failed parity check")
        loss_options["loss"] = answer_loss
    (output / "adapter_config.json").write_text(json.dumps(config, indent=2) + "\n")
    reports = []

    class Recorder(TrainingCallback):
        def write(self, kind, info):
            event = {"kind": kind, "wall_seconds": time.perf_counter() - started, **info}
            reports.append(event)
            with (output / "metrics.jsonl").open("a") as stream:
                stream.write(json.dumps(event) + "\n")

        def on_train_loss_report(self, info):
            self.write("train", info)
            if not math.isfinite(info["train_loss"]):
                raise FloatingPointError("Non-finite training loss; refusing to continue or export this adapter")

        def on_val_loss_report(self, info):
            self.write("validation", info)
            if not math.isfinite(info["val_loss"]):
                raise FloatingPointError("Non-finite validation loss; refusing to continue or export this adapter")

    plan = {**provenance, "phase": args.phase, "device": mx.metal.device_info(), "mlx": importlib.metadata.version("mlx"),
            "mlx_lm": importlib.metadata.version("mlx-lm"), "train": train_stats, "validation": val_stats,
            "dtype": args.dtype, "batch_size": args.batch_size, "accumulate": args.accumulate, "minibatches": batches,
            "optimizer_updates": updates, "full_minibatches": full_batches, "lora": lora,
            "epochs": args.epochs, "minibatches_per_epoch": epoch_batches,
            "sampling": "all rows once per epoch, masked dummy rows/batches complete accumulation",
            "trainable_parameters": sum(p.size for p in parameters.values()),
            "completion_logits": args.completion_logits, "loss_parity_check": loss_check,
            "setup_seconds": time.perf_counter() - started}
    (output / "plan.json").write_text(json.dumps(plan, indent=2) + "\n")
    print(json.dumps({k:v for k,v in plan.items() if k != "dataset_manifest"}), flush=True)
    training_started = time.perf_counter()
    train(model, optimizer, train_rows, val_rows,
          args=TrainingArgs(batch_size=args.batch_size, iters=batches, val_batches=2 if args.phase == "trial" else -1,
                            steps_per_report=10, steps_per_eval=epoch_batches if args.phase == "full" else full_batches + 1,
                            steps_per_save=epoch_batches if args.phase == "full" else batches,
                            max_seq_length=args.max_length, adapter_file=str(output / "adapters.safetensors"),
                            grad_accumulation_steps=args.accumulate), training_callback=Recorder(), iterate_batches=batch_iterator, **loss_options)
    mx.save_safetensors(str(output / "adapters.safetensors"), dict(tree_flatten(model.trainable_parameters())))
    warm_rates = [r["iterations_per_second"] for r in reports if r["kind"] == "train" and r["iteration"] > 10]
    measured = statistics.median(warm_rates) if warm_rates else None
    summary = {**plan, "training_and_validation_seconds": time.perf_counter() - training_started,
               "total_seconds": time.perf_counter() - started, "warm_minibatches_per_second": measured,
               "estimated_full_training_seconds": full_batches / measured if measured else None,
               "peak_mlx_memory_gb": mx.get_peak_memory() / 1e9,
               "output": str(output.resolve())}
    (output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps({k:v for k,v in summary.items() if k != "dataset_manifest"}), flush=True)


if __name__ == "__main__":
    main()
