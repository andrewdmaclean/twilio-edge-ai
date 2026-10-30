import importlib.util
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from itertools import islice
import numpy as np
spec = importlib.util.spec_from_file_location('batches', 'scripts/mlx_batches.py')
batches = importlib.util.module_from_spec(spec)
spec.loader.exec_module(batches)

class BatchingTests(unittest.TestCase):
    def test_no_rows_dropped_or_repeated_and_accumulation_is_complete(self):
        for count in [1, 4, 5, 17, 1573]:
            plan = batches.batch_indices(list(range(count)), 4, 4)
            flattened = [i for group in plan for i in group]
            self.assertEqual(flattened, list(range(count)))
            self.assertEqual(len(plan) % 4, 0)
            self.assertTrue(all(len(group) <= 4 for group in plan))

    def test_partial_and_empty_batches_are_masked_without_losing_examples(self):
        dataset = [([i + 1] * (3 + i), 1) for i in range(5)]
        fake = SimpleNamespace(array=np.array)
        with patch.dict('sys.modules', {'mlx': SimpleNamespace(core=fake), 'mlx.core': fake}):
            stream = batches.complete_batches(dataset, 4, 64, loop=True, seed=350, accumulation=4)
            output = list(islice(stream, 8))
        for epoch in [output[:4], output[4:]]:
            seen = []
            for data, lengths in epoch:
                for ids, (offset, length) in zip(data, lengths):
                    if offset < length:
                        seen.append(int(ids[0]))
                    else:
                        self.assertEqual((offset, length), (2, 2))
            self.assertEqual(sorted(seen), [1, 2, 3, 4, 5])

if __name__ == '__main__':
    unittest.main()
