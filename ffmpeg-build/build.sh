#!/usr/bin/env bash
# 只在明确指定的独立Linux构建环境执行，不启动本地Windows Docker。
set -euo pipefail
task_work="$(realpath "${1:?需要构建目录}")"
test -f "$task_work/source-provenance.json"
test ! -e "$task_work/binary"
docker buildx build \
  --platform linux/amd64 \
  --progress plain \
  --build-arg BUILD_JOBS=2 \
  --build-arg 'EXTRA_CFLAGS=-O3 -msimd128' \
  --build-arg EXTRA_LDFLAGS= \
  --build-arg FFMPEG_ST=yes \
  --build-arg FFMPEG_MT= \
  --metadata-file "$task_work/buildkit-metadata.json" \
  --output "type=local,dest=$task_work/binary" \
  "$task_work/context"
