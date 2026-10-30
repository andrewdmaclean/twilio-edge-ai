"""Stage the existing native runtime and model chunks; do not deploy anything."""
import hashlib
import json
from pathlib import Path
import shutil

repo = Path(__file__).resolve().parents[2]
stage = Path('/private/tmp/twilio-lfm-native-probe')
stage.mkdir(exist_ok=True)
main = stage/'main'
(main/'assets').mkdir(parents=True, exist_ok=True)
(main/'functions').mkdir(exist_ok=True)
(main/'functions/llm.js').write_text((repo/'experiments/twilio-lfm-native/llm.js').read_text())
(main/'package.json').write_text(json.dumps({'name':'twilio-lfm-native-2601d6','version':'0.1.0','private':True,'dependencies':{}}))
shutil.copyfile('/private/tmp/twilio-nlc-lfm-probe/.env',main/'.env')
(main/'.env').chmod(0o600)
bundle = repo/'hf/llamacpp-bundle'
runtime = []
files = list(sorted(bundle.glob('*.gz')))
for p in files:
    assert p.stat().st_size < 10_000_000
    name=p.name[:-3]
    shutil.copyfile(p,main/'assets'/f'{name}.private.gz')
    runtime.append({'name':name,'asset':'/'+p.name})
helpers=[]; parts=[]
with (repo/'hf/liquid350-gguf/LFM2.5-350M-Q4_K_M.gguf').open('rb') as f:
    offset=0; index=0
    while chunk:=f.read(20_000_000):
        helper=index//2
        p=stage/f'w{helper+1}'
        if helper >= len(helpers):
            (p/'assets').mkdir(parents=True, exist_ok=True); (p/'functions').mkdir(exist_ok=True)
            name=f'twilio-lfm-2601d6-w{helper+1}'
            (p/'package.json').write_text(json.dumps({'name':name,'version':'0.1.0','private':True,'dependencies':{}}))
            (p/'functions/ping.js').write_text("exports.handler = (context, event, callback) => callback(null, 'Model assets');\n")
            helpers.append({'path':str(p),'name':name})
        name=f'weights-{index:02d}.bin'
        (p/'assets'/name).write_bytes(chunk)
        parts.append({'helper':helper,'name':name,'offset':offset,'bytes':len(chunk),'sha256':hashlib.sha256(chunk).hexdigest()})
        offset+=len(chunk); index+=1
manifest={'name':'LFM2.5-350M-Q4_K_M','build':'b11976','threads':1,'bundle':runtime,'model':[]}
(main/'assets/manifest.private.json').write_text(json.dumps(manifest,indent=2))
plan={'main':str(main),'serviceSid':'ZS451542c98490318e4c97c74971c9ca01','domain':'twilio-nlc-lfm-2601d6-3837-probe.twil.io','helpers':helpers,'parts':parts}
(stage/'plan.json').write_text(json.dumps(plan,indent=2))
print(json.dumps({'main':str(main),'helpers':len(helpers),'modelChunks':len(parts),'runtimeBytes':sum(p.stat().st_size for p in files)}))
