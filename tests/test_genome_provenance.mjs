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
    ["OTU-32567", { status: "matched", coverage: "partial", matched_reference_contigs: 45, total_reference_contigs: 46,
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
    const metadata = { genome_id: id, otu_id: otu, genome_type: "SAG", taxonomy: otu ? "p__P; c__C;o__O;f__F;g__Example;s__Example species" : "p__P;s__", source_collection: "IMG",
      reference: { source: "GEM representative", source_path: "genomes/OTU-32567.fna.gz", source_sha256: "a".repeat(64), contigs: 46, bases: 1309253 },
      feature_counts: otu ? { tes_prediction: 0, otu_augmentation_span: 11, rfam_training_span: 5, otu_augmentation_window: 105, rfam_training_window: 5 } : {}, browser_files: {"augmentation.gff3.gz":{url:"https://example.org/augmentation.gff3.gz"}}, annotation, revision: "b".repeat(40),
    };
    select("[data-experimental-count]").textContent = "2,848";
    if (gemId) select("[data-batter-genome]").dataset.collection = "gem";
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
    assert.equal(facts["Genome ID"], gemId ? undefined : id);
    if (gemId) {
      assert.equal(select("[data-batter-id]").textContent, otu);
      assert.equal(select("[data-breadcrumb-genome]").textContent, otu);
      assert.ok(!JSON.stringify(panel).includes(gemId));
    }
    assert.equal(facts["GEM OTU"], gemId ? undefined : otu || undefined);
    assert.equal(facts["Genome source"], gemId ? undefined : "IMG");
    assert.equal(facts["Reference sequence"], gemId ? undefined : "GEM representative");
    assert.equal(facts["Input FASTA"], undefined);
    assert.equal(facts["Genome size"], gemId ? undefined : "1,309,253 bp");
    assert.equal(facts["Contigs"], "46");
    if (gemId) {
      assert.equal(facts["Completeness (CheckM)"], "87.63%");
      assert.equal(facts["Contamination (CheckM)"], "0%");
      for (const label of ["Genome type", "Collection", "Prediction set"]) assert.equal(facts[label], undefined);
    }
    assert.equal(facts["CDS annotation"], undefined);
    const taxonomy = select("[data-batter-taxonomy]");
    assert.equal(taxonomy.hidden, false);
    assert.deepEqual(taxonomy.children[1].children.map(item => item.children.map(node => node.textContent)), [
      ["Phylum", "P"], ["Class", otu ? "C" : "Not recorded"], ["Order", otu ? "O" : "Not recorded"],
      ["Family", otu ? "F" : "Not recorded"], ["Genus", otu ? "Example" : "Not recorded"],
      ["Species", otu ? "Example species" : "Not recorded"],
    ]);
    if (gemId) {
      assert.equal(taxonomy.children[0].children.length, 1);
    } else {
      assert.equal(taxonomy.children[0].children[1].textContent, "GTDB");
    }
    assert.equal(select("[data-experimental-count]").textContent, "2,848");
    assert.equal(select("[data-prediction-count]").textContent, otu ? "0" : "Not available");
    assert.equal(select("[data-training-count]").textContent, otu ? "16" : "Not available");
    assert.equal(select("[data-training-breakdown]").textContent, otu ? "OTU 11 · Rfam 5" : "");
    assert.equal(select("[data-batter-downloads]").children[0].textContent, "Putative terminators");
    assert.equal(select("[data-batter-downloads]").children[0].dataset.format, "GFF3.gz");
    assert.equal(select("[data-batter-downloads]").children[0].referrerPolicy, "no-referrer");
    assert.equal(select("[data-batter-downloads]").children[0].rel, "noreferrer");
    assert.equal(panel.children.length, 2);
    assert.ok(!JSON.stringify(panel).includes('Gene annotation:'));
    assert.ok(!JSON.stringify(panel).includes('Published third-party reannotation'));
    assert.ok(!JSON.stringify(panel).includes(metadata.reference.source_sha256));
    assert.match(select("[data-browser-status]").textContent, /unavailable/);
  }
});
