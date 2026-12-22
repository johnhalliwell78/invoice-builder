"""Fail CI when Testcontainers skips, or Gradle misses, an integration suite."""
from pathlib import Path
from xml.etree import ElementTree

backend = Path(__file__).resolve().parents[1]
sources = backend / "src/test/java"
reports = backend / "build/test-results/test"
suites = sorted(sources.rglob("*IT.java"))
if not suites:
    raise SystemExit("No integration test sources found")

total = 0
for source in suites:
    name = ".".join(source.relative_to(sources).with_suffix("").parts)
    path = reports / f"TEST-{name}.xml"
    if not path.is_file():
        raise SystemExit(f"Missing integration test report for {name}")
    suite = ElementTree.parse(path).getroot()
    count = int(suite.attrib["tests"])
    if not count or any(int(suite.attrib[k]) for k in ("skipped", "errors", "failures")):
        raise SystemExit(f"Incomplete or failing integration suite in {path.name}")
    total += count

print(f"Verified {total} integration tests in {len(suites)} suites")
