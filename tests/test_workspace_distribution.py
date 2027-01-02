"""The sender knows the board. A new browser gets no other settings or privileges."""
from pathlib import Path
import subprocess
import unittest


class Distribution(unittest.TestCase):
    def test_clean_device_and_restart(self):
        subprocess.run(["node", "--input-type=module", "-e", r"""
import assert from "node:assert/strict";
import { boardApp, distributionLink, receiveBoard } from "./docs/workspace/systems.js";
const base = "https://example.org/workspace/?anything#status", key = "ab-workspace.links";
const board = "https://claude.ai/artifact/SYNTHETIC123456";
let db = new Map();
globalThis.localStorage = { getItem: k => db.get(k) ?? null, setItem: (k,v) => db.set(k,v) };
assert.equal(distributionLink("https://example.org/artifact/SYNTHETIC123456", base), null);
const url = distributionLink(board + "?private=yes#hidden", base);
assert.equal(url, "https://example.org/workspace/#board=artifact/SYNTHETIC123456");
const hash = new URL(url).hash;
for (const storage of [new Map(), new Map()]) {
  db = storage;
  assert.equal(boardApp(), null);
  for (const path of ["javascript:alert(1)", "//example.org/artifact/SYNTHETIC123456",
      "artifact/short", "artifact/12345678?q", "artifact/12345678%2f", "artifact/12345678#more"]) {
    assert.ok(receiveBoard("#board=" + path));
    assert.equal(db.size, 0);
  }
  assert.equal(receiveBoard(hash), "");
  assert.equal(boardApp(), board);
  assert.deepEqual(JSON.parse(db.get(key)), {requests:{dashboard:board}});
  assert.equal(receiveBoard("#home"), null);
  assert.equal(receiveBoard(hash), "");
  assert.ok(receiveBoard(hash + "other"));
  assert.equal(boardApp(), board);
  db.set("ab-workspace.other", "1");
  assert.equal(boardApp(), null);
  assert.ok(receiveBoard(hash));
  assert.equal(distributionLink(board, base), null);
}
db = new Map([[key, JSON.stringify({more:[],requests:{sheet:"https://docs.google.com/spreadsheets/d/SYNTHETIC123456789012/edit"}})]]);
assert.equal(receiveBoard(hash), "");
assert.ok(JSON.parse(db.get(key)).requests.sheet);
assert.deepEqual(JSON.parse(db.get(key)).more, []);
globalThis.localStorage = {getItem:()=>null, setItem(){throw Error("blocked")}};
assert.ok(receiveBoard(hash));
"""], cwd=Path(__file__).resolve().parents[1], check=True)
