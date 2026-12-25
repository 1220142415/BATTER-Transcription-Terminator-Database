import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const script = readFileSync(new URL("../site/assets/batter-browser.js", import.meta.url), "utf8");

test("genome provenance uses registered metadata and remains readable when the browser is unavailable", async () => {
  for (const [otu, annotation, gemId] of [
    ["OTU-2832", {status:"unavailable"}, "2004178001_1"],
    ["OTU-32567", {status:"unavailable"}, "2228664028"],
    ["OTU-32567", { status: "unavailable" }], ["", { status: "unavailable" }],
    ["OTU-32567", { status: "matched", recovered:true, coverage: "partial", matched_reference_contigs: 45, total_reference_contigs: 46,
      annotation_origin_label: "Published third-party reannotation" }]]) {
    const element = () => ({ children: [], dataset: {}, hidden: true, textContent: "",
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      setAttribute() {},
      addEventListener() {}, removeEventListener() {},
    });
    const nodes = new Map();
    const select = selector => {
      if (!nodes.has(selector)) nodes.set(selector, element());
      return nodes.get(selector);
    };
    const id = gemId || "2228664028";
    const metadata = { genome_id: id, otu_id: otu, genome_type: "SAG", taxonomy: otu ? "p__P; c__C;o__O;f__F;g__Example;s__Example species" : "p__;s__", source_collection: "IMG",
      reference: { source: "GEM representative", source_path: "genomes/OTU-32567.fna.gz", source_sha256: "a".repeat(64), contigs: 46, bases: 1309253 },
      feature_counts: otu ? { tes_prediction: 0, otu_augmentation_span: 11, rfam_training_span: 5, otu_augmentation_window: 105, rfam_training_window: 5 } : {}, browser_files: {
        "reference.fa.gz": {}, "prediction.gff3.gz": {}, "genes.gff3.gz": {}, "genes.gff3": {},
        ...(otu ? {"augmentation.gff3.gz":{}} : {"prediction.bed.gz":{revision:"c".repeat(40)}})
      }, asset_revision:"d".repeat(40), annotation, revision: "b".repeat(40),
    };
    select("[data-experimental-count]").textContent = "2,848";
    if (gemId) select("[data-batter-genome]").dataset.collection = "gem";
    if (!otu) {
      select("[data-batter-genome]").dataset.collection = "gtdb";
      metadata.classifications = {default_system:"ncbi", default_version:"",
        records:[{system:"ncbi",taxonomy_version:"",tax_id:511145,source_url:"https://official.test/511145"}]};
    }
    if (gemId === "2004178001_1") metadata.source_collection = "GEM";
    const routeId = gemId ? otu : id;
    const routeCollection = gemId ? "gem" : "gtdb";
    runInNewContext(script, {
      document: { baseURI: `https://bted.example/${routeCollection}/genome`, querySelector: select, createElement: element },
      location: { href: `https://bted.example/${routeCollection}/${routeId}`, pathname: `/${routeCollection}/${routeId}`, search: "" },
      history: { replaceState() {} }, URL, URLSearchParams,
      fetch: async url => ({ ok: !String(url).includes("/config"), json: async () => String(url).includes("/checkm/") ? { [id]: [87.63, 0] } : metadata }),
    });
    await new Promise(resolve => setImmediate(resolve));
    const panel = select("[data-batter-provenance]");
    const facts = Object.fromEntries(panel.children[1].children.map(item => item.children.map(node => node.textContent)));
    assert.equal(panel.hidden, false);
    assert.equal(facts["Genome ID"], gemId || !otu ? undefined : id);
    if (gemId) {
      assert.equal(select("[data-batter-id]").textContent, otu);
      assert.equal(select("[data-breadcrumb-genome]").textContent, otu);
      assert.ok(!JSON.stringify(panel).includes(gemId));
    }
    assert.equal(facts["GEM OTU"], gemId ? undefined : otu || undefined);
    assert.equal(facts["Genome source"], gemId || !otu ? undefined : "IMG");
    assert.equal(facts["Reference sequence"], gemId || !otu ? undefined : "GEM representative");
    assert.equal(facts["Input FASTA"], undefined);
    assert.equal(facts["Genome size"], gemId || !otu ? undefined : "1,309,253 bp");
    assert.equal(facts["Contigs"], otu ? "46" : undefined);
    if (gemId) {
      assert.equal(facts["Completeness (CheckM)"], "87.63%");
      assert.equal(facts["Contamination (CheckM)"], "0%");
      for (const label of ["Genome type", "Collection", "Prediction set"]) assert.equal(facts[label], undefined);
    }
    assert.equal(facts["CDS annotation"], undefined);
    const taxonomy = select("[data-batter-taxonomy]");
    assert.equal(taxonomy.hidden, false);
    assert.deepEqual(taxonomy.children[1].children.map(item => item.children.map(node => node.textContent)), [
      ["Phylum", otu ? "P" : "Not assigned"], ["Class", otu ? "C" : "Not assigned"], ["Order", otu ? "O" : "Not assigned"],
      ["Family", otu ? "F" : "Not assigned"], ["Genus", otu ? "Example" : "Not assigned"],
      ["Species", otu ? "Example species" : "Not assigned"],
    ]);
    if (!otu) {
      assert.equal(taxonomy.children[0].children[0].textContent, "NCBI Taxonomy");
      assert.equal(taxonomy.children[0].children[1].textContent, "TaxID 511145 ↗");
      assert.equal(taxonomy.children[0].children[1].href, "https://official.test/511145");
    } else if (gemId) {
      assert.equal(taxonomy.children[0].children.length, 1);
    } else {
      assert.equal(taxonomy.children[0].children[1].textContent, "GTDB");
    }
    assert.equal(select("[data-experimental-count]").textContent, "2,848");
    assert.equal(select("[data-prediction-count]").textContent, otu ? "0" : "Not available");
    assert.equal(select("[data-training-count]").textContent, otu ? "16" : "Not available");
    assert.equal(select("[data-training-breakdown]").textContent, otu ? "OTU 11 · Rfam 5" : "");
    const files = select("[data-genome-package-files]").children;
    assert.equal(select("[data-download-genome-package]").disabled, false);
    assert.deepEqual(files.map(a => a.dataset.zipPath), [
      "reference.fa.gz", "prediction.gff3.gz", otu ? "putative.gff3.gz" : "prediction.bed.gz",
      ...(annotation.recovered ? ["genes.gff3"] : []),
    ].map(name => routeId + "/" + name));
    for (const file of files) {
      const url = new URL(file.href);
      assert.equal(url.origin, "https://bted.example");
      assert.equal(url.searchParams.get("revision"), metadata.revision);
    }
    if (!otu) assert.equal(new URL(files[2].href).searchParams.get("asset_revision"), "c".repeat(40));
    assert.equal(panel.children.length, 2);
    assert.ok(!JSON.stringify(panel).includes('Gene annotation:'));
    assert.ok(!JSON.stringify(panel).includes('Published third-party reannotation'));
    assert.ok(!JSON.stringify(panel).includes(metadata.reference.source_sha256));
    assert.match(select("[data-browser-status]").textContent, /unavailable/);
  }
});
