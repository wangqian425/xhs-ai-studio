"""gh CLI 包装：自动从 git credential manager 取 GitHub token 并注入 GH_TOKEN。

用法:
    python scripts/gh.py run list --repo wangqian425/xhs-ai-studio
"""
import os
import subprocess
import sys

GH = r"C:\Program Files\GitHub CLI\gh.exe"
TOKEN_CACHE = os.path.join(os.environ.get("TEMP", "."), "ghtoken.txt")


def get_token() -> str:
    if os.path.exists(TOKEN_CACHE):
        token = open(TOKEN_CACHE).read().strip()
        if token:
            return token
    p = subprocess.run(
        ["git", "credential", "fill"],
        input=b"protocol=https\nhost=github.com\n\n",
        capture_output=True,
    )
    for line in p.stdout.decode("utf-8", "replace").splitlines():
        if line.startswith("password="):
            token = line[len("password="):].strip()
            if token:
                open(TOKEN_CACHE, "w").write(token)
                return token
    raise SystemExit("no github token found in credential manager")


def main():
    if len(sys.argv) < 2:
        print("usage: gh.py <gh args...>", file=sys.stderr)
        return 2
    env = {**os.environ, "GH_TOKEN": get_token(), "GH_PROMPT_DISABLED": "1"}
    p = subprocess.run([GH, *sys.argv[1:]], env=env)
    return p.returncode


if __name__ == "__main__":
    sys.exit(main())
