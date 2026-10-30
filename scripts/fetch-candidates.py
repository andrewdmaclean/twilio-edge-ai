"""Inspect GGUF candidates, or download one exact file at a recorded revision."""
import argparse
import hashlib
import json
import pathlib
import shutil
import urllib.request

REPOS = {
    'granite350-onnx': 'onnx-community/granite-4.0-h-350m-ONNX',
    'granite350': 'ibm-granite/granite-4.0-h-350m-GGUF',
    'liquid350-gguf': 'LiquidAI/LFM2.5-350M-GGUF',
    'danube': 'h2oai/h2o-danube3-500m-chat-GGUF',
    'qwen35': 'unsloth/Qwen3.5-0.8B-GGUF',
    'tinyllama': 'TheBloke/TinyLlama-1.1B-Chat-v1.0-GGUF',
    'gemma4': 'unsloth/gemma-4-E2B-it-GGUF',
}
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('candidate', nargs='?', choices=REPOS)
parser.add_argument('filename', nargs='?')
args = parser.parse_args()
if args.filename and not args.candidate:
    parser.error('A filename requires a candidate')
for key in ([args.candidate] if args.candidate else REPOS):
    repo = REPOS[key]
    root = pathlib.Path('hf') / key
    root.mkdir(parents=True, exist_ok=True)
    manifest = root / 'manifest.json'
    if manifest.exists():
        data = json.loads(manifest.read_text())
    else:
        with urllib.request.urlopen(f'https://huggingface.co/api/models/{repo}?blobs=true', timeout=60) as response:
            data = json.load(response)
        manifest.write_text(json.dumps(data, indent=2))
    if not args.filename:
        print(json.dumps({'repo': repo, 'sha': data['sha'], 'files': [
            {'name': f['rfilename'], 'size': f.get('size')}
            for f in data['siblings'] if any(t in f['rfilename'].lower()
                for t in ['q6_k', 'q4_k_m', 'q2_k', 'iq1'])]}, indent=2), flush=True)
        continue
    file = next((f for f in data['siblings'] if f['rfilename'] == args.filename), None)
    if file is None:
        raise SystemExit('File not present in the recorded repository revision')
    relative = pathlib.PurePosixPath(args.filename)
    if relative.is_absolute() or '..' in relative.parts:
        raise SystemExit('Invalid repository path')
    out = root / pathlib.Path(*relative.parts)
    out.parent.mkdir(parents=True, exist_ok=True)
    if not out.exists():
        required = file.get('size', 0) + 128 * 1024 * 1024
        if shutil.disk_usage(root).free < required:
            raise SystemExit(f'Not enough free disk: need {required / 1e6:.0f} MB including reserve')
        partial = out.with_name(out.name + '.part')
        try:
            urllib.request.urlretrieve(f'https://huggingface.co/{repo}/resolve/{data["sha"]}/{args.filename}', partial)
            if file.get('size') and partial.stat().st_size != file['size']:
                raise ValueError('Downloaded file size does not match the manifest')
            expected = file.get('lfs', {}).get('sha256')
            if expected:
                digest = hashlib.sha256()
                with partial.open('rb') as stream:
                    for block in iter(lambda: stream.read(1024 * 1024), b''):
                        digest.update(block)
                if digest.hexdigest() != expected:
                    raise ValueError('Downloaded file checksum does not match the manifest')
            partial.rename(out)
        finally:
            partial.unlink(missing_ok=True)
    print(out, flush=True)
