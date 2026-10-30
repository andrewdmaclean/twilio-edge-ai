"""Export original DistilQwen2.5-0.5B weights to cached, weight-only INT4 ONNX.

Builds the standard Qwen2 dense decoder graph with PyTorch (no stored weight copy),
then streams the original safetensors and quantizes each matrix with ONNX Runtime.
Embedding lookup and LM head are separately quantized. Biases/norms stay FP32.
All weight tensors are external data; only last-token logits are computed.
This is a project export, not a publisher-supplied ONNX artifact.
"""
import copy
import gc
import hashlib
import json
import logging
import math
from pathlib import Path
import struct

import numpy as np
import onnx
from onnx import helper, numpy_helper, external_data_helper
from onnxruntime.quantization.matmul_nbits_quantizer import DefaultWeightOnlyQuantConfig, MatMulNBitsQuantizer
import requests
import torch
from torch import nn
from torch.nn import functional as F

ROOT = Path('hf/distilqwen')
OUT = ROOT / 'onnx'
OUT.mkdir(exist_ok=True)
c = json.loads((ROOT / 'config.json').read_text())
manifest = json.loads((ROOT / 'source-manifest.json').read_text())
assert c['architectures'] == ['Qwen2ForCausalLM'] and c['tie_word_embeddings']
H, N, KV, L = c['hidden_size'], c['num_attention_heads'], c['num_key_value_heads'], c['num_hidden_layers']
D = H // N

def linear(out, bias=False):
    return nn.Linear(H, out, bias=bias, device='meta')

class Norm(nn.Module):
    def __init__(self):
        super().__init__()
        self.weight = nn.Parameter(torch.empty(H, device='meta'))
    def forward(self, x):
        return x * torch.rsqrt(x.square().mean(-1, keepdim=True) + c['rms_norm_eps']) * self.weight

class Decoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.self_attn = nn.Module()
        self.self_attn.q_proj = linear(N * D, True)
        self.self_attn.k_proj = linear(KV * D, True)
        self.self_attn.v_proj = linear(KV * D, True)
        self.self_attn.o_proj = linear(H)
        self.input_layernorm = Norm()
        self.post_attention_layernorm = Norm()
        self.mlp = nn.Module()
        self.mlp.gate_proj = linear(c['intermediate_size'])
        self.mlp.up_proj = linear(c['intermediate_size'])
        self.mlp.down_proj = nn.Linear(c['intermediate_size'], H, bias=False, device='meta')

class QwenGraph(nn.Module):
    def __init__(self):
        super().__init__()
        self.model = nn.Module()
        self.model.embed_tokens = nn.Embedding(c['vocab_size'], H, device='meta')
        self.model.layers = nn.ModuleList([Decoder() for _ in range(L)])
        self.model.norm = Norm()
        self.register_buffer('inv_freq', torch.empty(D // 2, device='meta'))
    def forward(self, input_ids, attention_mask, position_ids, *past):
        x = self.model.embed_tokens(input_ids)
        batch, seq = input_ids.shape
        angles = position_ids.unsqueeze(-1).float() * self.inv_freq
        angles = torch.cat((angles, angles), dim=-1).unsqueeze(1)
        cos, sin = angles.cos(), angles.sin()
        def rotate(t):
            return torch.cat((-t[..., D // 2:], t[..., :D // 2]), dim=-1)
        present = []
        for i, layer in enumerate(self.model.layers):
            residual = x
            norm = layer.input_layernorm(x)
            a = layer.self_attn
            q = a.q_proj(norm).reshape(batch, seq, N, D).transpose(1, 2)
            k = a.k_proj(norm).reshape(batch, seq, KV, D).transpose(1, 2)
            v = a.v_proj(norm).reshape(batch, seq, KV, D).transpose(1, 2)
            q = q * cos + rotate(q) * sin
            k = k * cos + rotate(k) * sin
            k = torch.cat((past[i * 2], k), dim=2)
            v = torch.cat((past[i * 2 + 1], v), dim=2)
            present.extend((k, v))
            scores = torch.matmul(q, k.repeat_interleave(N // KV, dim=1).transpose(-1, -2)) / math.sqrt(D)
            key_positions = torch.arange(k.shape[2], device=x.device)
            allowed = (key_positions[None, None, None, :] <= position_ids[:, None, :, None]) & (attention_mask[:, None, None, :] > 0)
            probabilities = torch.softmax(scores.masked_fill(~allowed, float('-inf')), dim=-1)
            context = torch.matmul(probabilities, v.repeat_interleave(N // KV, dim=1))
            x = residual + a.o_proj(context.transpose(1, 2).reshape(batch, seq, H))
            residual = x
            norm = layer.post_attention_layernorm(x)
            x = residual + layer.mlp.down_proj(F.silu(layer.mlp.gate_proj(norm)) * layer.mlp.up_proj(norm))
        logits = F.linear(self.model.norm(x)[:, -1:, :], self.model.embed_tokens.weight)
        return (logits, *present)

logging.basicConfig(level=logging.ERROR)
torch.set_num_threads(1)
architecture = OUT / 'architecture.onnx'
input_names = ['input_ids', 'attention_mask', 'position_ids'] + [f'past_key_values.{i}.{s}' for i in range(L) for s in ['key', 'value']]
output_names = ['logits'] + [f'present.{i}.{s}' for i in range(L) for s in ['key', 'value']]
if not architecture.exists():
    graph = QwenGraph().to_empty(device='cpu').eval()
    graph.inv_freq = 1.0 / (c['rope_theta'] ** (torch.arange(0, D, 2).float() / D))
    dummy = (torch.tensor([[5, 6]]), torch.ones((1, 3), dtype=torch.int64), torch.tensor([[1, 2]]), *[torch.zeros((1, KV, 1, D)) for _ in range(2 * L)])
    axes = {'input_ids':{1:'sequence_length'}, 'attention_mask':{1:'total_sequence_length'}, 'position_ids':{1:'sequence_length'}}
    axes.update({name:{2:'past_sequence_length'} for name in input_names[3:]})
    axes.update({name:{2:'total_sequence_length'} for name in output_names[1:]})
    with torch.inference_mode():
        torch.onnx.export(graph, dummy, str(architecture), input_names=input_names, output_names=output_names, dynamic_axes=axes, export_params=False, do_constant_folding=False, opset_version=21, dynamo=False)
    del graph, dummy
    gc.collect()
model = onnx.load(architecture)
model.ir_version = 10
weights_inputs = {x.name for x in model.graph.input if x.name not in input_names}
print(f'Architecture: {len(model.graph.node)} nodes; {len(weights_inputs)} weight inputs', flush=True)

filename = next(f for f in manifest['siblings'] if f['rfilename'].endswith('.safetensors'))
url = f'https://huggingface.co/{manifest["id"]}/resolve/{manifest["sha"]}/{filename["rfilename"]}'
response = requests.get(url, stream=True, timeout=120)
response.raise_for_status()
response.raw.decode_content = True
sha = hashlib.sha256()
source_bytes = 0

def read_exact(size):
    global source_bytes
    chunks = []
    while size:
        chunk = response.raw.read(min(size, 8 * 1024 * 1024))
        if not chunk:
            raise EOFError('Unexpected end of safetensors')
        sha.update(chunk)
        source_bytes += len(chunk)
        chunks.append(chunk)
        size -= len(chunk)
    return b''.join(chunks)

length = struct.unpack('<Q', read_exact(8))[0]
assert length < 16 * 1024 * 1024
header = json.loads(read_exact(length))
tensors = sorted(((k,v) for k,v in header.items() if k != '__metadata__'), key=lambda x:x[1]['data_offsets'][0])
assert weights_inputs <= {name for name,_ in tensors} | {'inv_freq'}, weights_inputs - {name for name,_ in tensors}
replacements = {}
removed = set()
weight_path = OUT / 'model_q4.onnx_data'
data = weight_path.open('wb')

# Stream each quantized initializer immediately; the final graph holds only metadata.
def store(tensor):
    if not tensor.raw_data:
        tensor = numpy_helper.from_array(numpy_helper.to_array(tensor), tensor.name)
    raw = tensor.raw_data
    offset = data.tell()
    data.write(raw)
    result = copy.deepcopy(tensor)
    external_data_helper.set_external_data(result, location=weight_path.name, offset=offset, length=len(raw))
    result.ClearField('raw_data')
    model.graph.initializer.append(result)

qconfig = DefaultWeightOnlyQuantConfig(block_size=32, is_symmetric=True, bits=4, op_types_to_quantize=('MatMul','Gather'), quant_axes=(('MatMul',0),('Gather',1)))
def quantize_node(node, array):
    temp = helper.make_model(helper.make_graph([copy.deepcopy(node)], 'weight', [], [], [numpy_helper.from_array(np.ascontiguousarray(array), node.input[1] if node.op_type == 'MatMul' else node.input[0])]), opset_imports=[helper.make_opsetid('',21)])
    temp.ir_version = 10
    quantizer = MatMulNBitsQuantizer(temp, algo_config=qconfig)
    quantizer.process()
    for tensor in quantizer.model.model.graph.initializer:
        store(tensor)
    replacements[node.name] = list(quantizer.model.model.graph.node)

if 'inv_freq' in weights_inputs:
    inv = 1.0 / (c['rope_theta'] ** (np.arange(0,D,2,dtype=np.float32) / D))
    store(numpy_helper.from_array(inv.astype(np.float32), 'inv_freq'))
position = 0
try:
    for index, (name, info) in enumerate(tensors):
        begin,end = info['data_offsets']
        assert begin == position
        raw = read_exact(end-begin)
        if info['dtype'] == 'BF16':
            array = (np.frombuffer(raw,dtype='<u2').astype(np.uint32) << 16).view(np.float32)
        else:
            assert info['dtype'] in ('F16','F32')
            array = np.frombuffer(raw,dtype='<f2' if info['dtype']=='F16' else '<f4').astype(np.float32)
        array = array.reshape(info['shape'])
        if array.ndim == 2:
            consumed = False
            for transpose in [n for n in model.graph.node if n.op_type=='Transpose' and n.input[0]==name]:
                assert list(next(a.ints for a in transpose.attribute if a.name=='perm')) == [1,0]
                uses = [n for n in model.graph.node if n.op_type=='MatMul' and n.input[1]==transpose.output[0]]
                assert uses, f'Unsupported transpose use: {name}'
                for node in uses:
                    quantize_node(node, array.T)
                removed.add(transpose.name)
                consumed = True
            for node in [n for n in model.graph.node if n.op_type=='Gather' and n.input[0]==name]:
                quantize_node(node, array)
                consumed = True
            assert consumed, f'Unconsumed matrix {name}'
        else:
            store(numpy_helper.from_array(array, name))
        del raw,array
        position=end
        if index % 25 == 0:
            print(f'{index+1}/{len(tensors)} {name}',flush=True)
    assert source_bytes == filename['size']
    assert not response.raw.read(1)
    expected=filename.get('lfs',{}).get('sha256')
    if expected:
        assert sha.hexdigest()==expected, 'Source checksum mismatch'
finally:
    response.close()
    data.close()

nodes=[]
for node in model.graph.node:
    if node.name not in removed:
        nodes.extend(replacements.get(node.name,[node]))
del model.graph.node[:]
model.graph.node.extend(nodes)
remaining=[x for x in model.graph.input if x.name in input_names]
del model.graph.input[:]
model.graph.input.extend(remaining)
model.opset_import.append(helper.make_opsetid('com.microsoft',1))
known={x.name for x in model.graph.input} | {x.name for x in model.graph.initializer} | {o for n in model.graph.node for o in n.output}
missing={i for n in model.graph.node for i in n.input if i and i not in known}
assert not missing, missing
output=OUT / 'model_q4.onnx'
onnx.save_model(model,output)
onnx.checker.check_model(str(output))
(ROOT / 'onnx-export.json').write_text(json.dumps({'sourceRepository':manifest['id'],'sourceRevision':manifest['sha'],'sourceSHA256':sha.hexdigest(),'quantization':'ORT symmetric INT4, block 32, embedding lookup and LM head separately quantized; norms/biases FP32','exporter':'project Qwen2 dense decoder; last-token logits','torch':torch.__version__,'tensorCount':len(tensors),'graphBytes':output.stat().st_size,'weightBytes':weight_path.stat().st_size},indent=2))
print(output,weight_path.stat().st_size,flush=True)
