"""Deploy only the staged, uniquely named LFM test resources. Save exact SIDs."""
import json
import re
import subprocess
import urllib.request
from pathlib import Path

stage=Path('/private/tmp/twilio-lfm-native-probe')
plan=json.loads((stage/'plan.json').read_text())
license_text=urllib.request.urlopen('https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF/resolve/657e078c94084481950a2d555a941481f715536b/LICENSE',timeout=30).read()
for h in plan['helpers']:
    folder=Path(h['path'])
    (folder/'assets/LICENSE.txt').write_bytes(license_text)
    if h.get('serviceSid'):
        continue
    command=['twilio','serverless:deploy','--cwd',str(folder),'--profile','Andrew','--environment','probe','--runtime','node24','-o','json']
    result=subprocess.run(command,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    (folder/'deploy.log').write_text(result.stdout)
    info=folder/'.twiliodeployinfo'
    if result.returncode or not info.exists():
        print(result.stdout[-2500:],flush=True)
        raise SystemExit(f"Helper deployment failed: {h['name']}")
    metadata=next(iter(json.loads(info.read_text()).values()))
    h['serviceSid']=metadata['serviceSid']
    match=re.search(r'^domain\s+(\S+)',result.stdout,re.M)
    if not match: raise RuntimeError('Missing helper domain in CLI output')
    h['domain']=match.group(1)
    (stage/'plan.json').write_text(json.dumps(plan,indent=2))
    print(json.dumps({'deployed':h['name'],'sid':h['serviceSid'],'domain':h['domain']}),flush=True)

manifest_file=Path(plan['main'])/'assets/manifest.private.json'
manifest=json.loads(manifest_file.read_text())
manifest['model']=[{k:v for k,v in part.items() if k not in ('helper','name')} |
    {'url':'https://'+plan['helpers'][part['helper']]['domain']+'/'+part['name']} for part in plan['parts']]
manifest_file.write_text(json.dumps(manifest,indent=2))
result=subprocess.run(['twilio','serverless:deploy','--cwd',plan['main'],'--service-sid',plan['serviceSid'],
    '--profile','Andrew','--environment','probe','--runtime','node24','-o','json'],text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
(stage/'main/deploy.log').write_text(result.stdout)
if result.returncode:
    print(result.stdout[-2500:],flush=True)
    raise SystemExit('Main deployment failed')
print(json.dumps({'mainDeployed':plan['serviceSid'],'domain':plan['domain']}),flush=True)
