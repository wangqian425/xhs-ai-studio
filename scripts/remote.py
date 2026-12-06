"""SSH 工具：支持密码 / 私钥两种方式，在服务器上执行命令并返回输出。

用法:
    python scripts/remote.py <command...>
环境变量:
    XHS_SSH_HOST, XHS_SSH_USER, XHS_SSH_PASSWORD, XHS_SSH_KEY
"""
import os
import sys
import paramiko

HOST = os.environ.get("XHS_SSH_HOST", "47.103.86.250")
USER = os.environ.get("XHS_SSH_USER", "root")
PASSWORD = os.environ.get("XHS_SSH_PASSWORD", "")
KEY = os.environ.get("XHS_SSH_KEY", "")


def connect():
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    kwargs = dict(hostname=HOST, username=USER, timeout=120, banner_timeout=180, auth_timeout=180)
    if KEY:
        kwargs["key_filename"] = KEY
        kwargs["look_for_keys"] = True
    if PASSWORD:
        kwargs["password"] = PASSWORD
    client.connect(**kwargs)
    return client


def main():
    # 命令来源：参数，或 stdin（推荐，避免多层 shell 引号转义）
    if len(sys.argv) > 1 and sys.argv[1] != "-":
        cmd = " ".join(sys.argv[1:])
    else:
        cmd = sys.stdin.read()
    # PowerShell 管道会带 UTF-8 BOM，必须去掉，否则首行命令变成 "<BOM>cd" 而失败
    cmd = cmd.lstrip("\ufeff")
    if not cmd.strip():
        print("no command given", file=sys.stderr)
        return 2
    client = connect()
    try:
        chan = client.get_transport().open_session()
        chan.exec_command(cmd)
        out = chan.makefile("rb").read().decode("utf-8", "replace")
        err = chan.makefile_stderr("rb").read().decode("utf-8", "replace")
        code = chan.recv_exit_status()
        if out:
            print(out, end="" if out.endswith("\n") else "\n")
        if err:
            sys.stderr.write(err)
        return code
    finally:
        client.close()


if __name__ == "__main__":
    sys.exit(main())
