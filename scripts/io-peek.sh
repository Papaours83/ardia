set -uo pipefail
v=0.2.53-nightly.6; W=/c/io; mkdir -p $W io-out; f=Ardia-$v-windows-x64-setup.exe; rel=https://github.com/ardia-browser/ardia/releases/download/v$v
curl -fsSL --retry 3 -o $W/$f $rel/$f; test "$(sha256sum $W/$f | cut -d' ' -f1)" = "$(curl -fsSL $rel/$f.sha256 | grep -oE '[0-9a-f]{64}')" || { echo "PEEK bad installer"; exit 1; }; echo "PEEK installer checked"
MSYS_NO_PATHCONV=1 $W/$f /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CURRENTUSER '/DIR=C:\io\app' '/LOG=C:\io\setup.log' || { tail -20 $W/setup.log; exit 1; }
taskkill //F //IM Ardia.exe >/dev/null 2>&1 || true; x=$(dirname "$(find $W/app -name Ardia.exe | head -1)"); ls "$x" | tr '\n' ' '; python -m pip install -q psutil
python -u scripts/io/win_peek.py "$(cygpath -w "$x")" 'C:\io\run1' nightly.6 | tee io-out/peek-nightly6.txt; tail -c 90000 $W/run1/ardia.log > io-out/ardia-nightly6.log
exit 0
