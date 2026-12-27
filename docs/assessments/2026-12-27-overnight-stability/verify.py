"""Check the exported rows against the 12-hour schedule and synthetic inputs.

Run with Python 3.10+ from any directory. This offline check cannot verify a
private Git tree, receipts, or model execution. Those were checked on the host.
"""

import csv
from datetime import datetime, timedelta, timezone
from math import ceil
from pathlib import Path

ROOT = Path(__file__).parent
START = datetime(2026, 12, 26, 5, 10, tzinfo=timezone.utc)
PLANS = {
    "supply": ("buy", 12, 14),
    "latency": ("latency", 20, 15),
    "orders": ("revenue", 24, 14),
    "shifts": ("payroll", 30, 16),
    "surplus": ("surplus", 36, 13),
}


def expected(work, version):
    """Recompute from the fixture formula, independent of the generated shell scripts."""
    v = version
    if work == "latency":
        valid = sorted((73 * i + 47 * v) % 801 for i in range(1, 102) if (i + v) % 13)
        return len(valid), sum(x > 500 for x in valid), valid[ceil(0.95 * len(valid)) - 1]
    if work == "orders":
        # IDs divisible by seven were repeated in the source. Count each ID once.
        paid = [i for i in range(1, 64) if (i + v) % 9]
        qty = {i: (i + v) % 5 + 1 for i in paid}
        revenue = sum(qty[i] * ((71 * i + 37 * v) % 193 + 12) for i in paid)
        return len(paid), sum(qty.values()), revenue
    if work == "shifts":
        pay = [0, 0, 0]
        for i in range(84):
            hours = (5 * i + 3 * v) % 10 + 2
            team = i % 3
            pay[team] += (hours * 2 + max(0, hours - 8)) * (550 + team * 100)
        return pay
    balance = []
    for i in range(1, 42):
        available = (7 * i + 11 * v) % 41 + (2 * i + v) % 11
        required = (3 * i + 2 * v) % 29 + i % 7 + 4
        balance.append(available - required)
    if work == "supply":
        short = [-x for x in balance if x < 0]
        return len(short), sum(short)
    excess = [x for x in balance if x > 0]
    return len(excess), sum(excess), max(excess, default=0)


def main():
    if not __debug__:
        raise RuntimeError("Enable Python assertions to run the evidence checks")
    with (ROOT / "occurrences.csv").open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    assert len(rows) == len({row["publication"] for row in rows}) == 175
    for work, (name, minutes, limit) in PLANS.items():
        history = [row for row in rows if row["work"] == work]
        report = bytearray()
        for n, elapsed in enumerate(range(0, 721, minutes), 1):
            row = history[n - 1]
            due = (START + timedelta(minutes=elapsed)).strftime("%Y-%m-%dT%H:%M:%SZ")
            version = sum(elapsed >= t for t in range(15, 720, 120))
            assert int(row["number"]) == n and row["due"] == due, row
            assert int(row["version"]) == version, row
            assert 0 < int(row["requests"]) <= int(row["limit"]) == limit, row
            assert row["base"] != row["publication"] and int(row["tools"]) > 0, row
            fields = ",".join(map(str, expected(work, version)))
            report.extend(f"{due},{fields}\n".encode("ascii"))
            assert int(row["bytes"]) == len(report), row
        assert len(history) == 720 // minutes + 1
        assert (ROOT / f"{name}.csv").read_bytes() == report, work
        print(work, len(history), "rows verified")
    for key in ("attempts", "requests", "tools"):
        print(key, sum(int(row[key]) for row in rows))


if __name__ == "__main__":
    main()
