#!/usr/bin/env python3
"""Harmless synthetic job: totals made-up orders and checks the known answer."""
import hashlib
import json

orders = [{"id": i, "qty": i % 5 + 1, "price": 100 * (i % 3 + 1)} for i in range(1, 91)]
total = sum(o["qty"] * o["price"] for o in orders)
# 90 rows = 6 blocks of 15 holding every (qty, price) pair: 6 * (1+..+5) * (100+200+300).
digest = hashlib.sha256(json.dumps(orders, sort_keys=True).encode()).hexdigest()[:16]
print(json.dumps({"rows": len(orders), "total": total, "input_sha256": digest}))
raise SystemExit(0 if total == 54000 else 1)
