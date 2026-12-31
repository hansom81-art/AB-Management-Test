"""cloud.py's `blob`, kept through Vercel's own JavaScript SDK (sdk/blob.mjs), since the Python one has no conditional write. (#385)

Not deployed and not able to reach a real store: sdk/blob.mjs refuses every address but this computer's.
"""
import json
import os
import re
import subprocess

from cloud import Blocked, Changed


class SdkBlob:
    def __init__(self, script, address, token, node=("node",), seconds=10):
        """script: blob.mjs next to its installed packages. address: the Blob API. token: stays on the server, in no argument or message."""
        self.command, self.seconds = [*node, str(script)], seconds
        self.env = {"PATH": os.environ.get("PATH", ""), "VERCEL_BLOB_API_URL": address, "BLOB_READ_WRITE_TOKEN": token}  # Nothing else is passed on.

    def ask(self, raw=b"", **what):
        """-> (first line, bytes). Anything but a complete and proper answer is an OSError, so cloud.py changes nothing on it."""
        try:
            done = subprocess.run(self.command, input=json.dumps({**what, "seconds": self.seconds}).encode() + b"\n" + raw, env=self.env,
                                  stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=self.seconds * 2 + 10)
        except subprocess.TimeoutExpired:
            raise TimeoutError("blob: no answer") from None
        first, _, body = done.stdout.partition(b"\n")
        try:
            first = json.loads(first)
            whole = done.returncode == 0 and first["size"] == len(body)
        except (ValueError, KeyError, TypeError):
            whole = False
        if not whole:
            raise OSError("blob: broken answer")
        error = first.get("error")
        if error == "changed":
            raise Changed
        if error == "blocked":
            raise Blocked
        if error:
            raise OSError("blob: " + re.sub(r"\W", "", str(first.get("why")))[:40])
        return first, body

    def get(self, name):
        first, body = self.ask(op="get", name=name)
        return None if first.get("missing") else (body, first["etag"])

    def put(self, name, raw, etag):
        return self.ask(raw, op="put", name=name, etag=etag)[0]["etag"]
