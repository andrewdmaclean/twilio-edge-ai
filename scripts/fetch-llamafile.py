"""Fetch the official llamafile release executable into the gitignored model directory."""
import json, pathlib, urllib.request
root = pathlib.Path('hf/runtime')
root.mkdir(parents=True, exist_ok=True)
req = urllib.request.Request('https://api.github.com/repos/mozilla-ai/llamafile/releases/tags/0.10.6', headers={'User-Agent': 'twilio-llm-benchmark'})
with urllib.request.urlopen(req, timeout=60) as response:
    release = json.load(response)
(root / 'llamafile-release.json').write_text(json.dumps(release, indent=2))
print('\n'.join(f'{a["name"]} {a["size"]}' for a in release['assets']), flush=True)
name = 'llamafile-' + release['tag_name'].lstrip('v') + '-thin'
asset = next(a for a in release['assets'] if a['name'] == name)
out = root / name
if not out.exists():
    partial = out.with_name(out.name + '.part')
    urllib.request.urlretrieve(asset['browser_download_url'], partial)
    partial.rename(out)
out.chmod(0o755)
print(out, flush=True)
