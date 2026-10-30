#!/usr/bin/env python3
"""CPU LoRA SFT for LFM2.5-350M on the reviewed game-tool dataset."""
import argparse
import json
from pathlib import Path

import torch
from torch.utils.data import Dataset
from transformers import AutoModelForCausalLM, AutoTokenizer, Trainer, TrainingArguments


class GameToolDataset(Dataset):
    def __init__(self, path, tokenizer, max_length):
        self.rows = []
        for line in Path(path).read_text().splitlines():
            row = json.loads(line)
            messages = row["messages"]
            prefix = tokenizer.apply_chat_template(
                messages[:-1], tools=row["tools"], tokenize=True,
                add_generation_prompt=True,
            )
            full = tokenizer.apply_chat_template(
                messages, tools=row["tools"], tokenize=True,
                add_generation_prompt=False,
            )
            prefix = prefix["input_ids"] if hasattr(prefix, "keys") else prefix
            full = full["input_ids"] if hasattr(full, "keys") else full
            if full[:len(prefix)] != prefix:
                raise ValueError(f"Chat template completion prefix mismatch: {messages[1]['content']}")
            if len(full) > max_length:
                raise ValueError(f"Example exceeds {max_length} tokens: {messages[1]['content']}")
            self.rows.append({"input_ids": full, "prompt_length": len(prefix)})
        if not self.rows:
            raise ValueError(f"Empty dataset: {path}")

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        row = self.rows[index]
        labels = [-100] * row["prompt_length"] + row["input_ids"][row["prompt_length"]:]
        return {"input_ids": row["input_ids"], "labels": labels}


class CompletionOnlyCollator:
    def __init__(self, pad_id):
        self.pad_id = pad_id

    def __call__(self, rows):
        width = max(len(row["input_ids"]) for row in rows)
        input_ids, labels, masks = [], [], []
        for row in rows:
            size = width - len(row["input_ids"])
            input_ids.append(row["input_ids"] + [self.pad_id] * size)
            labels.append(row["labels"] + [-100] * size)
            masks.append([1] * len(row["input_ids"]) + [0] * size)
        return {
            "input_ids": torch.tensor(input_ids, dtype=torch.long),
            "labels": torch.tensor(labels, dtype=torch.long),
            "attention_mask": torch.tensor(masks, dtype=torch.long),
        }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-model", default="hf/lfm2.5-350m")
    parser.add_argument("--data", default="data/lfm-game-tools")
    parser.add_argument("--output", default="hf/lfm-game-tools-lora")
    parser.add_argument("--epochs", type=float, default=5)
    parser.add_argument("--max-length", type=int, default=1024)
    args = parser.parse_args()
    try:
        from peft import LoraConfig, TaskType, get_peft_model
        import accelerate  # noqa: F401 - required by Transformers Trainer
    except ImportError as error:
        raise SystemExit("Install .venv/bin/pip install -r requirements-finetune.txt") from error

    base = Path(args.base_model)
    if not (base / "config.json").is_file() or not list(base.glob("*.safetensors")):
        raise SystemExit(f"Missing local Transformers checkpoint in {base}; run scripts/download-lfm-finetune-base.sh")
    data = Path(args.data)
    tokenizer = AutoTokenizer.from_pretrained(base, local_files_only=True)
    train = GameToolDataset(data / "train.jsonl", tokenizer, args.max_length)
    validation = GameToolDataset(data / "validation.jsonl", tokenizer, args.max_length)
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token

    model = AutoModelForCausalLM.from_pretrained(
        base, dtype=torch.float32, local_files_only=True, low_cpu_mem_usage=True,
    )
    model.config.use_cache = False
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    model.enable_input_require_grads()
    model = get_peft_model(model, LoraConfig(
        task_type=TaskType.CAUSAL_LM,
        r=8,
        lora_alpha=16,
        lora_dropout=0.05,
        target_modules="all-linear",
        bias="none",
    ))
    model.print_trainable_parameters()
    training = TrainingArguments(
        output_dir=args.output,
        num_train_epochs=args.epochs,
        per_device_train_batch_size=1,
        per_device_eval_batch_size=1,
        gradient_accumulation_steps=8,
        learning_rate=1e-4,
        warmup_ratio=0.05,
        weight_decay=0.01,
        optim="adamw_torch",
        eval_strategy="epoch",
        save_strategy="epoch",
        save_total_limit=2,
        logging_steps=5,
        report_to="none",
        use_cpu=True,
        gradient_checkpointing=True,
        remove_unused_columns=False,
        dataloader_pin_memory=False,
        seed=350,
    )
    trainer = Trainer(
        model=model,
        args=training,
        train_dataset=train,
        eval_dataset=validation,
        data_collator=CompletionOnlyCollator(tokenizer.pad_token_id),
    )
    trainer.train()
    trainer.save_model(args.output)
    tokenizer.save_pretrained(args.output)
    print(json.dumps({"adapter": str(Path(args.output).resolve()), "trainExamples": len(train), "validationExamples": len(validation)}))


if __name__ == "__main__":
    main()
