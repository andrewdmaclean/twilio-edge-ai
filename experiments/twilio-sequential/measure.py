"""Measure both native models in a single HTTP invocation after asset preparation."""
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

stage=Path('/private/tmp/twilio-sequential-probe')
key=next(line.split('=',1)[1] for line in (stage/'.env').read_text().splitlines() if line.startswith('PROBE_KEY='))
url='https://twilio-nlc-lfm-2601d6-3837-seq.twil.io/llm'
output=Path('docs/benchmarks/twilio-sequential.jsonl')
def invoke(data):
    start=time.monotonic()
    request=urllib.request.Request(url,data=urllib.parse.urlencode({**data,'key':key}).encode())
    try: response=urllib.request.urlopen(request,timeout=25)
    except urllib.error.HTTPError as error: response=error
    raw=response.read().decode()
    try:
        body=json.loads(raw)
        if isinstance(body,str): body=json.loads(body)
    except ValueError: body={'rawBody':raw[:1000]}
    record={'request':data,'httpStatus':response.status,'httpMs':(time.monotonic()-start)*1000,
        'invocationStatus':response.headers.get('x-twilio-invocation-status'),'result':body}
    line=json.dumps(record)
    with output.open('a') as f: f.write(line+'\n')
    print(line,flush=True)
    return record

for attempt in range(8):
    result=invoke({'phase':'prepare'})
    if result['httpStatus']!=200 or result['result'].get('error'):
        raise SystemExit('Preparation failed; inspect saved response')
    if result['result'].get('status')=='ready': break
else: raise SystemExit('Preparation did not complete in eight attempts')

tests=[
    {'phase':'needle','command':'fire at angle 45 power 70'},
    {'phase':'combined','command':'fire at angle 45 power 70'},
    {'phase':'combined','command':'fire at angle 40 power 80'},
    {'phase':'combined','game':'machine','command':'run the machine'},
]
for test in tests:
    result=invoke(test)
    if result['httpStatus']!=200 or result['result'].get('error') or result['result'].get('rawBody') is not None:
        break
