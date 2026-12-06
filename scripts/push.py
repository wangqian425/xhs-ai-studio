"""把本地文件推到服务器并执行远端命令。

用法:
    python scripts/push.py <本地文件> <服务器目标路径>
"""
import base64
import os
import subprocess
import sys

KEY = os.path.expanduser(r"~/.ssh/id_ed25519")


def main():
    if len(sys.argv) < 3:
        print("usage: push.py <local_file> <remote_path>", file=sys.stderr)
        return 2
    local, remote = sys.argv[1], sys.argv[2]
    data = open(local, "rb").read()
    b64 = base64.b64encode(data).decode()
    script = f"echo '{b64}' | base64 -d > {remote}\n"
    p = subprocess.run(
        [sys.executable, "scripts/remote.py", "-"],
        input=script.encode("utf-8"),
        capture_output=True,
        env={**os.environ, "XHS_SSH_KEY": KEY},
    )
    out = p.stdout.decode("utf-8", "replace")
    err = p.stderr.decode("utf-8", "replace")
    if out:
        print(out)
    if p.returncode != 0:
        sys.stderr.write(err[-800:])
    return p.returncode


if __name__ == "__main__":
    sys.exit(main())
