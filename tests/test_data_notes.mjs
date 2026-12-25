import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

test("curated links encode the declared reference, location and registered public track set", () => {
  const manifest = JSON.parse(readFileSync(new URL("../site/assets/examples.json", import.meta.url), "utf8"));
  assert.equal(manifest.examples.length, 2);
  for (const e of manifest.examples) {
    const url = new URL(e.view_url);
    assert.equal(url.pathname, "/" + e.collection + "/" + e.genome_id);
    assert.equal(url.searchParams.get("ref"), e.contig);
    assert.equal(Number(url.searchParams.get("center")), e.center);
    assert.equal(url.searchParams.get("tracks"), e.tracks.map(([id, height]) => id + ":" + height).join(","));
    assert(e.center >= e.start && e.center <= e.end);
    assert(e.tracks.length > 2);
    assert(e.pmids.length || e.doi);
  }
});

test("static anatomy matches live strand colours and the inclusive Primary zone", () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  const notes = read("../site/data-notes.html"), css = read("../site/css/style.css"), plugin = read("../jbrowse-plugin/src/plugin.js");
  for (const colour of ["#0f766e", "#be123c"]) {
    assert(plugin.includes(colour));
    assert(css.includes(colour));
  }
  assert(plugin.includes("get(feature,'bted_primary_class')!='non-primary'"));
  assert.doesNotMatch(notes, /Show non-primary|hide non-primary|including hidden sites|even when hidden/i);
  const definition = notes.split('data-concept="1"')[1].split('</tr>')[0];
  assert.match(definition, /Primary 3′ ends<\/th>.*Transcript 3′ ends and predicted terminators whose 3′ boundary lies 1–128 nt downstream of a coding sequence \(CDS\) on the same strand are classified as primary \(filled symbols\); all others are classified as non-primary \(hollow symbols\)\./);
  assert.match(definition, /Bacterial transcript 3′ ends cluster shortly downstream of CDSs, and this cutoff is expected to capture most primary termination events.*Jin et al\./);
  assert.doesNotMatch(definition, /remain unclassified|Term-seq|Rend-seq|functional transcript/i);
  const header = notes.split('data-track-kind="endpoint">')[1].split('</g>')[0];
  assert.match(header, />Total 3<\/text>/);
  assert.doesNotMatch(header, /Primary/i);
  assert.match(notes, /data-concept="2".*Track counts<\/th>.*Total on the track header shows the count across both strands of the current contig\. Track total in Track menu \(⋮\) → About track shows the count across all contigs in the track\./);
  const tracks = notes.split('data-track-stack="true">')[1].split('</svg>')[0];
  assert.doesNotMatch(tracks, /3′ end:|1,\d{3}|\(\d+ nt\)/);
  assert.deepEqual([...tracks.matchAll(/>(Primary|Non-primary)<\/text>/g)].map(m => m[1]), ['Primary', 'Non-primary', 'Primary']);
  assert.equal((tracks.match(/>1–128 nt downstream</g) || []).length, 2);
  for (const [strand, cds, positions] of [['+', 1050, [1100, 1210]], ['-', 1240, [1226]]]) {
    const lane = notes.split('data-strand="' + strand + '"')[1].split('</g>')[0];
    const direction = strand === '+' ? 1 : -1;
    const bounds = [cds + direction, cds + direction * 128].sort((a, b) => a - b);
    assert(lane.includes('data-cds-end="' + cds + '" data-zone-start="' + bounds[0] + '" data-zone-end="' + bounds[1] + '"'));
    const flags = [...lane.matchAll(/<path class="anatomy-flag"[^>]+>/g)];
    assert.equal(flags.length, positions.length);
    positions.forEach((position, i) => {
      const distance = (position - cds) * direction;
      const primary = distance >= 1 && distance <= 128;
      assert.equal(flags[i][0].includes('fill="none"'), !primary);
      assert(flags[i][0].includes('d="M' + (40 + (position - 1000) * 3.2) + ' '));
    });
  }
  const examples = JSON.parse(read("../site/assets/examples.json"));
  const b = examples.examples.find(e => e.id === "pyrr-neighborhood");
  assert.equal(b.features.find(f => f.type === "experimental_3prime_end").position - b.features.find(f => f.type === "gene").end, 118);
  assert(!notes.includes("Copy metadata"));
  assert(!notes.includes("Download JSON"));
});

test("Data types distinguishes experimental positions, conserved structures and genome-wide predictions", () => {
  const notes = readFileSync(new URL("../site/data-notes.html", import.meta.url), "utf8");
  const intro = notes.split('<section id="data-types">')[1].split('</section>')[0];
  assert(notes.includes('<a href="#data-types">Data types</a>'));
  assert(intro.includes('<h2>1. Data types</h2>'));
  assert.deepEqual([...intro.matchAll(/<dt>(.*?)<\/dt>/g)].map(match => match[1]),
    ['Experimental transcript 3′ ends', 'Putative terminators', 'Predicted terminators']);
  assert(!intro.includes('<h3'));
  assert(!intro.includes('<table'));
  assert(intro.includes('<div><dt>Experimental transcript 3′ ends</dt>'));
  const experimental = intro.split('<dt>Experimental transcript 3′ ends</dt>')[1].split('</dd>')[0];
  assert.equal(experimental, '<dd>All experimental transcript 3′ ends in the current BTED release are derived from published Term-seq, Rend-seq, SEnd-seq, or Nanopore native RNA-seq datasets.');
  const prediction = intro.split('<dt>Predicted terminators</dt>')[1].split('</dd>')[0];
  assert(prediction.includes('genome-wide scans'));
  assert(prediction.includes('BATTER deep-learning model'));
  assert.doesNotMatch(prediction, /false-positive|0\.1 per kb/i);
  const putative = intro.split('<div><dt>Putative terminators</dt>')[1].split('</dd>')[0];
  assert.match(putative, /transcript 3′ ends downstream of bacterial protein-coding genes/);
  assert.match(putative, /Rho-independent and Rho-dependent termination/);
  assert.match(putative, /conserved downstream of homologous genes in closely related species/);
  assert.match(putative, /Using the data augmentation pipeline described by .*Jin et al.*candidate 3′-end-associated stem-loop regions.*included in BTED as putative terminators/);
  assert.doesNotMatch(putative, /\bprimary\b|\bRIT\b|\bRDT\b|\bGEM\b|\btrain(?:ing|ed)?\b/i);
  for (const entry of [prediction, putative]) assert(entry.includes('href="https://doi.org/10.1186/s40168-026-02454-1"'));
});

test("Data notes presents curation as a workflow and cites the original assays", () => {
  const notes = readFileSync(new URL("../site/data-notes.html", import.meta.url), "utf8");
  const curation = notes.split('<section id="curation">')[1].split('</section>')[0];
  assert(curation.includes('<figure class="curation-figure"'));
  assert(!curation.includes('shared sequencing data'));
  assert(!curation.includes('cross-dataset totals'));
  assert(!curation.includes('<details'));
  assert(!curation.includes('Workflow details'));
  const graph = readFileSync(new URL('../site/assets/curation-flow.js', import.meta.url), 'utf8');
  assert(notes.includes('Nanopore native RNA-seq'));
  const assays = notes.split('<section id="sequencing-methods">')[1].split('</section>')[0];
  assert(notes.includes('<a href="#sequencing-methods">Sequencing methods</a>'));
  assert(assays.includes('<h2>3. Sequencing methods</h2>'));
  const expectedAssays = [
    ['Term-seq', '10.1126/science.aad9822'],
    ['Rend-seq', '10.1016/j.cell.2018.03.007'],
    ['SEnd-seq', '10.1038/s41564-019-0500-z'],
    ['Nanopore native RNA-seq', '10.1128/mbio.00524-22'],
  ];
  const entries = [...assays.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/gs)];
  assert.deepEqual(entries.map(([, label]) => label), expectedAssays.map(([label]) => label));
  const rend = entries.find(([, label]) => label === 'Rend-seq')[2];
  assert.doesNotMatch(rend, /For BTED reanalysis|background mean|Author-reported endpoint sets/);
  for (const [index, [label, doi]] of expectedAssays.entries()) {
    const definition = entries[index][2];
    assert(definition.includes(`href="https://doi.org/${doi}"`), label);
    if (label === 'Nanopore native RNA-seq') {
      assert.match(definition, /Forquet et al\. \(<em>mBio<\/em>, 2022\)<\/a> added poly\(A\) tails/);
    } else {
      assert.match(definition, /et al\., <em>[^<]+<\/em>, \d{4}<\/a>/, label);
    }
  }
  assert(assays.trimEnd().endsWith('</dl>'));
  for (const removed of ['PMID', '35524564', '39883015', 'longer than 1 kb', 'Rend-seq / 3′-end-seq', 'Herzel', 'Taggart']) {
    assert(!assays.includes(removed), removed);
  }
  assert(!notes.includes('Unified references'));
  assert(!graph.includes('RNAtag-seq'));
  assert(!graph.includes('TRS'));
  assert.deepEqual([...graph.matchAll(/\{ id: "([a-z]+)", title:/g)].map(match => match[1]),
    ['scope', 'reference', 'integration', 'delivery']);
  for (const criterion of [
    'Select published studies', 'single-nucleotide resolution',
    'Extract author-reported 3′-end coordinates', 'sequencing data reanalysis',
    'Merge identical strand-specific 3′-end coordinates across experimental conditions for each study',
    'Map 3′-end coordinates from alternative assemblies to a common reference genome',
  ]) assert(graph.includes(criterion), criterion);
  assert.equal((graph.match(/text: "/g) || []).length, 4);
  assert(!/collected and verified|Publication date|CDS annotation|curation-label/.test(graph));
  assert(graph.includes('const mobile = previousWidth < 600'));
  assert(graph.includes('mobile ? diagramWidth - margin * 2'));
  for (const removedStagePhrase of ['Within a condition', 'Across references']) {
    assert(!graph.includes(removedStagePhrase), removedStagePhrase);
  }
  assert(!graph.includes('Key:'));
  for (const removed of ["Feature format", "BATTER sequence-based predictions", "R207.0", "Each dataset retains its original assay", "How BATTER identifies putative terminators", "CMfinder"]) assert(!notes.includes(removed), removed);
  assert(notes.includes('<a href="#downloads">Downloads</a>'));
  assert(notes.includes('<a href="#citation">Citation</a>'));
  assert(notes.includes('<section id="citation">'));
  for (const retiredId of ['organization', 'files', 'cite', 'evidence', 'methods', 'versions']) {
    assert(!notes.includes(`id="${retiredId}"`), retiredId);
  }
  assert(notes.includes("https://doi.org/10.1186/s40168-026-02454-1"));
});

test("track callouts match explanations and explanatory copy uses impersonal wording", () => {
  const notes = readFileSync(new URL("../site/data-notes.html", import.meta.url), "utf8");
  const manifest = readFileSync(new URL("../site/assets/examples.json", import.meta.url), "utf8");
  const graph = readFileSync(new URL("../site/assets/curation-flow.js", import.meta.url), "utf8");
  for (let n = 1; n <= 4; n++) {
    assert.equal((notes.match(new RegExp('data-callout="' + n + '"', 'g')) || []).length, 1);
    const conceptRows = [...notes.matchAll(/data-concept="([\d ]+)"/g)];
    assert.equal(conceptRows.filter(row => row[1].split(' ').includes(String(n))).length, 1);
  }
  assert.doesNotMatch(notes, /data-callout="[5-9]"|data-concept="[5-9]"/);
  assert(notes.includes('data-track-kind="endpoint"'));
  assert(!notes.includes('anatomy-row-label'));
  for (const prose of [notes, manifest, graph]) {
    assert(!/\b(?:we|you)\b|\bCompare\b/i.test(prose));
  }
  for (const letter of 'AB') {
    assert.equal((notes.match(new RegExp('data-control-mark="' + letter + '"', 'g')) || []).length, 1);
    assert.equal((notes.match(new RegExp('data-control="' + letter + '"', 'g')) || []).length, 1);
  }
  assert.doesNotMatch(notes, /data-control-mark="[C-F]"|data-control="[C-F]"/);
  for (const label of ['Open the track selector to add tracks. Click × on a track header to hide it.', 'Track menu (⋮)']) assert(notes.includes(label), label);
  assert(notes.includes('data-control-track-source="true"'));
  assert(notes.includes('data-control-menu-detail="true"'));
  assert(notes.includes('data-track-kind="sequence"'));
  assert(notes.includes('data-sequence-inset="true"'));
  assert.doesNotMatch(notes, /Reference orientation|Horizontally flip|data-control-mark="G"|Open track selector/);
  assert(!notes.includes('Visible region GFF3'));
  assert(notes.includes('data-track-menu-icon="true"'));
  assert(!notes.includes('notes-browser-facts'));
  assert(!notes.includes('duplicate sites on the same strand merged across studies'));
  const signalRow = notes.split('data-concept="3"')[1].split('</tr>')[0];
  const terminatorRow = notes.split('data-concept="4"')[1].split('</tr>')[0];
  assert(signalRow.includes('Sequencing signals') && signalRow.includes('scaled to the visible window'));
  assert(notes.includes('>Putative terminator region</text>'));
  assert(notes.includes('>Predicted terminator region</text>'));
  assert(notes.includes('data-callout="4"'));
  const legend = notes.split('aria-label="Diagram legend">')[1].split('</div>')[0];
  assert.deepEqual([...legend.matchAll(/<\/svg>([^<]+)<\/span>/g)].map(m => m[1]), ['Transcript 3′ end', 'Terminator region']);
  assert.doesNotMatch(notes, /Region (?:\+ )?3′ boundary/);
  assert(terminatorRow.includes('Terminator regions') && terminatorRow.includes('Putative and predicted terminators are shown as directed intervals, with the arrowhead at the 3′ end.'));
  assert.doesNotMatch(terminatorRow, /training|GEM|sequence windows|not mapped RNA ends/i);
  assert(!notes.includes('Regions are shown as horizontal bars'));
});

test("download formats, bulk downloads and robots policy stay consistent", () => {
  const notes = readFileSync(new URL("../site/data-notes.html", import.meta.url), "utf8");
  const robots = readFileSync(new URL("../site/robots.txt", import.meta.url), "utf8");
  const files = notes.split('<section id="downloads">')[1].split('</section>')[0];
  assert.doesNotMatch(files, /GFF3 uses|half-open coordinates/);
  assert(files.includes('Genome pages provide Download ZIP for all files (and Metadata (TSV) for Experimental).'));
  assert(files.includes('Individual files are available via the track menu (⋮) → Download track data (Visible region or Full file where supported).'));
  assert(files.includes('<div id="bulk-download">'));
  assert(files.includes('href="assets/experimental-metadata.tsv" download'));
  const registry = name => readFileSync(new URL("../data/registry/" + name, import.meta.url), "utf8");
  const [header, ...rows] = registry("experimental-metadata.tsv").trimEnd().split(/\r?\n/);
  const columns = header.split("\t");
  const values = key => new Set(rows.map(row => row.split("\t")[columns.indexOf(key)]).filter(Boolean));
  const ids = values("assembly");
  const collection = JSON.parse(registry("home_statistics.json")).collections.find(c => c.collection === "experimental");
  assert.equal(ids.size, collection.browse_total);
  assert.equal(rows.reduce((n,row)=>n+Number(row.split('\t')[9]),0), collection.feature_totals.endpoints);
  assert.equal(rows.find(row=>row.startsWith('40524956\t')).split('\t')[columns.indexOf('related_dataset')], '');
  assert.equal(values("pmid").size, collection.coverage.publication_count);
  assert(files.includes('href="assets/experimental-publications.tsv" download'));
  const [paperHeader, ...papers] = registry("experimental-publications.tsv").trimEnd().split(/\r?\n/);
  assert.deepEqual(paperHeader.split("\t"), ["pmid","doi","article_title","authors","journal","publication_year"]);
  assert.equal(columns.length, 16);
  assert(columns.includes("raw_data_accessions"));
  assert(columns.includes("taxonomy"));
  assert(!columns.includes("taxonomy_lineage"));
  assert(!columns.includes("collection_origin"));
  assert(columns.includes("related_dataset"));
  assert(!columns.includes("data_reuse"));
  assert(!columns.includes("related_pmid"));
  assert(!columns.includes("source_id"));
  assert.equal(papers.length, values("pmid").size);
  assert.deepEqual(new Set(papers.map(r => r.split("\t")[0])), values("pmid"));
  assert.equal(new Set(rows.map(r => r.split("\t")[0] + ":" + r.split("\t")[columns.indexOf("assembly")])).size, rows.length);
  assert(files.includes('https://huggingface.co/datasets/liurulong/BTED'));
  assert(!files.includes('Reference taxonomy describes'));
  assert(!files.includes('additional datasets'));
  for (const removed of ['programmatic-access', 'api-routes', 'ai-access', 'ai-prompt', 'curl-example', 'api-guide.md', 'llms.txt']) {
    assert(!files.includes(removed), removed);
  }
  assert(!existsSync(new URL("../site/api-guide.md", import.meta.url)));
  assert(!existsSync(new URL("../site/llms.txt", import.meta.url)));
  assert.deepEqual(robots.trim().split(/\r?\n/), ['User-agent: *', 'Allow: /']);
});

test("copy buttons offer a selectable fallback when clipboard access fails", async () => {
  const source = readFileSync(new URL("../site/assets/copy-text.js", import.meta.url), "utf8");
  let handler, copied, fallback;
  const status = { textContent: "" };
  const box = { querySelector: selector => selector === "[data-copy-status]" ? status : fallback, append: node => { fallback = node; } };
  const button = { dataset: { copyValue: "curl -fL https://example.test/file -o file" }, textContent: "Copy curl", closest: () => box };
  const sandbox = {
    document: { addEventListener: (_, fn) => { handler = fn; }, createElement: () => ({ dataset: {}, setAttribute() {}, focus() {}, select() { this.selected = true; } }) },
    navigator: { clipboard: { writeText: async value => { copied = value; } } },
    setTimeout: () => 1, clearTimeout() {},
  };
  runInNewContext(source, sandbox);
  const target = { closest: selector => selector === "[data-command-tab]" ? null : button };
  await handler({ target });
  assert.equal(copied, button.dataset.copyValue);
  assert.equal(button.textContent, "Copied");
  delete button.dataset.copyValue;
  button.dataset.copyTarget = 'edited-command';
  const editor = { value: 'curl -fL "https://example.test/changed" -o changed.tsv', textContent: 'original command' };
  sandbox.document.getElementById = () => editor;
  await handler({ target });
  assert.equal(copied, editor.value);
  sandbox.navigator.clipboard.writeText = async () => { throw new Error("denied"); };
  await handler({ target });
  assert.equal(fallback.value, copied);
  assert.equal(fallback.selected, true);
  assert.match(status.textContent, /Ctrl\+C/);
});
