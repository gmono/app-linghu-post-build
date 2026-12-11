#!/usr/bin/env python3
"""恢复SDK锁定依赖；网络错误固定5秒重试，不预分配巨大重试数组。"""

import json
import subprocess
import sys
import time


NETWORK_CODES = frozenset({
    "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ESOCKETTIMEDOUT",
    "ENETUNREACH", "EHOSTUNREACH", "EAI_AGAIN", "EPIPE",
    "E408", "E429", "E500", "E502", "E503", "E504",
})
COMMAND = ["npm", "ci", "--omit=dev", "--ignore-scripts", "--no-audit",
           "--no-fund", "--fetch-retries=0", "--json"]


def install(run=subprocess.run, sleep=time.sleep):
    while True:
        result = run(COMMAND, stdout=subprocess.PIPE, text=True)
        if result.stdout:
            print(result.stdout, end="" if result.stdout.endswith("\n") else "\n", flush=True)
        if result.returncode == 0:
            return 0
        try:
            code = json.loads(result.stdout).get("error", {}).get("code")
        except (ValueError, AttributeError, TypeError):
            code = None
        if result.returncode < 0:
            return 128 - result.returncode
        if code not in NETWORK_CODES:
            return result.returncode
        print(f"SDK依赖下载网络错误{code}，5秒后重试", flush=True)
        sleep(5)


if __name__ == "__main__":
    try:
        sys.exit(install())
    except KeyboardInterrupt:
        sys.exit(130)
