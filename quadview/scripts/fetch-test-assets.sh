#!/bin/sh
# Downloads the optional third-party test fixtures used by the Rust
# integration tests (real Quake files hosted on quaddicted.com).
# These are intentionally not committed to the repository.
set -e
cd "$(dirname "$0")/../assets"
mkdir -p .

echo "fetching 1-none.zip (multiplayer map) from quaddicted.com..."
curl -sL --fail -o 1-none.zip "https://www.quaddicted.com/files/maps/multiplayer/1-none.zip"
unzip -o -q 1-none.zip 1-none.bsp

echo "fetching zombie.mdl (from the Quoth 2 pak) from quaddicted.com..."
curl -sL --fail -o quoth2_1.zip "https://www.quaddicted.com/files/webarchive/kell.quaddicted.com/quoth/quoth2_1.zip"
python3 - <<'EOF'
import struct, zipfile
pak = zipfile.ZipFile('quoth2_1.zip').read('pak2.pak')
dirofs, dirlen = struct.unpack('<ii', pak[4:12])
for i in range(dirlen // 64):
    e = pak[dirofs+i*64 : dirofs+(i+1)*64]
    name = e[:56].split(b'\0')[0].decode()
    ofs, size = struct.unpack('<ii', e[56:64])
    if name == 'progs/zombie.mdl':
        open('zombie.mdl', 'wb').write(pak[ofs:ofs+size])
        print('extracted zombie.mdl (%d bytes)' % size)
        break
else:
    raise SystemExit('zombie.mdl not found in pak2.pak')
EOF
rm -f quoth2_1.zip

echo "done. run 'cargo test' in ../quadparse now."
