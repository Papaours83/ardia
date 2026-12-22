import json, os
p = "scripts/agent/film-flow-lib.mjs"
s = open(p).read()
def r(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a)
    s = s.replace(a, b)
settings = {"tabLayout": "sidebar", "addressBar": "toolbar", "pageEngine": "webkit"}
if os.environ.get("SCREEN_SCALE", "1") == "1":
    settings["interfaceScale"] = 1.5
scenario = {
    "name": "webkit-tab-icon", "description": "Open a page that lists its smallest icon last in a WebKit tab", "route": "ardia://newtab",
    "fixture": "icon-page", "fps": 60, "window": "main", "seed": {"sidebarOpen": True, "settings": settings, "env": {}},
    "actions": [
        {"type": "wait", "ms": 1500, "label": "settle-start"},
        {"type": "rpc", "method": "new_tab", "params": {"url": "$fixture.url", "background": False}, "label": "open-page"},
        {"type": "wait", "ms": 45000, "label": "loaded", "capture": "loaded"},
    ],
    "keyframes": [{"label": "loaded", "atSec": 45}],
}
r('  "page-loading": {\n', f'  "webkit-tab-icon": {json.dumps(scenario)},\n  "page-loading": {{\n')
r('const FIXTURES = Object.freeze({ "slow-page": serveSlowPage });', 'const FIXTURES = Object.freeze({ "slow-page": serveSlowPage, "icon-page": async () => (await import(process.env.ICON_SITE)).serve() });')
r('        await deps.waitMs(action.ms);\n', '        if (action.label === "loaded") await (await import(process.env.ICON_WAIT)).untilIcon({ side: side.side, url: served.url, folder: process.env.ICON_LOG });\n        else await deps.waitMs(action.ms);\n')
r('    const videoPath = await deps.pickTapVideo(side.frameTapDir, windowKind);\n', '    const videoPath = await deps.pickTapVideo(side.frameTapDir, windowKind);\n    (await import(process.env.ICON_WAIT)).keepSide({ side: side.side, video: videoPath, session: join(dirname(side.frameTapDir), "session.json"), folder: process.env.ICON_LOG });\n')
open(p, "w").write(s)
