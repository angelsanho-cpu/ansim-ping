import http.server, socketserver, threading, functools, json, sys, time, os
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PORT = 0
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(('127.0.0.1', PORT), Q)
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page()
    msgs = []
    pg.on('console', lambda m: msgs.append(m.type + ': ' + m.text))
    pg.on('pageerror', lambda e: msgs.append('pageerror: ' + str(e)))
    pg.goto(f'http://127.0.0.1:{PORT}/tests/sql/run.html?scenario=1')
    try:
        pg.wait_for_function('window.__result && (window.__result.done===true || window.__result.fatal)', timeout=120000)
    except Exception as e:
        print('TIMEOUT', e)
    res = pg.evaluate('window.__result')
    print(json.dumps(res, ensure_ascii=False, indent=1)[:6000])
    if msgs: print('---console---'); print('\n'.join(msgs[:20]))
    b.close()
srv.shutdown()
