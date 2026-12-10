#!/usr/bin/env bash
# 仅独立诊断工具：固定已验证版本，避免Homebrew临时源码编译。
set -euo pipefail
tool_root="${RUNNER_TEMP:?缺少RUNNER_TEMP}/linghu-xcodegen-2.46.0"
archive="$tool_root/xcodegen.zip"
expected=4d9e34b62172d645eed6457cac13fc222569974098ef4ee9c3368bedf0196806
mkdir -p "$tool_root"
if [[ ! -f "$archive" ]]; then
  while true; do
    code=0
    http_status=$(curl --fail --silent --show-error --location --continue-at - \
      --connect-timeout 15 --max-time 180 --speed-time 45 --speed-limit 1024 \
      --write-out '%{http_code}' --output "$archive.part" \
      https://github.com/yonaskolb/XcodeGen/releases/download/2.46.0/xcodegen.zip) || code=$?
    if [[ "$code" == 0 ]]; then mv "$archive.part" "$archive"; break; fi
    if [[ "$code" == 22 && "$http_status" =~ ^(408|429|5[0-9][0-9])$ ]]; then
      printf 'XcodeGen服务暂时失败，5秒后重试。\n' >&2; sleep 5; continue
    fi
    case "$code" in
      5|6|7|18|28|35|52|55|56|60|92) printf 'XcodeGen下载网络故障，保留断点，5秒后重试。\n' >&2; sleep 5 ;;
      *) printf 'XcodeGen下载失败，curl退出码：%s\n' "$code" >&2; exit "$code" ;;
    esac
  done
fi
[[ "$(stat -f %z "$archive")" == 4278764 ]]
printf '%s  %s\n' "$expected" "$archive" | shasum -a 256 --check
unzip -tq "$archive"
ditto -x -k "$archive" "$tool_root"
chmod +x "$tool_root/xcodegen/bin/xcodegen"
"$tool_root/xcodegen/bin/xcodegen" --version | grep -Fx 'Version: 2.46.0'
printf '%s\n' "$tool_root/xcodegen/bin" >> "${GITHUB_PATH:?缺少GITHUB_PATH}"
