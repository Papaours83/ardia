import ctypes, http.server, json, os, socket, subprocess, sys, threading, time, urllib.parse
from ctypes import wintypes as wt
import psutil
app, work, label = sys.argv[1], sys.argv[2], sys.argv[3]; t0 = time.monotonic()
def say(*a): print("PEEK", label, f"{time.monotonic() - t0:5.1f}s", *a, flush=True)
U, K = ctypes.WinDLL("user32", use_last_error=True), ctypes.WinDLL("kernel32", use_last_error=True); U.SetProcessDPIAware()
s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
HERE, THERE, SUB1, SUB2 = f"http://127.0.0.1:{port}", f"http://localhost:{port}", f"http://a.localhost:{port}", f"http://b.localhost:{port}"
CSS = "<style>html,body{margin:0;height:100%}a,iframe,button{display:block;width:100%;height:100vh;border:0;background:#cde}</style>"
LINKS = {
  "plain": (HERE, lambda n: f'<a href="{THERE}/t?{n}">x</a>'),
  "target=_blank": (HERE, lambda n: f'<a target="_blank" href="{THERE}/t?{n}">x</a>'),
  "target=_blank noopener": (HERE, lambda n: f'<a target="_blank" rel="noopener noreferrer" href="{THERE}/t?{n}">x</a>'),
  "target=_blank same site": (HERE, lambda n: f'<a target="_blank" href="{HERE}/t?{n}">x</a>'),
  "plain same site": (HERE, lambda n: f'<a href="{HERE}/t?{n}">x</a>'),
  "named window": (HERE, lambda n: f'<a target="other" href="{THERE}/t?{n}">x</a>'),
  "script window.open": (HERE, lambda n: f'<button onclick="window.open(\'{THERE}/t?{n}\')">x</button>'),
  "script window.open on a link": (HERE, lambda n: f'<a href="{THERE}/t?{n}" onclick="event.preventDefault();window.open(this.href)">x</a>'),
  "script location": (HERE, lambda n: f'<button onclick="location.href=\'{THERE}/t?{n}\'">x</button>'),
  "frame plain": (HERE, lambda n: f'<iframe src="{HERE}/inner?plain{n}"></iframe>'),
  "frame target=_top": (HERE, lambda n: f'<iframe src="{HERE}/inner?top{n}"></iframe>'),
  "frame target=_blank": (HERE, lambda n: f'<iframe src="{HERE}/inner?blank{n}"></iframe>'),
  "other subdomain": (SUB1, lambda n: f'<a href="{SUB2}/t?{n}">x</a>'),
  "other subdomain target=_blank": (SUB1, lambda n: f'<a target="_blank" href="{SUB2}/t?{n}">x</a>'),
}
pages = {}
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        u = urllib.parse.urlparse(self.path); q = u.query
        if u.path == "/t": b = "<!doctype html><title>target</title>target"
        elif u.path == "/inner":
            kind = "top" if q.startswith("top") else "blank" if q.startswith("blank") else ""; b = f'<!doctype html>{CSS}<a {f"target=_{kind}" if kind else ""} href="{THERE}/t?{q}">x</a>'
        else: b = f"<!doctype html><title>links</title>{CSS}{pages.get(q, '')}"
        b = b.encode(); self.send_response(200); self.send_header("content-type", "text/html"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
data = os.path.join(work, "data"); os.makedirs(data)
json.dump(dict(version=2, profiles={"default": dict(id="default", name="Personal", color="#007AFF", icon=None, createdAt=1)}, profileOrder=["default"],
    windows=[dict(id="w1", profileId="default", incognito=False, sidebarOpen=True, frame=[0, 0, 1000, 700], createdAt=1, tabIds=[], activeTabIds={})], windowOrder=["w1"], focusedWindowId="w1",
    tabs=[], groups=[], splits=[], closedTabs=[], closedWindows=[], closedGroups=[], cleanedTabs=[],
    settings=dict(defaultProfileId="default", onboardingCompleted=True, cliControl=True, restoreSession=True, warnBeforeQuitting=False, warnBeforeClosingWindow=False, warnBeforeClosingLastTab=False)), open(os.path.join(data, "session.json"), "w"))
open(os.path.join(app, "Ardia.test-build"), "w").close(); proc = None; pn = None
conn = None
def start():
    global proc, conn
    log = open(os.path.join(work, "ardia.log"), "a"); q = socket.socket(); q.bind(("127.0.0.1", 0)); dbg = q.getsockname()[1]; q.close(); old = set(os.listdir(r"\\.\pipe"))
    proc = subprocess.Popen([os.path.join(app, "Ardia.exe"), "--no-onboarding"], cwd=app, stdout=log, stderr=log, env={**os.environ, "ARDIA_DATA_DIR": data, "RUST_LOG": "info,ardia_app=debug", "ARDIA_REMOTE_DEBUGGING_PORT": str(dbg), "ARDIA_TEST": "cdpTabsVisible=1"})
    def named():
        slot = next(l.strip() for l in open(os.path.join(data, "ardia.pipes"), errors="replace") if len(l.strip()) == 32)
        return next((p for p in os.listdir(r"\\.\pipe") if p.lower().startswith("ardia-control-") and p.lower().endswith("-" + slot.lower())), None)
    name = wait(named, 120, "control pipe"); say("pipes", [p[-20:] for p in os.listdir(r"\\.\pipe") if p.lower().startswith("ardia-control-")])
    def opened():
        global conn
        conn = open(r"\\.\pipe" + "\\" + name, "r+b", buffering=0); return True
    wait(opened, 30, "connection"); say("hello", str(call("hello", protocol=4))[:200])
    wait(lambda: call("status").get("started"), 60, "start"); time.sleep(3); r = call("status")
    if "error" in r: raise RuntimeError(f"control went away: {r}")
serial = 0
def call(method, **params):
    global serial
    serial += 1; conn.write((json.dumps(dict(id=serial, method=method, params=params)) + "\n").encode())
    while True:
        b = b""
        while not b.endswith(b"\n"):
            r = conn.read(1)
            if not r: raise ConnectionError(f"{method}: the pipe closed")
            b += r
        r = json.loads(b)
        if r.get("id") in (serial, None): return r["result"] if "result" in r else r
def wait(f, limit, what):
    end = time.monotonic() + limit
    while time.monotonic() < end:
        try:
            r = f()
            if r: return r
        except Exception: pass
        time.sleep(.1)
    raise TimeoutError(what)
ENUM = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
def page_rect():
    best = [0, None, None]; pid = wt.DWORD()
    def child(h, _):
        n = ctypes.create_unicode_buffer(64); U.GetClassNameW(h, n, 64)
        if n.value == "Chrome_RenderWidgetHostHWND" and U.IsWindowVisible(h):
            r = wt.RECT(); U.GetWindowRect(h, ctypes.byref(r)); a = (r.right - r.left) * (r.bottom - r.top)
            if a > best[0]: best[:] = [a, (r.left, r.top, r.right, r.bottom), h]
        return True
    def top(h, _):
        U.GetWindowThreadProcessId(h, ctypes.byref(pid))
        if pid.value == proc.pid and U.IsWindowVisible(h): U.EnumChildWindows(h, ENUM(child), 0)
        return True
    U.EnumWindows(ENUM(top), 0)
    if best[2]: U.GetAncestor.restype = wt.HWND; U.SetForegroundWindow(U.GetAncestor(best[2], 3))
    return best[1]
def click():
    l, t, r, b = wait(page_rect, 5, "a page to click"); U.SetCursorPos((l + r) // 2, t + (b - t) // 3); time.sleep(.15)
    U.mouse_event(2, 0, 0, 0, 0); time.sleep(.05); U.mouse_event(4, 0, 0, 0, 0)
def tabs(): return call("list_tabs")
def tab_of(i): return next((t for t in tabs() if t["id"] == i), None)
def peek_over(i): return next((p for p in call("peek.list") if p.get("source") == i), None)
def op(**o):
    r = call("apply", ops=[o])
    if isinstance(r, dict) and r.get("error"): raise RuntimeError(str(r["error"])[:160])
    return r
n = 0
def outcome(i, before):
    page = tab_of(i)["url"]; time.sleep(.45); click(); end = time.monotonic() + 3.5; got = None
    while time.monotonic() < end and not got:
        p, now, all_ = peek_over(i), tab_of(i), len(tabs()); got = "Peek" if p else "new tab" if all_ > before else "same tab" if now and now["url"] != page else None; time.sleep(.1)
    if peek_over(i): got = "Peek"
    return got or "nothing"
def open_link(kind, profile=None):
    global n
    n += 1; site, body = LINKS[kind]; pages[str(n)] = body(n); r = call("new_tab", url=f"{site}/p?{n}"); i = r["tab"]
    wait(lambda: (lambda t: t and t.get("title") == "links" and not t.get("loading"))(tab_of(i)), 25, f"{kind} page"); return i
def done(i):
    try:
        if peek_over(i): call("peek.close", tab=i)
        for t in tabs():
            if "/t?" in (t.get("url") or "") or t["id"] == i: call("close_tab", tab=t["id"])
    except Exception as e: say("cleanup", e)
    time.sleep(.3)
PLACES = {
  "normal tab": lambda i: None, "pinned row": lambda i: op(op="tab.pin", tabs=[i], **{"as": "row"}), "Top App": lambda i: op(op="tab.pin", tabs=[i], **{"as": "tile"}),
  "pinned group": lambda i: op(op="group.create", tabs=[i], name="G", pinned=True),
}
def run(kind, place):
    i = None
    try:
        i = open_link(kind); PLACES[place](i); time.sleep(.5); say("RESULT", f"{place} | {kind} | {outcome(i, len(tabs()))}")
    except Exception as e: say("RESULT", f"{place} | {kind} | PROBLEM {type(e).__name__} {str(e)[:150]}")
    if i: done(i)
try:
    start(); say("version", str(call("status"))[:140])
    have = call("settings.get"); have = have.get("settings", have); say("settings", {k: have.get(k) for k in ("newTabLinksOpenIn", "peekLinksToOtherSites", "peekModifier", "switchToExistingTab")})
    for kind in LINKS: run(kind, "pinned row")
    for kind in LINKS: run(kind, "normal tab")
    for place in ("Top App", "pinned group"):
        for kind in ("plain", "target=_blank"): run(kind, place)
    for kind in ("plain", "target=_blank"):
        try:
            i = open_link(kind); PLACES["pinned row"](i); j = call("new_tab", url=f"{HERE}/p?0")["tab"]; time.sleep(1); op(op="tab.sleep", tabs=[i]); time.sleep(1.5); call("activate_tab", tab=i)
            wait(lambda: not tab_of(i).get("loading"), 20, "waking"); time.sleep(1.5); say("RESULT", f"pinned row that slept | {kind} | {outcome(i, len(tabs()))}"); call("close_tab", tab=j); done(i)
        except Exception as e: say("RESULT", f"pinned row that slept | {kind} | PROBLEM {type(e).__name__} {str(e)[:150]}")
    try:
        ids = {}
        for kind in ("plain", "target=_blank"): i = open_link(kind); PLACES["pinned row"](i); ids[kind] = i
        time.sleep(2)
        try: call("quit")
        except Exception: pass
        time.sleep(1)
        try: proc.wait(25)
        except Exception: proc.kill(); proc.wait(10)
        start()
        for kind, i in ids.items():
            call("activate_tab", tab=i); wait(lambda: tab_of(i) and not tab_of(i).get("loading"), 25, "restored page"); time.sleep(2); say("RESULT", f"pinned row after a restart | {kind} | {outcome(i, len(tabs()))}"); done(i)
    except Exception as e: say("RESULT", f"pinned row after a restart | PROBLEM {type(e).__name__} {str(e)[:150]}")
    try:
        call("settings.set", values={"peekLinksToOtherSites": False}); run("plain", "pinned row"); run("target=_blank", "pinned row"); call("settings.set", values={"peekLinksToOtherSites": True, "newTabLinksOpenIn": "tab"}); say("now new-tab links open in a tab"); run("target=_blank", "pinned row"); run("target=_blank", "normal tab")
    except Exception as e: say("settings PROBLEM", e)
except Exception as e: say("PROBLEM", type(e).__name__, e, "exit", proc and proc.poll()); print(open(os.path.join(work, "ardia.log"), errors="replace").read()[-6000:])
finally:
    if proc and proc.poll() is None:
        for p in psutil.Process(proc.pid).children(recursive=True) + [psutil.Process(proc.pid)]:
            try: p.kill()
            except psutil.Error: pass
