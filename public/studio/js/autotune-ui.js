// Autotune page: load a vocal (file or the recorder's timeline), analyse pitch in the worker, preview the
// correction curve live on a graph, render in the worker, A/B, undo, download, send back to the timeline.
import { NOTE_NAMES, SCALES, correctionCurve, AUTOTUNE_DEFAULTS, noteName } from './engine/autotune.js';
import { readHeader, WavWriter } from './io/io.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtDur = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/* ---------- hand-off store shared with the recorder (same origin) ---------- */
const HANDOFF_DB = 'amusing-handoff';
const hdb = () => new Promise((res, rej) => { const r = indexedDB.open(HANDOFF_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function handoff(op, key, val) {
  const d = await hdb();
  return new Promise((res, rej) => { const t = d.transaction('files', op === 'get' ? 'readonly' : 'readwrite'); const st = t.objectStore('files'); const r = op === 'get' ? st.get(key) : op === 'put' ? st.put(val, key) : st.delete(key); t.oncomplete = () => { d.close(); res(r.result); }; t.onerror = () => { d.close(); rej(t.error); }; });
}

/** Sample rate written in a compressed file's header, so decoding keeps it (0 = unknown). */
async function sniffRate(file) {
  const b = new Uint8Array(await file.slice(0, 65536).arrayBuffer()); const str = (o, n) => String.fromCharCode(...b.subarray(o, o + n));
  if (str(0, 4) === 'fLaC') return (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
  if (str(0, 4) === 'OggS') { for (let k = 0; k < 200; k++) { if (str(k, 7) === '\x01vorbis') return b[k + 12] | (b[k + 13] << 8) | (b[k + 14] << 16) | (b[k + 15] << 24); if (str(k, 8) === 'OpusHead') return 48000; } return 0; }
  let o = 0; if (str(0, 3) === 'ID3') o = 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | (b[9] & 127));
  for (let i = o; i < b.length - 4; i++) if (b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0) {
    const ver = (b[i + 1] >> 3) & 3, sri = (b[i + 2] >> 2) & 3, layer = (b[i + 1] >> 1) & 3; if (sri === 3 || layer === 0 || ver === 1) continue;
    return [[11025, 12000, 8000], null, [22050, 24000, 16000], [44100, 48000, 32000]][ver][sri];
  }
  return 0;
}

export function initAutotune({ toast, announce, codecs, download, FORMAT_LABEL, EXT }) {
  const AT = { file: null, name: '', src: null, track: null, key: null, curve: null, results: [], useCorr: true, fromTimeline: false, busy: false, rate: 0, nCh: 1 };
  const ctl = { key: $('#atKey'), scale: $('#atScale'), retune: $('#atRetune'), amount: $('#atAmount'), humanize: $('#atHumanize'), ref: $('#atRef') };
  ctl.key.innerHTML = NOTE_NAMES.map((n, i) => `<option value="${i}">${n}</option>`).join('');
  ctl.scale.value = 'chromatic';
  const fsel = $('#atFmt');
  for (const f of ['wav', 'flac', 'mp3', 'opus', 'ogg', 'm4a']) { if ((f === 'm4a' && !codecs.aac) || ((f === 'opus' || f === 'ogg') && !codecs.opus)) continue; const o = document.createElement('option'); o.value = f; o.textContent = FORMAT_LABEL[f]; fsel.appendChild(o); }
  fsel.value = 'wav';
  const params = () => ({ key: +ctl.key.value, scale: ctl.scale.value, retuneMs: +ctl.retune.value, amount: +ctl.amount.value, humanize: +ctl.humanize.value, ref: Math.max(400, Math.min(480, +ctl.ref.value || 440)) });
  const outs = () => {
    $('#atRetuneOut').textContent = +ctl.retune.value === 0 ? 'Instant (hard tune)' : `${ctl.retune.value} ms${+ctl.retune.value >= 200 ? ', natural' : ''}`;
    $('#atAmountOut').textContent = ctl.amount.value + '%'; $('#atHumanizeOut').textContent = ctl.humanize.value + '%';
  };
  outs();

  /* ---------- worker jobs ---------- */
  function job(mode, src, opts = {}, onProgress = () => {}) {
    const w = new Worker(new URL('./workers/job-worker.js', import.meta.url), { type: 'module' }); const id = 'at-' + Date.now();
    return new Promise((resolve, reject) => {
      w.onmessage = (e) => { const m = e.data; if (m.id !== id) return; if (m.type === 'progress') { onProgress(m.value, m.stage); return; } w.terminate(); m.type === 'error' ? reject(new Error(m.message)) : resolve(m); };
      w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'The worker stopped unexpectedly.')); };
      w.postMessage({ id, mode, src, opts });
    });
  }
  const bar = (f) => { $('#atBar').hidden = f === null; if (f !== null) $('#atBarFill').style.width = Math.round(f * 100) + '%'; };
  const status = (t) => { $('#atStatus').textContent = t; };
  function setBusy(b) { AT.busy = b; $('#atRun').disabled = b || !AT.track; $('#atDetect').disabled = b || !AT.track; $('#atPick').disabled = b; updateButtons(); }

  /* ---------- loading ---------- */
  async function load(file, { fromTimeline = false } = {}) {
    if (AT.busy || !file) return;
    stopAudio(); for (const r of AT.results) URL.revokeObjectURL(r.url); AT.results = []; if (AT.origUrl) URL.revokeObjectURL(AT.origUrl);
    Object.assign(AT, { file, name: file.name || 'Recording.wav', fromTimeline, track: null, curve: null, key: null });
    AT.origUrl = URL.createObjectURL(file); $('#atNotes').innerHTML = ''; draw(); updateButtons();
    setBusy(true); status(`Reading ${AT.name}…`); bar(0);
    try {
      const h = await readHeader(file).catch(() => null);
      if (h && h.frames > 0) { AT.src = { file }; AT.rate = h.fs; AT.nCh = Math.min(2, h.ch); }
      else {
        // compressed audio/video: decode once at the file's own rate, keep it as a float WAV for streaming
        const rate = (await sniffRate(file)) || 48000; const ab = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await file.arrayBuffer());
        const chs = Array.from({ length: Math.min(2, ab.numberOfChannels) }, (_, c) => ab.getChannelData(c));
        const w = new WavWriter(ab.sampleRate, chs.length, 32); w.write(chs); AT.src = { file: w.finish() }; AT.rate = ab.sampleRate; AT.nCh = chs.length;
      }
      status('Finding the pitch…');
      const m = await job('pitch', AT.src, { ref: params().ref }, (v) => bar(v));
      AT.track = m.track; AT.key = m.key;
      let voiced = 0; for (const f of AT.track.f0) if (f > 0) voiced++;
      const pct = (100 * voiced) / Math.max(1, AT.track.n);
      if (m.key.confidence > 0.5 && m.key.scale !== 'chromatic') { ctl.key.value = String(m.key.key); ctl.scale.value = m.key.scale; $('#atKeyOut').textContent = `Detected ${m.key.name} (confidence ${Math.round(m.key.confidence * 100)}%).`; }
      else $('#atKeyOut').textContent = 'Key unclear, so Chromatic (all notes) is used. Choose the key if you know it.';
      status(`${AT.name} · ${fmtDur(AT.track.duration)} · ${AT.rate / 1000} kHz · singing found in ${pct.toFixed(0)}% of the time.`);
      const notes = [];
      if (fromTimeline) notes.push('This recording came from your timeline. "Send to timeline" replaces it with the corrected version (Ctrl+Z in the recorder brings the original back).');
      if (pct < 20) notes.push('Very little clear singing was found. Autotune needs a solo voice; spoken word, music or noise are left as they are.');
      $('#atNotes').innerHTML = notes.map((n) => `<li>${esc(n)}</li>`).join('');
      announce('Pitch analysed. Adjust the settings and press Correct pitch.');
    } catch (e) { status(`This file could not be read: ${e.message || e}. Try WAV or MP3.`); AT.track = null; }
    finally { bar(null); setBusy(false); recompute(); }
  }

  /* ---------- live curve + graph ---------- */
  function recompute() { AT.curve = AT.track ? correctionCurve(AT.track, params()) : null; draw(); }
  function draw() {
    const cv = $('#atGraph'); const dpr = devicePixelRatio || 1, W = cv.clientWidth || 600, H = cv.clientHeight || 300;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.font = '11px Inter, system-ui, sans-serif'; g.textBaseline = 'middle';
    if (!AT.track || !AT.curve) { g.fillStyle = 'rgba(255,255,255,0.45)'; g.textAlign = 'center'; g.fillText(AT.busy ? 'Analysing…' : 'Load a vocal to see its pitch here.', W / 2, H / 2); return; }
    const { detected: d, corrected: c } = AT.curve, n = d.length; let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) if (!isNaN(d[i])) { lo = Math.min(lo, d[i], c[i]); hi = Math.max(hi, d[i], c[i]); }
    if (!isFinite(lo)) { g.fillStyle = 'rgba(255,255,255,0.45)'; g.textAlign = 'center'; g.fillText('No singing found in this recording.', W / 2, H / 2); return; }
    lo = Math.floor(lo) - 1; hi = Math.ceil(hi) + 1; if (hi - lo < 8) { const m = (hi + lo) / 2; lo = Math.floor(m - 4); hi = Math.ceil(m + 4); }
    const L = 38, x = (i) => L + ((W - L - 6) * i) / Math.max(1, n - 1), y = (m) => H - 8 - ((H - 16) * (m - lo)) / (hi - lo);
    const p = params(), pcs = SCALES[p.scale]; let lastY = Infinity;
    for (let m = lo; m <= hi; m++) {
      const inScale = pcs.includes((((m - p.key) % 12) + 12) % 12);
      g.strokeStyle = inScale ? 'rgba(139,92,246,0.42)' : 'rgba(255,255,255,0.06)'; g.lineWidth = 1; g.beginPath(); g.moveTo(L, y(m) + 0.5); g.lineTo(W, y(m) + 0.5); g.stroke();
      // label scale notes, skipping one when it would touch the label below (E/F, B/C are a semitone apart)
      if (inScale && lastY - y(m) >= 13) { g.fillStyle = (((m - p.key) % 12) + 12) % 12 === 0 ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.5)'; g.textAlign = 'right'; g.fillText(noteName(m), L - 6, y(m)); lastY = y(m); }
    }
    const line = (arr, style, w) => { g.strokeStyle = style; g.lineWidth = w; g.lineJoin = 'round'; g.beginPath(); let on = false; for (let i = 0; i < n; i++) { if (isNaN(arr[i])) { on = false; continue; } if (!on) { g.moveTo(x(i), y(arr[i])); on = true; } else g.lineTo(x(i), y(arr[i])); } g.stroke(); };
    line(d, 'rgba(255,255,255,0.5)', 1.2);
    const grad = g.createLinearGradient(0, 0, W, 0); grad.addColorStop(0, '#8b5cf6'); grad.addColorStop(0.55, '#ec4899'); grad.addColorStop(1, '#f59e0b');
    line(c, grad, 2);
    const a = cur(); if (a && a.duration && !a.paused) { const px = L + ((W - L - 6) * a.currentTime) / a.duration; g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1; g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.stroke(); }
  }
  addEventListener('resize', () => { if (!$('#page-autotune').hidden) draw(); });

  for (const el of Object.values(ctl)) el.addEventListener('input', () => { outs(); recompute(); });
  $('#atDetect').addEventListener('click', () => { if (!AT.key) return; if (AT.key.scale === 'chromatic') { toast('Not enough singing to find the key.'); return; } ctl.key.value = String(AT.key.key); ctl.scale.value = AT.key.scale; $('#atKeyOut').textContent = `Detected ${AT.key.name} (confidence ${Math.round(AT.key.confidence * 100)}%).`; recompute(); announce(`Key set to ${AT.key.name}.`); });

  /* ---------- render ---------- */
  $('#atRun').addEventListener('click', async () => {
    if (!AT.track || AT.busy) return; const p = params(); setBusy(true); status('Correcting the pitch…'); bar(0);
    try {
      const m = await job('autotune', AT.src, { params: p, track: AT.track }, (v) => bar(v));
      const r = { blob: m.blob, url: URL.createObjectURL(m.blob), params: p, rate: m.rate, frames: m.frames }; AT.results.push(r); AT.useCorr = true; setAB(true);
      const key = p.scale === 'chromatic' ? 'chromatic' : `${NOTE_NAMES[p.key]} ${p.scale}`;
      status(`Corrected (${key}, retune ${p.retuneMs ? p.retuneMs + ' ms' : 'instant'}, amount ${p.amount}%, humanize ${p.humanize}%). ${m.rate / 1000} kHz, ${fmtDur(m.frames / m.rate)}. Press Play and switch Original / Corrected.`);
      announce('Pitch corrected.');
    } catch (e) { status('Correction failed: ' + (e.message || e)); }
    finally { bar(null); setBusy(false); }
  });
  $('#atUndo').addEventListener('click', () => { const r = AT.results.pop(); if (!r) return; stopAudio(); URL.revokeObjectURL(r.url); AT.corrAudio = null; status(AT.results.length ? 'Went back to the previous correction.' : 'Back to the original recording.'); toast(AT.results.length ? 'Undone: previous correction restored.' : 'Undone: original restored.'); updateButtons(); });

  /* ---------- A/B playback ---------- */
  const latest = () => AT.results[AT.results.length - 1];
  function audioFor(corr) { const url = corr ? latest()?.url : AT.origUrl; if (!url) return null; const k = corr ? 'corrAudio' : 'origAudio'; if (!AT[k] || AT[k].dataset.url !== url) { AT[k]?.pause(); const a = new Audio(url); a.dataset.url = url; a.preload = 'auto'; a.onended = () => { $('#atPlay').textContent = '▶ Play'; draw(); }; AT[k] = a; } return AT[k]; }
  const cur = () => audioFor(AT.useCorr && !!latest());
  function stopAudio() { AT.origAudio?.pause(); AT.corrAudio?.pause(); $('#atPlay').textContent = '▶ Play'; }
  function setAB(corr) {
    const was = cur(), t = was?.currentTime || 0, playing = was && !was.paused; was?.pause(); AT.useCorr = corr;
    const a = cur(); if (a) { try { a.currentTime = t; } catch {} if (playing) a.play().catch(() => {}); }
    $$('[data-atab]').forEach((b) => b.setAttribute('aria-checked', String((b.dataset.atab === '1') === corr)));
  }
  $$('[data-atab]').forEach((b) => b.addEventListener('click', () => setAB(b.dataset.atab === '1')));
  let raf = 0; const tickDraw = () => { draw(); const a = cur(); if (a && !a.paused) raf = requestAnimationFrame(tickDraw); };
  $('#atPlay').addEventListener('click', () => { const a = cur(); if (!a) return; if (a.paused) { (AT.useCorr ? AT.origAudio : AT.corrAudio)?.pause(); a.play().then(() => { cancelAnimationFrame(raf); tickDraw(); }).catch(() => {}); $('#atPlay').textContent = '❚❚ Pause'; } else { a.pause(); $('#atPlay').textContent = '▶ Play'; } });
  function updateButtons() {
    const has = !!latest(); $('#atPlay').disabled = !AT.file; $('#atUndo').disabled = !has || AT.busy; $('#atDownload').disabled = !has || AT.busy; $('#atSend').disabled = !has || AT.busy;
    $$('[data-atab]').forEach((b) => { b.disabled = !has; }); if (!has) $$('[data-atab]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.atab === '0')));
    else $$('[data-atab]').forEach((b) => b.setAttribute('aria-checked', String((b.dataset.atab === '1') === AT.useCorr)));
  }

  /* ---------- download (re-encoded from the lossless result with the existing encoders) ---------- */
  const outName = (ext) => `${AT.name.replace(/\.[^.]+$/, '')}_autotuned.${ext}`.replace(/[\\/:*?"<>|]+/g, '-');
  $('#atDownload').addEventListener('click', async () => {
    const r = latest(); if (!r || AT.busy) return; const fmt = fsel.value; setBusy(true); status(`Saving as ${FORMAT_LABEL[fmt]}…`); bar(0);
    try {
      const m = await job('convert', { file: r.blob }, { format: fmt, bits: 24, kbps: fmt === 'opus' || fmt === 'ogg' ? 128 : 256, rate: 0, channels: 'auto', normalize: false, trim: false, tags: {} }, (v) => bar(v));
      download(m.blob, outName(EXT[fmt] || fmt)); status(`Saved ${outName(EXT[fmt] || fmt)} (${m.rate / 1000} kHz).`);
    } catch (e) { status('Saving failed: ' + (e.message || e)); }
    finally { bar(null); setBusy(false); }
  });

  /* ---------- send back to the recorder's timeline ---------- */
  $('#atSend').addEventListener('click', async () => {
    const r = latest(); if (!r) return; const msg = { type: 'autotune-result', blob: r.blob, name: outName('wav').replace(/\.wav$/, ''), replace: AT.fromTimeline, t: Date.now() };
    let acked = false; const bc = 'BroadcastChannel' in window ? new BroadcastChannel(HANDOFF_DB) : null;
    if (bc) { bc.onmessage = (e) => { if (e.data?.type === 'ack' && e.data.t === msg.t) acked = true; }; bc.postMessage(msg); await new Promise((res) => setTimeout(res, 900)); bc.close(); }
    if (acked) { toast('Sent to the recorder tab. Switch to it to hear the result.'); return; }
    // no recorder open: store it and open one, which picks it up on load
    try { await handoff('put', 'to-timeline', msg); } catch { toast('Could not hand the audio over. Download it and import it in the recorder instead.'); return; }
    window.open('../index.html#from-autotune', '_blank', 'noopener'); toast('Opened the recorder with the corrected audio.');
  });

  /* ---------- picking files ---------- */
  $('#atPick').addEventListener('click', (e) => { e.stopPropagation(); $('#atFile').click(); });
  $('#atFile').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) load(f); });
  const z = $('#dropAt');
  z.addEventListener('click', (e) => { if (e.target.closest('button, a')) return; $('#atFile').click(); });
  z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('over'); });
  z.addEventListener('dragleave', () => z.classList.remove('over'));
  z.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.remove('over'); const f = [...(e.dataTransfer.files || [])][0]; if (f) load(f); });

  async function onShow() {
    draw();
    // a recording handed over by the recorder (its Autotune button)
    // (the recorder opens this tab first and writes the audio a moment later, so wait for it briefly)
    const waiting = new URLSearchParams(location.search).get('from') === 'timeline';
    if (waiting) { history.replaceState(null, '', location.pathname + location.hash); status('Bringing your timeline over…'); }
    for (let i = 0; i < (waiting ? 50 : 1); i++) {
      try {
        const h = await handoff('get', 'to-autotune');
        if (h?.blob && Date.now() - (h.t || 0) < 30 * 60e3) { await handoff('delete', 'to-autotune'); await load(new File([h.blob], (h.name || 'Timeline') + '.wav', { type: 'audio/wav' }), { fromTimeline: true }); toast('Your timeline is loaded. Set the key, then press Correct pitch.'); return; }
      } catch { break; }
      if (waiting) await new Promise((r) => setTimeout(r, 300));
    }
    if (waiting) status('The timeline did not arrive. Go back to the recorder and press Autotune again, or choose a file.');
  }
  window.__autotune = { AT, load, params, recompute };
  return { onShow, load };
}
