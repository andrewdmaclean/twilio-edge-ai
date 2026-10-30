"""Include every example once per epoch, masking padding rows and accumulation-only empty batches."""
import math
import numpy as np

def batch_indices(lengths, batch_size, accumulation=1):
    indices = sorted(range(len(lengths)), key=lambda i: lengths[i])
    batches = [indices[i:i + batch_size] for i in range(0, len(indices), batch_size)]
    batches += [[] for _ in range((-len(batches)) % accumulation)]
    return batches

def complete_batches(dataset, batch_size, max_seq_length, loop=False, seed=None,
                     comm_group=None, accumulation=1):
    import mlx.core as mx
    if comm_group is not None and comm_group.size() != 1:
        raise ValueError("This local batching implementation supports one device")
    if not dataset:
        raise ValueError("Empty dataset")
    batches = batch_indices([len(row[0]) for row in dataset], batch_size, accumulation if loop else 1)
    rng = np.random.RandomState(seed) if seed is not None else np.random
    while True:
        real = [b for b in batches if b]
        ordered = [real[i] for i in rng.permutation(len(real))] + [b for b in batches if not b]
        for indices in ordered:
            rows = [dataset[i] for i in indices]
            # A two-token masked dummy has no supervised targets. It never repeats an actual example.
            rows += [([0, 0], 2) for _ in range(batch_size - len(rows))]
            longest = max(len(tokens) for tokens, _ in rows)
            if longest > max_seq_length:
                raise ValueError("Batch exceeds max length; refusing truncation")
            width = min(max_seq_length, 1 + 32 * math.ceil(longest / 32))
            data = np.zeros((batch_size, width), dtype=np.int32)
            lengths = []
            for i, (tokens, offset) in enumerate(rows):
                data[i, :len(tokens)] = tokens
                lengths.append((offset, len(tokens)))
            yield mx.array(data), mx.array(lengths)
        if not loop:
            break
