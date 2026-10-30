// One request, one native Needle instance, then process exit releases all its memory.
const fs = require('node:fs');
const start = performance.now();
const [bindingPath, toolsPath, libraryPath, modelPath, game, command] = process.argv.slice(2);
const mark = stage => fs.writeSync(2, JSON.stringify({ stage, ms: performance.now() - start }) + '\n');
try {
  mark('started');
  const binding = require(bindingPath);
  const spec = require(toolsPath);
  mark('bindingRequired');
  // Restrict this short-lived worker before Needle sizes its native thread pool.
  // Lambda exposes host CPUs despite granting only a fraction of their CPU time.
  if (process.platform === 'linux') {
    const koffi = require('koffi');
    const libc = koffi.load('libc.so.6');
    const get = libc.func('int sched_getaffinity(int pid, size_t size, _Out_ uint8_t *mask)');
    const set = libc.func('int sched_setaffinity(int pid, size_t size, const uint8_t *mask)');
    const allowed = Buffer.alloc(128);
    if (get(0, allowed.length, allowed) !== 0) throw new Error('Cannot read worker CPU affinity');
    const single = Buffer.alloc(128);
    const index = allowed.findIndex(byte => byte !== 0);
    if (index < 0) throw new Error('No allowed worker CPU');
    single[index] = allowed[index] & -allowed[index];
    if (set(0, single.length, single) !== 0) throw new Error('Cannot constrain worker CPU affinity');
    mark('singleCpuAffinity');
  }
  const needle = binding.create({ libPath: libraryPath, modelBytes: fs.readFileSync(modelPath),
    tools: spec.tools(game), system: spec.system, onProgress: mark });
  const loaded = performance.now();
  mark('modelAndToolsLoaded');
  const result = needle.complete(command, 96);
  mark('inferenceDone');
  console.log(JSON.stringify({ result, loadMs: loaded - start, inferenceMs: performance.now() - loaded,
    totalMs: performance.now() - start, maxRssKiB: process.resourceUsage().maxRSS, pid: process.pid }));
} catch (error) {
  console.error(String(error.stack)); process.exitCode = 1;
}
