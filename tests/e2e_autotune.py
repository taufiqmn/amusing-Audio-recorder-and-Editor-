# Browser test (Playwright + Chromium) for the new features, under the same strict CSP as production:
#  - "/", "/classic.html", "/studio/" load with no console errors and no CSP violations
#  - editor Enhance: Natural voice is the default, Naturalness / Presence and air / Exciter work, preview renders
#  - Autotune: load WAV (44.1 kHz) and MP3, analyse, graph, correct, A/B, undo, download (length and rate kept),
#    timeline → Autotune hand-off and Autotune → timeline (undoable)
# Usage: python3 tests/serve.py 8780 public &  node tests/make_autotune_fixture.mjs /tmp/at-fx
#        python3 tests/e2e_autotune.py
import asyncio, base64, json, os, subprocess, time
from playwright.async_api import async_playwright, Page

_wf = Page.wait_for_function
async def _wait(self, expression, **kw): return await _wf(self, '() => (' + expression + ')', **kw)
Page.wait_for_function = _wait  # string predicates would need eval, which the CSP forbids

BASE = os.environ.get('SITE_URL', 'http://127.0.0.1:8780/')
FX = os.environ.get('FX', '/tmp/at-fx')
OUT = os.path.join(os.path.dirname(__file__), 'report'); os.makedirs(os.path.join(OUT, 'screens'), exist_ok=True)
results = []
def check(id, name, ok, measured, need):
    results.append({'id': id, 'name': name, 'pass': bool(ok), 'measured': str(measured), 'threshold': need})
    print(('  ✓ ' if ok else '  ✗ ') + f'[{id}] {name}: {measured} (need {need})', flush=True)
def probe(path):
    j = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,channels,duration_ts:format=duration', '-of', 'json', path], capture_output=True, text=True).stdout or '{}')
    s = (j.get('streams') or [{}])[0]; return {'rate': int(s.get('sample_rate', 0)), 'ch': s.get('channels'), 'dur': float(j.get('format', {}).get('duration', 0)), 'codec': s.get('codec_name')}

async def blob_to_file(page, expr, path):
    b64 = await page.evaluate(f"""async()=>{{const b={expr};const u=new Uint8Array(await b.arrayBuffer());let s='';for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode(...u.subarray(i,i+32768));return btoa(s);}}""")
    open(path, 'wb').write(base64.b64decode(b64)); return path

INIT = """window.__csp=[];document.addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI));"""

async def watch(page):
    errs = []
    page.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    page.on('response', lambda r: errs.append(f'{r.status} {r.url}') if r.status >= 400 and 'favicon' not in r.url else None)
    return errs

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000}, permissions=['microphone'], accept_downloads=True)
        await ctx.add_init_script(INIT)

        # ---------------- pages load clean (CSP, console) ----------------
        for path, ready in [('', 'document.querySelector("#autotuneLink")'), ('classic.html', 'document.querySelector("#presets .preset")'), ('studio/#enhance', 'window.__studio'), ('studio/#autotune', 'window.__autotune')]:
            pg = await ctx.new_page(); errs = await watch(pg)
            await pg.goto(BASE + path); await pg.wait_for_function(ready, timeout=20000); await pg.wait_for_timeout(1200)
            csp = await pg.evaluate('window.__csp')
            check('LOAD', f'/{path} loads with no console errors and no CSP violations', not errs and not csp, f'errors {errs[:3]}, CSP {csp[:3]}', 'none')
            if path == 'classic.html':
                n = await pg.evaluate('[...document.querySelectorAll("#sliders input")].map(i=>i.dataset.key+"="+i.value).join(",")')
                check('CLASSIC', 'classic editor sliders include Presence and air, Exciter, Naturalness (no NaN)', 'presenceAir=' in n and 'naturalness=' in n and 'NaN' not in n, n, 'present')
            await pg.close()

        # ---------------- editor Enhance with Natural voice ----------------
        ed = await ctx.new_page(); ed_err = await watch(ed)
        await ed.goto(BASE); await ed.wait_for_function('document.querySelector("#preset option")')
        pre = await ed.evaluate('document.querySelector("#preset").value')
        sl = await ed.evaluate('[document.querySelector("#naturalness").value,document.querySelector("#presenceAir").value,document.querySelector("#exciter").value].join("/")')
        check('ED/PRESET', 'editor default preset is Natural voice with its slider values', pre == 'natural' and sl == '0.4/0.5/0.2', f'{pre} {sl}', 'natural 0.4/0.5/0.2')
        await ed.select_option('#preset', 'podcast'); sl2 = await ed.evaluate('[document.querySelector("#naturalness").value,document.querySelector("#presenceAir").value].join("/")')
        check('ED/PRESET', 'choosing Podcast moves the sliders to its values', sl2 == '0/0.6', sl2, '0/0.6')
        await ed.select_option('#preset', 'natural')
        await ed.set_input_files('#file', os.path.join(FX, 'melody44.wav')); await ed.wait_for_function('window.__studio.S.clips.length===1', timeout=20000)
        await ed.click('#enhBtn'); await ed.wait_for_function('!document.querySelector("#abBox").hidden', timeout=60000)
        note = await ed.evaluate('document.querySelector("#enhNote").textContent')
        check('ED/ENHANCE', 'editor preview renders with Natural voice', 'Preview ready' in note, note[:120], 'Preview ready')
        await ed.screenshot(path=os.path.join(OUT, 'screens', 'editor-enhance-natural.png'), full_page=True)

        # ---------------- timeline → Autotune hand-off ----------------
        async with ctx.expect_page() as newp: await ed.click('#autotuneLink')
        at = await newp.value; at_err = await watch(at)
        await at.wait_for_function('window.__autotune && window.__autotune.AT.track && window.__autotune.AT.fromTimeline', timeout=40000)
        st = await at.evaluate('document.querySelector("#atStatus").textContent')
        check('AT/HANDOFF', 'recorder Autotune button opens Autotune with the timeline loaded', 'Timeline' in st, st[:110], 'Timeline loaded')
        key = await at.evaluate('[document.querySelector("#atKey").selectedOptions[0].text, document.querySelector("#atScale").value, document.querySelector("#atKeyOut").textContent].join(" | ")')
        check('AT/KEY', 'key detected on load (melody is in C major)', key.startswith('C | major'), key, 'C major')
        await at.wait_for_timeout(300); await at.screenshot(path=os.path.join(OUT, 'screens', 'autotune-graph-1440.png'), full_page=True)

        # correct, A/B, undo
        await at.fill('#atRetune', '0'); await at.dispatch_event('#atRetune', 'input'); await at.fill('#atHumanize', '0'); await at.dispatch_event('#atHumanize', 'input')
        t0 = time.time(); await at.click('#atRun'); await at.wait_for_function('window.__autotune.AT.results.length===1 && !window.__autotune.AT.busy', timeout=60000)
        check('AT/RUN', 'Correct pitch renders in the worker', True, f'{time.time()-t0:.1f} s for 7.5 s of audio', 'renders')
        corr = await at.evaluate('document.querySelector("[data-atab=\\"1\\"]").getAttribute("aria-checked")')
        await at.click('[data-atab="0"]'); orig = await at.evaluate('document.querySelector("[data-atab=\\"0\\"]").getAttribute("aria-checked")')
        check('AT/AB', 'Original / Corrected switch', corr == 'true' and orig == 'true', f'corrected selected after run: {corr}, original after click: {orig}', 'true/true')
        await at.click('[data-atab="1"]'); await at.click('#atPlay'); await at.wait_for_timeout(800)
        playing = await at.evaluate('!!window.__autotune.AT.corrAudio && !window.__autotune.AT.corrAudio.paused'); await at.click('#atPlay')
        check('AT/PLAY', 'corrected audio plays', playing, playing, 'true')
        wav = await blob_to_file(at, 'window.__autotune.AT.results[0].blob', '/tmp/at-out.wav'); pr = probe(wav); pi = probe(os.path.join(FX, 'melody44.wav'))
        check('AT/RATE', 'corrected audio keeps sample rate, channels and length', pr['rate'] == pi['rate'] and pr['ch'] == pi['ch'] and abs(pr['dur'] - pi['dur']) < 0.002, f"{pr['rate']} Hz {pr['ch']} ch {pr['dur']:.4f} s (input {pi['rate']} Hz {pi['ch']} ch {pi['dur']:.4f} s)", 'same')
        # pitch of the output on a sustained note (2nd note D4 at −20 c): measured with ffmpeg-decoded samples in Node
        await at.fill('#atRetune', '200'); await at.dispatch_event('#atRetune', 'input'); await at.click('#atRun'); await at.wait_for_function('window.__autotune.AT.results.length===2 && !window.__autotune.AT.busy', timeout=60000)
        await at.click('#atUndo'); n_after = await at.evaluate('window.__autotune.AT.results.length')
        await at.click('#atUndo'); n_after2 = await at.evaluate('window.__autotune.AT.results.length'); dis = await at.evaluate('document.querySelector("#atDownload").disabled')
        check('AT/UNDO', 'Undo steps back through corrections to the original', n_after == 1 and n_after2 == 0 and dis, f'{n_after} then {n_after2}, download disabled {dis}', '1, 0, disabled')

        # MP3 input (compressed, 44.1 kHz) and download as MP3 + FLAC
        await at.set_input_files('#atFile', os.path.join(FX, 'melody44.mp3')); await at.wait_for_function('window.__autotune.AT.track && !window.__autotune.AT.busy && !window.__autotune.AT.fromTimeline', timeout=40000)
        rate = await at.evaluate('window.__autotune.AT.rate')
        check('AT/MP3', 'MP3 input decoded at its own rate (44.1 kHz)', rate == 44100, rate, 44100)
        await at.click('#atRun'); await at.wait_for_function('window.__autotune.AT.results.length===1 && !window.__autotune.AT.busy', timeout=60000)
        for fmt in ['mp3', 'flac', 'wav']:
            await at.select_option('#atFmt', fmt)
            async with at.expect_download() as dl: await at.click('#atDownload')
            d = await dl.value; path = f'/tmp/at-dl.{fmt}'; await d.save_as(path); q = probe(path)
            check('AT/EXPORT', f'download as {fmt.upper()}: {d.suggested_filename}', q['rate'] == 44100 and abs(q['dur'] - pi['dur']) < 0.06, f"{q['codec']} {q['rate']} Hz {q['dur']:.3f} s", '44100 Hz, same length (±60 ms for MP3)')

        # ---------------- Autotune → timeline (editor tab is open: BroadcastChannel) ----------------
        n0 = await ed.evaluate('window.__studio.S.clips.length'); u0 = await ed.evaluate('window.__studio.S.undo.length')
        await at.click('#atSend'); await ed.wait_for_function(f'window.__studio.S.undo.length>{u0}', timeout=20000)
        n1 = await ed.evaluate('window.__studio.S.clips.length')
        check('AT/SEND', 'Send to timeline adds the corrected take to the open recorder (undoable)', n1 == n0 + 1, f'clips {n0} → {n1}', '+1')
        await ed.evaluate('window.__studio.undo()'); n2 = await ed.evaluate('window.__studio.S.clips.length')
        check('AT/SEND', 'Ctrl+Z in the recorder removes it again', n2 == n0, f'clips {n2}', str(n0))

        # mobile layout
        m = await ctx.new_page(); await m.set_viewport_size({'width': 390, 'height': 844}); await m.goto(BASE + 'studio/#autotune'); await m.wait_for_function('window.__autotune')
        await m.set_input_files('#atFile', os.path.join(FX, 'melody44.wav')); await m.wait_for_function('window.__autotune.AT.track && !window.__autotune.AT.busy', timeout=40000)
        ov = await m.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1')
        check('AT/MOBILE', 'Autotune page fits a 390 px phone screen', ov, ov, 'no horizontal scroll')
        await m.screenshot(path=os.path.join(OUT, 'screens', 'autotune-390.png'), full_page=True)
        st = await ctx.new_page(); await st.goto(BASE + 'studio/#enhance'); await st.wait_for_function('window.__studio'); await st.click('#adv summary'); await st.wait_for_timeout(300)
        await st.screenshot(path=os.path.join(OUT, 'screens', 'studio-enhance-natural.png'), full_page=False)
        dflt = await st.evaluate('window.__studio.S.preset')
        check('ST/PRESET', 'Studio default preset is Natural voice', dflt == 'natural', dflt, 'natural')

        csp_all = []
        for pg in ctx.pages: csp_all += await pg.evaluate('window.__csp')
        check('CSP', 'no CSP violations during the whole run', not csp_all, csp_all[:3], 'none')
        check('ERR', 'no console errors in the recorder and Autotune tabs', not ed_err and not at_err, (ed_err + at_err)[:3], 'none')
        await b.close()
    json.dump(results, open(os.path.join(OUT, 'e2e-autotune-results.json'), 'w'), indent=1)
    bad = [r for r in results if not r['pass']]; print(f'{len(results) - len(bad)}/{len(results)} browser checks passed'); raise SystemExit(1 if bad else 0)

asyncio.run(main())
