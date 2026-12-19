"""A stdlib-only stdio client. Pass a trusted local config and optionally a list:field, operation and text."""
import json
import os
import subprocess
import sys

with open(sys.argv[1]) as source:
    spec = json.load(source)["mcpServers"]["spaces"]
process = subprocess.Popen(
    [spec["command"], *spec["args"]], env={"PATH": os.environ["PATH"], **spec["env"]},
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8"
)


def request(method, params, number=None):
    msg = {"jsonrpc": "2.0", "method": method, "params": params}
    if number is not None:
        msg["id"] = number
    print(json.dumps(msg), file=process.stdin, flush=True)
    if number is None:
        return
    reply = json.loads(process.stdout.readline())
    if reply.get("id") != number or "error" in reply:
        raise SystemExit("Protocol error")
    return reply["result"]


def call(name, args, number):
    result = request("tools/call", {"name": name, "arguments": args}, number)
    if result.get("isError"):
        raise SystemExit(name + " unavailable")
    print(name, json.dumps(result["structuredContent"], ensure_ascii=False))
    return result["structuredContent"]


try:
    hello = request("initialize", {
        "protocolVersion": "2025-06-18", "capabilities": {},
        "clientInfo": {"name": "local-example", "version": "1"}
    }, 1)
    if hello["protocolVersion"] != "2025-06-18":
        raise SystemExit("Unexpected protocol")
    request("notifications/initialized", {})
    print("tools", [tool["name"] for tool in request("tools/list", {}, 2)["tools"]])
    grants = call("list_collections", {}, 3)["collections"]
    if len(sys.argv) > 2:
        scope = sys.argv[2]
        grant = next((s for s in grants if s["list"] == scope), None)
        if not grant:
            raise SystemExit("List unavailable")
        if grant["read"]:
            call("read_records", {"list": scope}, 4)
        if len(sys.argv) == 5:
            call("propose_record", {"list": scope, "operation": sys.argv[3], "text": sys.argv[4]}, 5)
finally:
    process.stdin.close()
    process.wait(timeout=12)
