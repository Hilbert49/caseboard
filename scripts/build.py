#!/usr/bin/env python3
"""build.py — assemble the single-file PTM artifact from src/.

v2.10.0: the app's SOURCE is the src/ tree (shell, vendor libs, glue, js
modules); the DEPLOYED ARTIFACT is still one self-contained HTML file at
app/CaseBoard (browser version).html — same path, same deploy.sh
workflow, same demo builder, same USB fallback.

The build is a deterministic concatenation of the manifest below, in order.
No bundling, no minification, no rewriting: the artifact reads exactly like
the source, and a mechanical split/re-assemble round-trips byte-for-byte.
That property is the review process — `--check` proves the committed artifact
matches the committed source, and scripts/test.sh runs it before every suite.

  python3 scripts/build.py           # write the artifact from src/
  python3 scripts/build.py --check   # verify artifact == assembled src (no write)

Editing rules:
  - App code lives in src/js/*.js (numeric prefixes fix the load order —
    they are plain global-scope scripts, exactly like sequential <script>
    tags; boot statements live ONLY in 90-boot.js so unit tests can load
    everything else headlessly).
  - Vendor libs are verbatim upstream files in src/vendor/ — re-vendoring is
    replacing the file, nothing else.
  - Never hand-edit the artifact in app/ — the build overwrites it, and
    --check fails the suite if it drifts from src/.
"""
import hashlib
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
ARTIFACT = ROOT / "index.html"

MANIFEST = [
    "src/shell.html",                  # <!doctype> … head, CSS tokens, theme bootstrap, body markup
    "src/vendor/xlsx-open.html",       # <script> + SheetJS provenance comment
    "src/vendor/xlsx.mini.min.js",     # verbatim upstream (cdn.sheetjs.com)
    "src/glue/10-xlsx-to-pdflib.html",
    "src/vendor/pdf-lib.min.js",       # verbatim upstream
    "src/glue/20-pdflib-to-app.html",
    "src/js/00-core.js",               # LS shim, AGENCY_CONFIG, storage, dates, modal machinery
    "src/js/10-panels.js",             # alerts, FTR, calendar, daily, roster, notes, end of day, PDFs
    "src/js/20-cms-sync.js",         # spreadsheet import + reconciliation + backups import/export
    "src/js/30-team-sync.js",          # identities, SyncFS folder adapter, snapshots
    "src/js/40-roster-sync.js",        # shared roster: LWW merge, statusAt clocks, initial sync
    "src/js/50-front-desk.js",         # frontdesk + logs + reported log + week check + broadcast + team view
    "src/js/60-paging.js",             # staff pages (v2.9.0)
    "src/js/70-start-day.js",          # start of day + supervisor exceptions
    "src/js/75-min-clients.js",        # minimum-clients view
    "src/js/80-desktop.js",            # shared-folder backups, version check, notifications, enhance init
    "src/js/85-demo-mode.js",          # PUBLIC DEMO: localStorage sync mock + seeded synthetic roster
    "src/js/90-boot.js",               # boot statements ONLY — unit tests never load this
    "src/glue/30-app-to-pwa.html",
    "src/js/95-pwa.js",                # service-worker registration + install prompt
    "src/glue/40-tail.html",
]


def assemble() -> bytes:
    out = []
    for rel in MANIFEST:
        p = ROOT / rel
        if not p.is_file():
            sys.exit(f"build: missing source slice {rel}")
        out.append(p.read_bytes())
    return b"".join(out)


def main() -> None:
    built = assemble()
    if "--check" in sys.argv:
        current = ARTIFACT.read_bytes() if ARTIFACT.is_file() else b""
        if hashlib.sha256(built).hexdigest() != hashlib.sha256(current).hexdigest():
            sys.exit(
                "build --check FAILED: app/ artifact does not match src/.\n"
                "Either src/ changed without a rebuild (run: python3 scripts/build.py)\n"
                "or the artifact was hand-edited (revert it — src/ is the source of truth)."
            )
        print(f"build --check OK: artifact matches src/ ({len(built):,} bytes)")
        return
    ARTIFACT.write_bytes(built)
    print(f"built {ARTIFACT.name}: {len(built):,} bytes from {len(MANIFEST)} slices")


if __name__ == "__main__":
    main()
