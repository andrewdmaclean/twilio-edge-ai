// Deploy as a protected Function: Twilio validates the request signature.
// Reports observable limits only. Host RAM is NOT the Function memory allowance.
exports.handler = async function (context, event, callback) {
  const fs = require('node:fs');
  const os = require('node:os');
  const start = performance.now();
  const read = (path) => { try { return fs.readFileSync(path, 'utf8').trim(); } catch { return null; } };
  const limits = {
    memoryMax: read('/sys/fs/cgroup/memory.max'),
    memoryLimitBytes: read('/sys/fs/cgroup/memory/memory.limit_in_bytes'),
    cpuMax: read('/sys/fs/cgroup/cpu.max'),
  };
  let ort;
  try { ort = require('onnxruntime-node'); } catch (error) { return callback(error); }
  callback(null, {
    node: process.version, platform: process.platform, arch: process.arch,
    cpuCount: os.cpus().length, limits, memory: process.memoryUsage(),
    maxRSS: process.resourceUsage().maxRSS,
    ort: ort.env.versions, nativeLoadMs: Math.round(performance.now() - start),
    note: 'No model loaded. Missing cgroup data means the memory limit is unknown.',
  });
};
