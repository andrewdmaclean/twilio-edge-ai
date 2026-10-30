#!/usr/bin/env python3
"""LoRA SFT of IBM Granite-4.0-350M on the three game jobs (data from scripts/gen-granite-data.cjs).

Loss is on the assistant reply only. Rows are plain system/user/assistant chat (short system prompts, no tool
schemas); Granite's own chat template is applied. Uses the Apple GPU (MPS) when available, else CPU.
Usage: .venv/bin/python scripts/finetune-granite-games.py [--epochs 2] [--max-steps N]
"""
import argparse
import json
import time
from pathlib import Path

import torch
from torch.utils.data import Dataset
from transformers import AutoModelForCausalLM, AutoTokenizer, Trainer, TrainingArguments


class ChatDataset(Dataset):
    def __init__(self, path, tokenizer, max_length):
        self.rows = []
        for line in Path(path).read_text().splitlines():
            messages = json.loads(line)["messages"]
            prefix = tokenizer.apply_chat_template(messages[:-1], tokenize=True, add_generation_prompt=True)
            full = tokenizer.apply_chat_template(messages, tokenize=True, add_generation_prompt=False)
            prefix = prefix["input_ids"] if hasattr(prefix, "keys") else prefix
            full = full["input_ids"] if hasattr(full, "keys") else full
            if full[: len(prefix)] != prefix:
                raise ValueError(f"chat template prefix mismatch for: {messages[1]['content']!r}")
            if len(full) > max_length:
                raise ValueError(f"example longer than {max_length} tokens: {messages[1]['content']!r}")
            self.rows.append({"input_ids": full, "prompt_length": len(prefix)})

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, i):
        r = self.rows[i]
        return {"input_ids": r["input_ids"], "labels": [-100] * r["prompt_length"] + r["input_ids"][r["prompt_length"]:]}


class Collator:
    def __init__(self, pad_id):
        self.pad_id = pad_id

    def __call__(self, rows):
        width = max(len(r["input_ids"]) for r in rows)
        pad = lambda xs, v: xs + [v] * (width - len(xs))  # noqa: E731
        return {
            "input_ids": torch.tensor([pad(r["input_ids"], self.pad_id) for r in rows]),
            "labels": torch.tensor([pad(r["labels"], -100) for r in rows]),
            "attention_mask": torch.tensor([pad([1] * len(r["input_ids"]), 0) for r in rows]),
        }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-model", default="hf/granite-4.0-350m")
    ap.add_argument("--data", default="data/granite-games")
    ap.add_argument("--output", default="hf/granite-games-lora")
    ap.add_argument("--epochs", type=float, default=2)
    ap.add_argument("--max-steps", type=int, default=-1, help="limit steps for a quick smoke run")
    ap.add_argument("--max-length", type=int, default=512)
    args = ap.parse_args()
    from peft import LoraConfig, TaskType, get_peft_model

    base = Path(args.base_model)
    if not (base / "model.safetensors").is_file():
        raise SystemExit(f"Missing {base}/model.safetensors; run scripts/download-granite-base.sh")
    tok = AutoTokenizer.from_pretrained(base, local_files_only=True)
    if tok.pad_token_id is None:
        tok.pad_token = tok.eos_token
    train = ChatDataset(Path(args.data, "train.jsonl"), tok, args.max_length)
    val = ChatDataset(Path(args.data, "validation.jsonl"), tok, args.max_length)
    lengths = sorted(len(r["input_ids"]) for r in train.rows)
    print(json.dumps({"train": len(train), "validation": len(val), "tokens_median": lengths[len(lengths) // 2], "tokens_max": lengths[-1]}))

    mps = torch.backends.mps.is_available()
    model = AutoModelForCausalLM.from_pretrained(base, dtype=torch.float32, local_files_only=True)
    model.config.use_cache = False
    model = get_peft_model(model, LoraConfig(task_type=TaskType.CAUSAL_LM, r=16, lora_alpha=32, lora_dropout=0.05,
                                             target_modules="all-linear", bias="none"))
    model.print_trainable_parameters()
    training = TrainingArguments(
        output_dir=args.output,
        num_train_epochs=args.epochs,
        max_steps=args.max_steps,
        per_device_train_batch_size=4,
        per_device_eval_batch_size=4,
        gradient_accumulation_steps=4,
        learning_rate=2e-4,
        lr_scheduler_type="cosine",
        warmup_steps=10,
        weight_decay=0.01,
        eval_strategy="steps",
        eval_steps=50,
        save_strategy="steps",
        save_steps=50,
        save_total_limit=2,
        load_best_model_at_end=True,
        metric_for_best_model="eval_loss",
        logging_steps=10,
        report_to="none",
        use_cpu=not mps,
        dataloader_pin_memory=False,
        remove_unused_columns=False,
        seed=350,
    )
    trainer = Trainer(model=model, args=training, train_dataset=train, eval_dataset=val, data_collator=Collator(tok.pad_token_id))
    t = time.time()
    trainer.train()
    trainer.save_model(args.output)
    tok.save_pretrained(args.output)
    print(json.dumps({"adapter": str(Path(args.output).resolve()), "device": "mps" if mps else "cpu", "minutes": round((time.time() - t) / 60, 1)}))


if __name__ == "__main__":
    main()
