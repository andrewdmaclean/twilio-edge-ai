"""Measure the exact isolated native-LFM test Function without logging its key."""
import json
from pathlib import Path
import time
import urllib.error
import urllib.parse
import urllib.request

stage=Path('/private/tmp/twilio-lfm-native-probe')
plan=json.loads((stage/'plan.json').read_text())
key=next(line.split('=',1)[1] for line in (Path(plan['main'])/'.env').read_text().splitlines() if line.startswith('PROBE_KEY='))
url='https://'+plan['domain']+'/llm'
output=Path('docs/benchmarks/twilio-lfm350-native.jsonl')
tests=[{'phase':'load'},{'phase':'chat','tokens':16},{'phase':'chat','tokens':16},
    {'phase':'chat','tokens':32,'say':'You are Pip. Your last shot went too far. The player says: "Too much power!" Reply briefly about your next try.'}]
loading_attempts=0
while tests:
    test=tests.pop(0)
    started=time.monotonic()
    request=urllib.request.Request(url,data=urllib.parse.urlencode({**test,'key':key}).encode())
    try:
        response=urllib.request.urlopen(request,timeout=25)
    except urllib.error.HTTPError as error:
        response=error
    body=response.read().decode()
    try:
        result=json.loads(body)
        if isinstance(result,str): result=json.loads(result)
    except ValueError: result={'rawBody':body[:1000]}
    record={'test':test,'httpStatus':response.status,'httpMs':(time.monotonic()-started)*1000,
        'invocationStatus':response.headers.get('x-twilio-invocation-status'),'result':result}
    line=json.dumps(record)
    with output.open('a') as f: f.write(line+'\n')
    print(line,flush=True)
    if test['phase']=='load' and result.get('status')=='loading':
        loading_attempts+=1
        if loading_attempts >= 5: break
        tests.insert(0,{'phase':'load'})
    elif test['phase']=='load' and (not body or result.get('error')):
        break
