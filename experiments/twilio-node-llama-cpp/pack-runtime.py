"""Pack installed JS dependencies and the pinned Linux CPU prebuilt for private assets."""
import hashlib
import io
import json
from pathlib import Path
import tarfile

root = Path(__file__).resolve().parent
repo = root.parent.parent
stage = Path('/private/tmp/twilio-nlc-lfm-probe')
assets = stage / 'assets'
assets.mkdir(parents=True, exist_ok=True)
archive = repo / 'hf/runtime/node-llama-cpp-cpu-runtime.tar.gz'
source = root / 'node_modules'
with tarfile.open(archive, 'w:gz') as out:
    for p in sorted(source.rglob('*')):
        rel = p.relative_to(source)
        if not p.is_file() or p.is_symlink() or '.bin' in rel.parts:
            continue
        if rel.parts[0] == '@node-llama-cpp':
            continue
        if rel.parts[0] == 'node-llama-cpp' and len(rel.parts) > 1 and rel.parts[1] == 'templates':
            continue
        if p.suffix == '.bundle':
            continue
        if p.suffix in ('.map', '.ts'):
            continue
        out.add(p, arcname='node_modules/' + rel.as_posix(), recursive=False)
    with tarfile.open(repo / 'hf/runtime/node-llama-cpp-linux-x64-3.22.2.tgz') as cpu:
        for member in cpu.getmembers():
            if not member.isfile():
                continue
            suffix = member.name.removeprefix('package/')
            if suffix.startswith('/') or '..' in Path(suffix).parts:
                raise ValueError('Unsafe archive path')
            member.name = 'node_modules/@node-llama-cpp/linux-x64/' + suffix
            out.addfile(member, cpu.extractfile(member))

parts = []
with archive.open('rb') as src:
    for index in range(100):
        chunk = src.read(9_000_000)
        if not chunk:
            break
        name = f'runtime-{index:02d}.bin'
        (assets / name.replace('.bin', '.private.bin')).write_bytes(chunk)
        parts.append({'asset': '/' + name, 'bytes': len(chunk), 'sha256': hashlib.sha256(chunk).hexdigest()})
manifest = {'version': 'node-llama-cpp 3.22.2 CPU', 'runtime': parts}
(assets / 'manifest.private.json').write_text(json.dumps(manifest, indent=2))
print(json.dumps({'archiveBytes': archive.stat().st_size, 'parts': len(parts), 'stage': str(stage)}))
