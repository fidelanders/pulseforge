#!/usr/bin/env bash
# Phase 1 spike (review section 6, item 12).
# Generates JMeter's dashboard from a real results file and prints the structure of
# statistics.json, so the field names and percentile method can be checked against
# PulseForge's own aggregates on the same JTL before any code depends on them.
#
# Usage: scripts/spike-jmeter-statistics.sh <results.jtl> <path/to/ApacheJMeter.jar>
set -euo pipefail

JTL="${1:?usage: $0 <results.jtl> <path/to/ApacheJMeter.jar>}"
JAR="${2:?usage: $0 <results.jtl> <path/to/ApacheJMeter.jar>}"
OUT_DIR="$(mktemp -d)/report"

java -jar "$JAR" -g "$JTL" -o "$OUT_DIR" >/dev/null
echo "Dashboard written to: $OUT_DIR"

python3 - "$OUT_DIR/statistics.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as fh:
    stats = json.load(fh)

print("Top-level keys:", sorted(stats.keys())[:10])
total = stats.get("Total") or stats.get("total")
if not total:
    print("No 'Total' entry found: record the real key names before coding against them.")
    sys.exit(0)
print("Total entry keys:")
for key in sorted(total.keys()):
    print(f"  {key} = {total[key]}")
print()
print("Next step: compute p95 over the same JTL with PulseForge's analyzer and compare with")
print("the pct fields above. Record the percentile method (nearest-rank or interpolated) in the spike notes.")
PY
