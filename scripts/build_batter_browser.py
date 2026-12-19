"""Build the two runtime registries used by computational genome browsers."""
import json
import re
from pathlib import Path


def read_browser_catalogue():
    catalogue = Path(__file__).resolve().parents[1] / "data/registry/batter-browser.json"
    data = json.loads(catalogue.read_text(encoding="utf-8"))
    overlays_path = catalogue.parent / "batter-overlays.json"
    overlays = json.loads(overlays_path.read_text(encoding="utf-8")) if overlays_path.exists() else {"genomes": {}}
    if overlays.get("revision") == data["revision"]:
        data["reference_sizes"] = {genome: [sum(contig["length"] for contig in item["batter_contigs"].values()), len(item["batter_contigs"])]
                                   for genome, item in overlays["genomes"].items()}
    return data, overlays


def build(site_root, assemblies):
    data, overlays = read_browser_catalogue()
    (site_root / "assets/batter-browser.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    experimental = {accession: f"/jbrowse/assemblies/{accession}.config.json" for accession in assemblies}
    registry = {"revision": data["revision"], "experimental": experimental,
                "overlays": overlays["genomes"] if overlays.get("revision") == data["revision"] else {}}
    recovery_path = Path(__file__).resolve().parents[1] / 'data/registry/annotation-recovery.json'
    if recovery_path.exists():
        recovery = json.loads(recovery_path.read_text(encoding='utf-8'))
        if recovery['reference_revision'] != data['revision'] or not re.fullmatch(r'[0-9a-f]{40}', recovery.get('annotation_revision', '')):
            raise ValueError('Annotation supplement must pin the published reference and annotation revisions')
        registry['annotation_recovery'] = recovery
    # The production annotation registry is large: whitespace-free JSON preserves
    # all fields and stays under the Worker static-asset per-file budget.
    (site_root / "assets/genome-browsers.json").write_text(
        json.dumps(registry, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
