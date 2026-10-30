"""Stream the original DistilQwen safetensors into a Q4_0 GGUF without a local FP16 copy.

Uses gguf's Qwen2 name mapping and Q4_0 quantizer. Matrix weights are Q4_0;
normalization weights and biases stay FP32. This is not a Q4_K_M conversion.
Requires the project's virtual environment with gguf 0.19.0 and requests.
"""
import hashlib
import json
import math
from pathlib import Path
import shutil
import struct

import gguf
import numpy as np
import requests

ROOT = Path('hf/distilqwen')
REPO = 'alibaba-pai/DistilQwen2.5-0.5B-Instruct'
ROOT.mkdir(parents=True, exist_ok=True)
session = requests.Session()

def get_json(url):
    response = session.get(url, timeout=60)
    response.raise_for_status()
    return response.json()

manifest_file = ROOT / 'source-manifest.json'
if manifest_file.exists():
    manifest = json.loads(manifest_file.read_text())
else:
    manifest = get_json(f'https://huggingface.co/api/models/{REPO}?blobs=true')
    manifest_file.write_text(json.dumps(manifest, indent=2))
revision = manifest['sha']
base = f'https://huggingface.co/{REPO}/resolve/{revision}'
for filename in ['config.json', 'tokenizer.json', 'tokenizer_config.json']:
    local = ROOT / filename
    if not local.exists():
        response = session.get(f'{base}/{filename}', timeout=60)
        response.raise_for_status()
        local.write_bytes(response.content)
config = json.loads((ROOT / 'config.json').read_text())
tokenizer = json.loads((ROOT / 'tokenizer.json').read_text())
tokenizer_config = json.loads((ROOT / 'tokenizer_config.json').read_text())
assert config['architectures'] == ['Qwen2ForCausalLM'], config['architectures']
weights = [f for f in manifest['siblings'] if f['rfilename'].endswith('.safetensors')]
assert len(weights) == 1, 'This converter supports one safetensors file only'
file = weights[0]
output = ROOT / 'DistilQwen2.5-0.5B-Instruct-Q4_0.gguf'
partial = output.with_suffix('.gguf.part')
if output.exists():
    print(output)
    raise SystemExit(0)
if shutil.disk_usage(ROOT).free < 500 * 1024 * 1024:
    raise SystemExit('Need at least 500 MiB of free disk space for output plus reserve')
response = session.get(f'{base}/{file["rfilename"]}', stream=True, timeout=120)
response.raise_for_status()
response.raw.decode_content = True
digest = hashlib.sha256()
read_bytes = 0

def read_exact(size):
    global read_bytes
    chunks = []
    remaining = size
    while remaining:
        chunk = response.raw.read(min(remaining, 8 * 1024 * 1024))
        if not chunk:
            raise EOFError('Unexpected end of safetensors download')
        digest.update(chunk)
        read_bytes += len(chunk)
        chunks.append(chunk)
        remaining -= len(chunk)
    return b''.join(chunks)

writer = None
try:
    header_size = struct.unpack('<Q', read_exact(8))[0]
    assert header_size < 16 * 1024 * 1024, 'Invalid safetensors header'
    header = json.loads(read_exact(header_size))
    tensors = sorted(((name, info) for name, info in header.items() if name != '__metadata__'), key=lambda x: x[1]['data_offsets'][0])
    writer = gguf.GGUFWriter(partial, 'qwen2')
    writer.add_name('DistilQwen2.5-0.5B-Instruct Q4_0')
    writer.add_file_type(gguf.LlamaFileType.MOSTLY_Q4_0)
    writer.add_quantization_version(gguf.GGML_QUANT_VERSION)
    writer.add_string('general.source.url', f'https://huggingface.co/{REPO}/tree/{revision}')
    writer.add_context_length(config['max_position_embeddings'])
    writer.add_embedding_length(config['hidden_size'])
    writer.add_block_count(config['num_hidden_layers'])
    writer.add_feed_forward_length(config['intermediate_size'])
    writer.add_head_count(config['num_attention_heads'])
    writer.add_head_count_kv(config['num_key_value_heads'])
    writer.add_layer_norm_rms_eps(config['rms_norm_eps'])
    writer.add_rope_freq_base(config['rope_theta'])
    writer.add_rope_dimension_count(config['hidden_size'] // config['num_attention_heads'])
    writer.add_tokenizer_model('gpt2')
    writer.add_tokenizer_pre('qwen2')
    vocab = tokenizer['model']['vocab']
    tokens = [f'[PAD{i}]' for i in range(config['vocab_size'])]
    types = [gguf.TokenType.UNUSED] * len(tokens)
    for token, index in vocab.items():
        tokens[index] = token
        types[index] = gguf.TokenType.NORMAL
    for token in tokenizer['added_tokens']:
        tokens[token['id']] = token['content']
        types[token['id']] = gguf.TokenType.CONTROL if token['special'] else gguf.TokenType.USER_DEFINED
    writer.add_token_list(tokens)
    writer.add_token_types(types)
    writer.add_token_merges([' '.join(m) if isinstance(m, list) else m for m in tokenizer['model']['merges']])
    writer.add_bos_token_id(config['bos_token_id'])
    writer.add_eos_token_id(config['eos_token_id'])
    writer.add_add_bos_token(False)
    writer.add_add_eos_token(False)
    writer.add_chat_template(tokenizer_config['chat_template'])
    mapping = gguf.get_tensor_name_map(gguf.MODEL_ARCH.QWEN2, config['num_hidden_layers'])
    plan = []
    for name, info in tensors:
        mapped = mapping.get_name(name, try_suffixes=('.weight', '.bias'))
        assert mapped is not None, f'Unmapped tensor: {name}'
        shape = info['shape']
        quant = len(shape) == 2 and shape[-1] % 32 == 0
        dtype = gguf.GGMLQuantizationType.Q4_0 if quant else gguf.GGMLQuantizationType.F32
        size = math.prod(shape) // 32 * 18 if quant else math.prod(shape) * 4
        writer.add_tensor_info(mapped, shape, np.dtype('float32'), size, raw_dtype=dtype)
        plan.append((name, info, mapped, dtype))
    writer.write_header_to_file()
    writer.write_kv_data_to_file()
    writer.write_ti_data_to_file()
    position = 0
    for index, (name, info, mapped, dtype) in enumerate(plan):
        begin, end = info['data_offsets']
        assert begin == position, 'Unexpected gaps in safetensors data'
        raw = read_exact(end - begin)
        if info['dtype'] == 'BF16':
            array = (np.frombuffer(raw, dtype='<u2').astype(np.uint32) << 16).view(np.float32)
        elif info['dtype'] in ('F16', 'F32'):
            array = np.frombuffer(raw, dtype='<f2' if info['dtype'] == 'F16' else '<f4').astype(np.float32)
        else:
            raise ValueError(f'Unsupported dtype {info["dtype"]}')
        array = array.reshape(info['shape'])
        converted = gguf.quantize(array, dtype)
        writer.write_tensor_data(converted)
        del raw, array, converted
        position = end
        if index % 25 == 0:
            print(f'{index + 1}/{len(plan)} {name}', flush=True)
    assert not response.raw.read(1), 'Unexpected trailing bytes'
    assert read_bytes == file['size'], (read_bytes, file['size'])
    expected = file.get('lfs', {}).get('sha256')
    if expected:
        assert digest.hexdigest() == expected, 'Source checksum mismatch'
    writer.close()
    writer = None
    partial.rename(output)
    (ROOT / 'conversion.json').write_text(json.dumps({'repository': REPO, 'revision': revision, 'sourceFile': file['rfilename'], 'sourceSHA256': digest.hexdigest(), 'output': str(output), 'outputBytes': output.stat().st_size, 'quantization': 'Q4_0 matrices, FP32 biases and normalization', 'tensorCount': len(plan), 'ggufVersion': '0.19.0'}, indent=2))
    print(output, output.stat().st_size, flush=True)
finally:
    response.close()
    if writer is not None:
        writer.close()
    partial.unlink(missing_ok=True)
