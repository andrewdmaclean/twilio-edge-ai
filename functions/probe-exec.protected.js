// Deploy as a protected Function: Twilio validates the request signature.
// Answers "could a Function run llamafile (or any native binary) as a subprocess?" without
// uploading one: subprocess support, exec from /tmp, /tmp space, glibc, CPU speed, limits.
// Every check is independent and reports its own error, so one failure doesn't hide the rest.
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const TIMEOUT_MS = 2000;

function check(fn) {
  const t = performance.now();
  try {
    return { ok: true, value: fn(), ms: Math.round(performance.now() - t) };
  } catch (error) {
    return { ok: false, error: String(error.message || error).slice(0, 300), ms: Math.round(performance.now() - t) };
  }
}

const run = (file, args = []) => execFileSync(file, args, { timeout: TIMEOUT_MS, encoding: 'utf8' }).trim();
const read = (path) => fs.readFileSync(path, 'utf8').trim();

// Fixed integer workload; compare its ms against the same function run on the dev machine.
function cpuBench() {
  let x = 0;
  for (let i = 0; i < 50_000_000; i++) x = (x * 1103515245 + 12345) & 0x7fffffff;
  return x;
}

exports.handler = async function (context, event, callback) {
  const tmpScript = `${os.tmpdir()}/probe-exec-${process.pid}.sh`;
  const tmpTrue = `${os.tmpdir()}/probe-true-${process.pid}`;

  const result = {
    node: process.version,
    arch: process.arch,
    cpuCount: os.cpus().length,
    cpuModel: os.cpus()[0]?.model,
    tmpdir: os.tmpdir(),
    // Can we start a subprocess at all?
    spawnShell: check(() => run('/bin/sh', ['-c', 'echo ok'])),
    uname: check(() => run('/bin/uname', ['-a'])),
    glibc: check(() => run('/usr/bin/ldd', ['--version']).split('\n')[0]),
    osRelease: check(() => read('/etc/os-release').split('\n').filter((l) => /^(NAME|VERSION)=/.test(l))),
    // Is /tmp mounted noexec? A script and a real ELF copied there must both run.
    tmpMount: check(() => read('/proc/mounts').split('\n').filter((l) => / \/tmp /.test(l))),
    execScriptFromTmp: check(() => {
      fs.writeFileSync(tmpScript, '#!/bin/sh\necho script-ok\n', { mode: 0o755 });
      return run(tmpScript);
    }),
    execElfFromTmp: check(() => {
      fs.copyFileSync(fs.existsSync('/bin/true') ? '/bin/true' : '/usr/bin/true', tmpTrue);
      fs.chmodSync(tmpTrue, 0o755);
      run(tmpTrue);
      return 'elf-ok';
    }),
    tmpFree: check(() => {
      const s = fs.statfsSync(os.tmpdir());
      return { freeMB: Math.round((s.bavail * s.bsize) / 1e6), totalMB: Math.round((s.blocks * s.bsize) / 1e6) };
    }),
    limits: {
      memoryMax: check(() => read('/sys/fs/cgroup/memory.max')),
      memoryLimitV1: check(() => read('/sys/fs/cgroup/memory/memory.limit_in_bytes')),
      cpuMax: check(() => read('/sys/fs/cgroup/cpu.max')),
      memTotal: check(() => read('/proc/meminfo').split('\n')[0]),
      lambdaMemoryEnv: process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE || null,
    },
    cpuBenchMs: check(cpuBench).ms,
    memory: process.memoryUsage(),
  };

  for (const f of [tmpScript, tmpTrue]) {
    try {
      fs.unlinkSync(f);
    } catch {}
  }
  callback(null, result);
};
