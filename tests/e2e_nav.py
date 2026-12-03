# Navigation test: Studio -> recorder links, Back button, "Back to timeline", with Vercel-style clean-URL redirects,
# both service workers active, and again offline.
# Usage: CLEAN_URLS=1 python3 tests/serve.py 8791 public &   python3 tests/e2e_nav.py
import asyncio, os, sys
from playwright.async_api import async_playwright

BASE = os.environ.get('NAV_URL', 'http://127.0.0.1:8791')
CH = os.environ.get('CHROME_PATH') or None
results = []
def check(id, name, ok, measured, need):
    results.append(bool(ok))
    print(('  ✓ ' if ok else '  ✗ ') + f'[{id}] {name}: {measured} (need {need})', flush=True)

async def sw_ready(page, script):
    return await page.evaluate("""async (s) => { const r = await navigator.serviceWorker.register(s); await navigator.serviceWorker.ready;
        for (let i = 0; i < 50 && !(r.active && r.active.state === 'activated'); i++) await new Promise(x => setTimeout(x, 100)); return r.active ? r.active.state : 'none'; }""", script)

async def redirected_entries(page):
    return await page.evaluate("""async () => { const bad = []; for (const k of await caches.keys()) { const c = await caches.open(k);
        for (const rq of await c.keys()) { const r = await c.match(rq); if (r.redirected) bad.push(k + ' ' + rq.url); } } return bad; }""")

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CH)
        ctx = await b.new_context()
        errors = []; state = {'offline': False}
        def watch(pg):
            pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
            def on_console(m):
                if not (m.type == 'error' or 'Content Security Policy' in m.text): return
                url = (m.location or {}).get('url', '')
                if state['offline'] or (url and not url.startswith(BASE)): return  # offline refreshes and external fonts (Google Fonts, unreachable in the sandbox) are expected noise
                errors.append(f'console: {m.text} [{url}]')
            pg.on('console', on_console)
        ctx.on('page', watch)
        page = await ctx.new_page()

        # 1. install both service workers the way a real visitor gets them
        await page.goto(BASE + '/')
        a = await sw_ready(page, '/sw.js')
        await page.goto(BASE + '/studio/')
        s = await sw_ready(page, '/studio/sw.js')
        check('SW', 'both service workers activate', a == 'activated' and s == 'activated', f'root {a}, studio {s}', 'activated')
        await page.reload(); await page.wait_for_load_state('load')
        bad = await redirected_entries(page)
        check('SW/NOREDIR', 'no redirected response in any cache', not bad, bad or 'none', 'none')

        # 2. "Record and Edit" and the logo from every Studio tab, online
        for tab in ['enhance', 'convert', 'mic', 'autotune']:
            for link, label in [('.tabs a.tab:first-child', 'Record and Edit'), ('a.brand', 'logo')]:
                await page.goto(BASE + '/studio/#' + tab)
                await page.click(link)
                await page.wait_for_load_state('load')
                ok = page.url.rstrip('/') == BASE and await page.evaluate("() => !!window.__studio")
                check('NAV/ONLINE', f'{label} from #{tab}', ok, page.url, f'{BASE}/ with the editor loaded')

        # 3. the same, offline (service worker answers)
        await page.goto(BASE + '/studio/#mic'); await page.wait_for_load_state('load')
        await ctx.set_offline(True); state['offline'] = True
        for link, label in [('.tabs a.tab:first-child', 'Record and Edit'), ('a.brand', 'logo')]:
            await page.goto(BASE + '/studio/#mic')
            await page.click(link); await page.wait_for_load_state('load')
            ok = page.url.rstrip('/') == BASE and await page.evaluate("() => !!window.__studio")
            check('NAV/OFFLINE', f'{label}, offline', ok, page.url, f'{BASE}/ with the editor loaded')
        await page.goto(BASE + '/studio/index.html'); await page.wait_for_load_state('load')
        try: await page.wait_for_function("() => !!window.__studio", timeout=8000); ok = True
        except Exception: ok = False
        check('NAV/OFFLINE', 'old /studio/index.html address opens Studio offline', ok, page.url, 'Studio loaded')
        await ctx.set_offline(False); state['offline'] = False

        # 4. Back button moves between Studio tabs; unknown hash does not add an entry
        await page.goto(BASE + '/studio/#enhance')
        await page.click('.tab[data-tab="mic"]'); await page.click('.tab[data-tab="autotune"]')
        await page.go_back(); h1 = await page.evaluate('location.hash')
        await page.go_back(); h2 = await page.evaluate('location.hash')
        check('BACK/TABS', 'Back goes autotune → mic → enhance', (h1, h2) == ('#mic', '#enhance'), f'{h1}, {h2}', '#mic, #enhance')
        await page.goto(BASE + '/studio/#nonsense')
        check('BACK/HASH', 'unknown hash becomes #enhance', await page.evaluate('location.hash') == '#enhance', await page.evaluate('location.hash'), '#enhance')
        n = await page.evaluate('history.length'); await page.evaluate("() => { location.hash = '#nonsense2'; }"); await page.wait_for_timeout(200)
        check('BACK/HASH', 'normalising adds no history entry', await page.evaluate('history.length') <= n + 1, f'{n} → {await page.evaluate("history.length")}', '≤ +1 (the typed hash itself)')

        # 5. normal visit: no Back-to-timeline button; Open the recorder stays in this tab
        await page.goto(BASE + '/studio/#autotune')
        check('TIMELINE', 'button hidden on a normal visit', not await page.is_visible('#backTimeline'), 'hidden', 'hidden')
        await page.click('#openRecorder'); await page.wait_for_load_state('load')
        check('TIMELINE', 'Open the recorder works in the same tab', page.url.rstrip('/') == BASE and len(ctx.pages) == 1, f'{page.url}, {len(ctx.pages)} tab(s)', 'same tab')

        # 6. opened from the timeline: button shows, closes the Studio tab, leaves the recorder tab alone
        await page.goto(BASE + '/'); await page.wait_for_load_state('load')
        await page.evaluate("() => { window.__marker = 'timeline-alive'; }")
        async with ctx.expect_page() as pi:
            await page.evaluate("() => window.open('studio/?from=timeline#autotune', '_blank')")
        pop = await pi.value; await pop.wait_for_load_state('load')
        check('TIMELINE', 'button visible when opened from the recorder', await pop.is_visible('#backTimeline'), 'visible', 'visible')
        await pop.click('#backTimeline')
        for _ in range(30):
            if pop.is_closed() or pop.url.rstrip('/') == BASE: break
            await asyncio.sleep(0.1)
        closed = pop.is_closed()
        check('TIMELINE', 'Back to timeline closes the Studio tab (or goes to the recorder)', closed or pop.url.rstrip('/') == BASE, 'closed' if closed else pop.url, 'closed or at /')
        check('TIMELINE', 'the original recorder tab is untouched', await page.evaluate("() => window.__marker") == 'timeline-alive', 'marker kept', 'marker kept')

        check('CONSOLE', 'no console errors or CSP violations', not errors, errors or 'none', 'none')
        await b.close()
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed'); sys.exit(1 if bad else 0)

asyncio.run(main())
