import importlib.util
from pathlib import Path
import unittest

import numpy as np

spec = importlib.util.spec_from_file_location("mlx_adapter_conversion", Path(__file__).resolve().parents[1] / "scripts/convert-mlx-granite-lora.py")
conversion = importlib.util.module_from_spec(spec)
spec.loader.exec_module(conversion)


class ConversionTests(unittest.TestCase):
    def test_transposed_peft_pair_preserves_scaled_mlx_update(self):
        a = np.arange(10, dtype=np.float32).reshape(5, 2) / 10
        b = np.arange(6, dtype=np.float32).reshape(2, 3) / 7
        prefix = "model.layers.0.self_attn.q_proj"
        result = conversion.convert({prefix + ".lora_a": a, prefix + ".lora_b": b},
                                    {"lora_parameters": {"rank": 2, "scale": 3}})
        peft_a = result["base_model.model." + prefix + ".lora_A.weight"]
        peft_b = result["base_model.model." + prefix + ".lora_B.weight"]
        np.testing.assert_allclose(3 * (a @ b), (3 * (peft_b @ peft_a)).T)

    def test_incomplete_and_unsupported_pairs_are_rejected(self):
        config = {"lora_parameters": {"rank": 2, "scale": 3}}
        with self.assertRaisesRegex(ValueError, "Missing LoRA"):
            conversion.convert({"model.layers.0.self_attn.q_proj.lora_a": np.zeros((5, 2))}, config)
        with self.assertRaisesRegex(ValueError, "Unexpected adapter"):
            conversion.convert({"model.layers.0.mlp.gate_proj.lora_a": np.zeros((5, 2))}, config)
        with self.assertRaisesRegex(ValueError, "Non-finite adapter"):
            conversion.convert({"model.layers.0.self_attn.q_proj.lora_a": np.full((5, 2), np.nan)}, config)


if __name__ == "__main__":
    unittest.main()
