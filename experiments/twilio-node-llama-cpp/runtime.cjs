const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createGunzip } = require('node:zlib');
const { createHash } = require('node:crypto');
const tar = require('tar-stream');
let loading;
exports.loadRuntime = async function loadRuntime() {
  if (loading) return loading;
  loading = (async () => {
    const assets = Runtime.getAssets();
    const manifest = JSON.parse(fs.readFileSync(assets['/manifest.json'].path, 'utf8'));
    const root = '/tmp/nlc-runtime';
    const marker = path.join(root, 'ready.json');
    const signature = manifest.runtime.map(p => p.sha256).join(':');
    let ready = false;
    try { ready = JSON.parse(fs.readFileSync(marker, 'utf8')).signature === signature; } catch {}
    if (!ready) {
      fs.mkdirSync(root, { recursive: true });
      const extract = tar.extract();
      extract.on('entry', (header, stream, next) => {
        const dest = path.resolve(root, header.name);
        if (!dest.startsWith(root + '/') || !['file', 'directory'].includes(header.type)) {
          extract.destroy(new Error('Unexpected runtime archive entry'));
          return;
        }
        if (header.type === 'directory') {
          fs.mkdirSync(dest, { recursive: true });
          stream.on('end', next); stream.resume(); return;
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        pipeline(stream, fs.createWriteStream(dest, { mode: header.mode & 0o777 }))
          .then(() => next(), error => extract.destroy(error));
      });
      async function* chunks() {
        for (const part of manifest.runtime) {
          const hash = createHash('sha256');
          let bytes = 0;
          for await (const chunk of fs.createReadStream(assets[part.asset].path)) {
            hash.update(chunk); bytes += chunk.length; yield chunk;
          }
          if (bytes !== part.bytes || hash.digest('hex') !== part.sha256) throw new Error('Runtime asset integrity failure');
        }
      }
      await pipeline(Readable.from(chunks(), { objectMode: false }), createGunzip(), extract);
      fs.writeFileSync(marker, JSON.stringify({ signature }));
    }
    return import(pathToFileURL(path.join(root, 'node_modules/node-llama-cpp/dist/index.js')).href);
  })();
  try { return await loading; } catch (error) { loading = undefined; throw error; }
};
