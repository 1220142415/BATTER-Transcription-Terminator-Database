#!/usr/bin/env python3
"""Validate experimental inputs or prepare an offline D1 bundle."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))

from bted_pipeline import BundleVerificationError, MaterializationError, verify_bundle, verify_summary
from scripts.experimental_d1 import materialize_v04_d1
from scripts.validate_experimental_release import validate_release


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    validate = commands.add_parser("validate", help="Validate frozen experimental files")
    validate.add_argument("--repo-root", type=Path, default=REPO_ROOT)
    materialize = commands.add_parser("materialize", help="Prepare a local bundle without database writes")
    materialize.add_argument("--release-root", default="data/public/v0.4.0")
    materialize.add_argument("--source-provenance", default="data/registry/internal/v0.4.0/source_provenance.json")
    materialize.add_argument("--asset-manifest", default="data/registry/browser_assets.v0.4.0.tsv")
    materialize.add_argument("--contig-registry", default=None)
    materialize.add_argument("--output-dir", required=True, help="New or empty local output directory")
    materialize.add_argument("--origin-verified", action="store_true",
                             help="Assert that the fixed assets have already passed independent origin checks")
    materialize.add_argument("--generated-at-utc", default=None)
    verify = commands.add_parser("verify-bundle", help="Validate an existing local bundle")
    verify.add_argument("--bundle-dir", required=True)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        if args.command == "validate":
            result = validate_release(args.repo_root.resolve())
        elif args.command == "verify-bundle":
            result = verify_summary(verify_bundle(args.bundle_dir))
        else:
            manifest = materialize_v04_d1(
                release_root=args.release_root,
                source_provenance_path=args.source_provenance,
                asset_manifest_path=args.asset_manifest,
                output_dir=args.output_dir,
                repo_root=REPO_ROOT,
                contig_registry_path=args.contig_registry,
                origin_verified=args.origin_verified,
                generated_at_utc=args.generated_at_utc,
            )
            verification = verify_bundle(args.output_dir)
            result = {"ok": True, "output_dir": str(Path(args.output_dir).resolve()),
                      "release_version": verification.release_version,
                      "table_counts": verification.table_counts,
                      "asset_origin_status": manifest["asset_origin"]["asset_origin_status"]}
    except (ValueError, OSError, MaterializationError, BundleVerificationError) as exc:
        print(json.dumps({"ok": False, "error": str(exc)}), file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
