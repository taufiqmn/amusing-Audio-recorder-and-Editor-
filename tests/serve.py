# Static server for tests that sends the same security headers as vercel.json / _headers.
import http.server, sys, os, functools
CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
# CLEAN_URLS=1 mimics Vercel "cleanUrls": /index.html -> 308 -> /, /classic.html -> 308 -> /classic, and /classic serves classic.html.
CLEAN = os.environ.get('CLEAN_URLS') == '1'
class H(http.server.SimpleHTTPRequestHandler):
    def send_head(self):
        if CLEAN:
            path, _, query = self.path.partition('?'); q = ('?' + query) if query else ''
            if path.endswith('.html'):
                target = path[:-len('index.html')] if path.endswith('/index.html') or path == '/index.html' else path[:-len('.html')]
                self.send_response(308); self.send_header('Location', (target or '/') + q); self.send_header('Content-Length', '0'); self.end_headers(); return None
            if path != '/' and not path.endswith('/') and '.' not in path.rsplit('/', 1)[-1] and os.path.isfile('.' + path + '.html'):
                self.path = path + '.html' + q
        return super().send_head()
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.wasm': 'application/wasm', '.mjs': 'text/javascript', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json'}
    def end_headers(self):
        if self.path.startswith('/studio'):
            self.send_header('Content-Security-Policy', CSP)
        self.send_header('X-Content-Type-Options', 'nosniff'); self.send_header('Permissions-Policy', 'microphone=(self)')
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()
    def log_message(self, *a): pass
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8770
os.chdir(sys.argv[2] if len(sys.argv) > 2 else 'public')
http.server.ThreadingHTTPServer(('127.0.0.1', port), H).serve_forever()
