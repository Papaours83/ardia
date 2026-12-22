#!/usr/bin/env bash
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); out=$here/out; mkdir -p "$out"
unset ARDIA_DATA_DIR ARDIA_CONFIG_HOME XDG_CONFIG_HOME XDG_DATA_HOME XDG_STATE_HOME XDG_CACHE_HOME
( set -e
sudo apt-get update -qq
sudo apt-get install -y -qq --no-install-recommends xvfb openbox xdotool wmctrl imagemagick libegl1 libegl-mesa0 libgl1-mesa-dri libgles2 >/dev/null
curl -sfL -o "$RUNNER_TEMP/ardia.tar.xz" "https://github.com/ardia-browser/ardia/releases/download/v0.2.53-nightly.6/Ardia-0.2.53-nightly.6-linux-x64.tar.xz"
echo "4ad46cca700249c8d1a3d9fec67e6085aa4b2fdd1353b41c469e7efdaec0ee1d  $RUNNER_TEMP/ardia.tar.xz" | sha256sum -c -
) & fetching=$!
lib=$(CARGO_INCREMENTAL=0 scripts/linux/build-gpui.sh app-lib --cpu x64 --profile ci-package --target-dir "$PWD/target" 2> "$out/build.log" | tail -1); tail -2 "$out/build.log"; echo "built $lib"; [ -f "$lib" ] || exit 1
wait $fetching || exit 1
mkdir -p "$RUNNER_TEMP/nightly"; tar -xJf "$RUNNER_TEMP/ardia.tar.xz" -C "$RUNNER_TEMP/nightly"
nightly=$(dirname "$(dirname "$(find "$RUNNER_TEMP/nightly" -path '*/bin/ardia' | head -1)")")
cp -a "$nightly" "$RUNNER_TEMP/fixed"; cp "$lib" "$RUNNER_TEMP/fixed/lib/ardia/libardia_app.so"
cat > "$RUNNER_TEMP/serve.py" <<'P'
import http.server, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        with open(sys.argv[1], "a") as log: log.write(self.path + "\n")
        body = f"<title>{self.path}</title><h1>{self.path}</h1>".encode()
        self.send_response(200); self.send_header("Content-Type", "text/html"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", 80), H).serve_forever()
P
touch "$out/requests.log"; sudo python3 "$RUNNER_TEMP/serve.py" "$out/requests.log" & sleep 1
export DISPLAY=:97 XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_TYPE=x11 LANG=C.UTF-8
Xvfb :97 -screen 0 1280x900x24 -nolisten tcp +extension GLX & sleep 2; openbox & sleep 1
rule() { mkdir -p "$(dirname "$2")"; echo "{\"hooks\":[{\"name\":\"$1\",\"on\":\"tab.opening\",\"rewrite\":[{\"match\":\"http://127.0.0.1/$1*\",\"to\":\"{origin}{path}\"}]}]}" > "$2"; }
check() {
  local side=$1 app=$2 name=$3 want=$4 home=$RUNNER_TEMP/h/$1-$3 config; shift 4
  mkdir -p "$home"; config=$home/.config
  [ "$name" = elsewhere ] || [ "$name" = all-three ] && config=$home/cfg
  for place in "$@"; do case $place in
    own) rule own "$config/ardia/hooks.json";;
    inner) rule inner "$config/ardia/config/hooks.json";;
    home) rule home "$home/.config/ardia/hooks.json";;
  esac; done
  HOME=$home XDG_CONFIG_HOME=$config RUST_LOG=info "$app/bin/ardia" --no-onboarding --ozone-platform=x11 --password-store=basic --no-sandbox > "$out/$side-$name.log" 2>&1 & local pid=$!
  for _ in $(seq 60); do xdotool search --onlyvisible --class ardia >/dev/null 2>&1 && break; sleep 0.5; done; sleep 8
  local got=""
  for place in own inner home; do
    local before; before=$(wc -l < "$out/requests.log")
    xdotool key ctrl+l; sleep 1; xdotool type --delay 30 "http://127.0.0.1/$place?tracking=1"; sleep 0.5; xdotool key Return
    for _ in $(seq 40); do tail -n +$((before + 1)) "$out/requests.log" | grep -q "^/$place" && break; sleep 0.5; done
    local seen; seen=$(tail -n +$((before + 1)) "$out/requests.log" | grep "^/$place" | head -1)
    case $seen in "/$place") got="$got $place";; "/$place?tracking=1") ;; *) got="$got $place:no-request";; esac
  done
  import -window root "$out/$side-$name.png"
  got=${got# }; [ -n "$got" ] || got=none
  local verdict=OK; [ "$got" = "$want" ] || verdict=BAD
  echo "RESULT $verdict $side | files: $* | rule applied: $got | expected: $want"
  grep -iE "more than one|panicked" "$out/$side-$name.log" | sed "s#$RUNNER_TEMP#T#g" | cut -c1-200 | sort -u | head -4
  pkill -f "$app/"; wait $pid 2>/dev/null; sleep 2
}
check before "$nightly" own own own
check before "$nightly" inner none inner
check before "$nightly" elsewhere none home
check after "$RUNNER_TEMP/fixed" own own own
check after "$RUNNER_TEMP/fixed" inner inner inner
check after "$RUNNER_TEMP/fixed" elsewhere home home
check after "$RUNNER_TEMP/fixed" all-three own own inner home
check after "$RUNNER_TEMP/fixed" no-file none
tar -C "$here" -czf "$here/out.tgz" out
