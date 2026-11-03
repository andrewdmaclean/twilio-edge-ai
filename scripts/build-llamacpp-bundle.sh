#!/usr/bin/env bash
# Build the minimal native llama.cpp runtime bundle for Twilio Functions (Linux x86_64, glibc <= 2.34):
# llama-server + its libraries + Intel server CPU variants, each gzipped so a Function can unpack them
# with Node's zlib (the Function environment has no gzip/tar). Also adds libgomp.so.1, which the
# environment lacks, taken from a manylinux2014 wheel (built against glibc 2.17).
# Output: hf/llamacpp-bundle/*.gz (~13.3 MB), plus LICENSE-llama.cpp.txt and NOTICE-libgomp.txt
set -euo pipefail
cd "$(dirname "$0")/.."

BUILD=b11976
OUT=hf/llamacpp-bundle
WORK=$(mktemp -d)
FILES="llama-server libllama-server-impl.so libllama-common.so.0 libllama.so.0 libmtmd.so.0 libggml.so.0 libggml-base.so.0
libggml-cpu-x64.so libggml-cpu-haswell.so libggml-cpu-skylakex.so libggml-cpu-cascadelake.so libggml-cpu-icelake.so
libggml-cpu-sapphirerapids.so"

curl -fL -o "$WORK/llama.tgz" "https://github.com/ggml-org/llama.cpp/releases/download/$BUILD/llama-$BUILD-bin-ubuntu-x64.tar.gz"
tar xzf "$WORK/llama.tgz" -C "$WORK"
mkdir -p "$OUT"
for f in $FILES; do
  src=$(python3 -c "import os,sys; print(os.path.realpath(sys.argv[1]))" "$WORK/llama-$BUILD/$f")
  gzip -9 -c "$src" > "$OUT/$f.gz"
done

.venv/bin/pip download scikit-learn==1.7.2 --platform manylinux2014_x86_64 --only-binary=:all: --no-deps --python-version 3.12 -d "$WORK" -q
python3 - "$WORK" "$OUT" <<'PY'
import glob, gzip, sys, zipfile
work, out = sys.argv[1:]
z = zipfile.ZipFile(glob.glob(f"{work}/scikit_learn-*.whl")[0])
name = next(n for n in z.namelist() if "libgomp" in n)
with gzip.open(f"{out}/libgomp.so.1.gz", "wb", compresslevel=9) as f:
    f.write(z.read(name))
PY

# Their licenses travel with the deploy (services/llm/build.sh puts them in third-party-licenses.txt).
cp "$WORK/llama-$BUILD/LICENSE" "$OUT/LICENSE-llama.cpp.txt"
cat > "$OUT/NOTICE-libgomp.txt" <<'TXT'
libgomp.so.1 (GNU Offloading and Multi Processing Runtime Library, part of GCC), taken unmodified from the
scikit-learn 1.7.2 manylinux2014_x86_64 wheel. License: GNU General Public License v3 with the GCC Runtime Library
Exception 3.1. Source: https://gcc.gnu.org/
License texts: https://www.gnu.org/licenses/gpl-3.0.html and https://www.gnu.org/licenses/gcc-exception-3.1.html
TXT

rm -rf "$WORK"
ls -la "$OUT"
