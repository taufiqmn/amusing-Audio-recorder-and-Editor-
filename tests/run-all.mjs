// Runs every Node test. Requires ffmpeg on PATH for the encoder and loudness checks.
// Each file runs even if an earlier one fails; the exit code is non-zero if any check failed.
import { spawnSync } from 'node:child_process';
const files = ['dsp.test.mjs', 'enhance.test.mjs', 'encoders.test.mjs', 'engine.test.mjs', 'studio-io.test.mjs', 'studio-engine.test.mjs', 'autotune.test.mjs', 'voice-quality.test.mjs'];
let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, [new URL(f, import.meta.url).pathname], { encoding: 'utf8', maxBuffer: 1 << 26 });
  process.stdout.write(r.stdout || ''); if (r.stderr) process.stderr.write(r.stderr);
  const n = (r.stdout.match(/✗/g) || []).length;
  if (r.status !== 0 && !n) { console.log(`  ✗ ${f} exited with code ${r.status}`); failed++; }
  failed += n;
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
