"""Stage both engines in one Function. No cloud mutations or runtime HF downloads."""
from pathlib import Path
import json
import shutil
import zipfile
import hashlib

repo=Path(__file__).resolve().parents[2]
source=Path('/private/tmp/twilio-lfm-native-probe/main')
stage=Path('/private/tmp/twilio-sequential-probe')
(stage/'functions').mkdir(parents=True,exist_ok=True)
(stage/'assets').mkdir(exist_ok=True)
for p in (source/'assets').iterdir():
    if p.name!='manifest.private.json': shutil.copyfile(p,stage/'assets'/p.name)
shutil.copyfile(source/'.env',stage/'.env'); (stage/'.env').chmod(0o600)
manifest=json.loads((source/'assets/manifest.private.json').read_text())
manifest.update({'context':256,'batch':64})
helper=json.loads((stage/'needle-helper.json').read_text())
parts=[]
model_bytes=(repo/'hf/needle3.cact').read_bytes()
for index, offset in enumerate(range(0,len(model_bytes),18_000_000)):
    chunk=model_bytes[offset:offset+18_000_000]
    parts.append({'url':f"https://{helper['domain']}/needle-{index:02d}.bin",'bytes':len(chunk)})
wheel=repo/'hf/cactus_needle-3.3.3-py3-none-manylinux2014_x86_64.whl'
with zipfile.ZipFile(wheel) as z:
    (stage/'assets/libneedle3.private.so').write_bytes(z.read('needle/libneedle3.so'))
manifest['needle']={'library':'/libneedle3.so','parts':parts,'sha256':hashlib.sha256(model_bytes).hexdigest()}
(stage/'assets/manifest.private.json').write_text(json.dumps(manifest,indent=2))
files={
    'llm.js':'experiments/twilio-sequential/llm.js',
    'native.private.js':'experiments/twilio-lfm-native/llm.js',
    'needle-worker.private.js':'experiments/twilio-sequential/needle-worker.cjs',
    'needle-binding.private.js':'functions/lib/needle.private.js',
    'game-tools.private.js':'experiments/twilio-sequential/game-tools.cjs',
}
for target,src in files.items(): shutil.copyfile(repo/src,stage/'functions'/target)
(stage/'package.json').write_text(json.dumps({'name':'twilio-sequential-needle-lfm','version':'0.1.0','private':True,'dependencies':{'koffi':'3.3.5'}}))
assert len(list((stage/'assets').iterdir()))<=50
assert all(p.stat().st_size<=10_000_000 for p in (stage/'assets').iterdir())
print(json.dumps({'stage':str(stage),'privateAssets':len(list((stage/'assets').iterdir())),'context':256,'needleParts':len(parts)}))
