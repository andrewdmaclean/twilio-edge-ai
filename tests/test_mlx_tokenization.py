import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('training', 'scripts/train-granite-mlx.py')
training = importlib.util.module_from_spec(spec)
spec.loader.exec_module(training)

class Tokenizer:
    def apply_chat_template(self, messages, tokenize, add_generation_prompt):
        text = ''.join('<' + m['role'] + '>' + m['content'] + '</end>' for m in messages)
        if add_generation_prompt:
            text += '<assistant>'
        return list(text.encode())

class TokenizationTests(unittest.TestCase):
    def test_all_context_preserved_and_only_final_completion_is_supervised(self):
        messages = [{'role':'system','content':'rules'}, {'role':'user','content':'demo'},
                    {'role':'assistant','content':'demonstration'}, {'role':'system','content':'board'},
                    {'role':'user','content':'request'}, {'role':'assistant','content':'answer'}]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'rows.jsonl'
            path.write_text(json.dumps({'messages':messages}) + '\n')
            rows, stats = training.tokenize_rows(path, Tokenizer(), 512)
            ids, offset = rows[0]
            self.assertEqual(bytes(ids[offset:]), b'answer</end>')
            self.assertIn(b'demonstration', bytes(ids[:offset]))
            self.assertIn(b'board', bytes(ids[:offset]))
            self.assertEqual(stats['supervised_reply_tokens'], len(b'answer</end>'))
            with self.assertRaisesRegex(ValueError, 'refusing silent truncation'):
                training.tokenize_rows(path, Tokenizer(), 20)
            path.write_text(json.dumps({'messages':messages[:-1]}) + '\n')
            with self.assertRaisesRegex(ValueError, 'Final target'):
                training.tokenize_rows(path, Tokenizer(), 512)

if __name__ == '__main__':
    unittest.main()
