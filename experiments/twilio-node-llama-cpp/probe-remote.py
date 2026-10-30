"""Call only the isolated key-protected test Function; keep the key out of URLs/logs."""
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

url = sys.argv[1]
key_file = Path(sys.argv[2])
key = next(line.split('=', 1)[1] for line in key_file.read_text().splitlines() if line.startswith('PROBE_KEY='))
payload = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
payload['key'] = key
request = urllib.request.Request(url, data=urllib.parse.urlencode(payload).encode())
start = time.monotonic()
try:
    response = urllib.request.urlopen(request, timeout=25)
except urllib.error.HTTPError as error:
    response = error
body = response.read().decode()
try:
    result = json.loads(body)
except ValueError:
    result = {'rawBody': body[:1000]}
print(json.dumps({'httpStatus': response.status, 'httpMs': (time.monotonic()-start)*1000,
    'invocationStatus': response.headers.get('x-twilio-invocation-status'), 'result': result}))
