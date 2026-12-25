(function () {
  "use strict";
  const root = document.querySelector("[data-live-experimental]");
  if (!root) return;
  const assembly = root.dataset.assembly || decodeURIComponent(location.pathname.split("/").pop());
  root.dataset.assembly = assembly;
  const frame = root.querySelector("[data-browser-frame]");
  if (frame && !frame.dataset.config) {
    frame.dataset.config = `../api/collections/experimental/${encodeURIComponent(assembly)}/config`;
    (root.querySelector("[data-assembly-accession]") || root.querySelector(".assembly-id")).textContent = assembly;
    root.querySelector(".breadcrumbs span:last-child").textContent = assembly;
    const full = root.querySelector(".browser-open--full");
    if (full) full.href = `../jbrowse/index.html?config=${encodeURIComponent(frame.dataset.config)}&bted_default=1`;
  }
  const status = root.querySelector("[data-study-load-status]");
  const retry = root.querySelector("[data-retry-studies]");
  const button = root.querySelector("[data-download-genome-package]");
  const cards = root.querySelector("[data-study-cards]");
  const packageFiles = root.querySelector("[data-study-package-files]");
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const format = value => Number(value).toLocaleString("en-US");
  const link = (label, href) => /^https:\/\//.test(String(href)) ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}</a>` : esc(label);
  function essentialStudyFiles(files) {
    const selected = new Map();
    for (const file of files) {
      if (!/\.(?:bed|gff3)(?:\.gz)?$/.test(file.path) && !/^[^/]+\/metadata\.tsv$/.test(file.path)) continue;
      const key = file.path.replace(/\.gz$/, "");
      if (!selected.has(key) || file.path.endsWith(".gz")) selected.set(key, file);
    }
    // Prefer compressed copies before assigning public names to distinct inputs.
    const used = new Map();
    return [...selected.values()].map(file => {
      if (file.path.endsWith("/metadata.tsv")) return file;
      const pmid = file.pmid || file.path.match(/\/PMID_(\d+)\//)?.[1];
      if (!/^\d+$/.test(pmid)) throw new Error("Missing study PMID.");
      const mapped = file.original_reference ? `mapped-from-${file.original_reference}/` : "";
      const base = `${assembly}/studies/PMID_${pmid}/${mapped}endpoints`;
      const ext = file.path.match(/\.(bed|gff3)(?:\.gz)?$/);
      const key = base + "." + ext[1];
      const n = (used.get(key) || 0) + 1;
      used.set(key, n);
      return {...file, path: base + (n === 1 ? "" : "_" + n) + ext[0]};
    });
  }
  const facts = pairs => pairs.filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("");
  function taxonomyMarkup(classifications) {
    const ranks = ["phylum", "class", "order", "family", "genus", "species"];
    const records = Array.isArray(classifications?.records) ? classifications.records : [];
    const record = records.find(r => r.system === "ncbi" && r.taxonomy_version === classifications.default_version);
    if (!record) return '<div class="genome-taxonomy"><h3>NCBI Taxonomy</h3><p class="source-caveat">No NCBI taxonomy recorded in BTED.</p></div>';
    const sourceLabel = record.tax_id ? `TaxID ${record.tax_id} ↗` : "NCBI assembly ↗";
    const provenance = `<div class="taxonomy-meta">${link(sourceLabel, record.source_url)}</div>`;
    const lineage = record.status === "pending" || record.status === "unmatched"
      ? '<p class="source-caveat">Taxonomy pending in BTED.</p>'
      : `<dl class="taxonomy-lineage">${ranks.map(rank => `<div><dt>${rank[0].toUpperCase() + rank.slice(1)}</dt><dd>${record[rank] ? globalThis.BTEDTaxonText?.markup(record[rank], rank) ?? esc(record[rank]) : "Not assigned"}</dd></div>`).join("")}</dl>`;
    return `<div class="genome-taxonomy"><div class="taxonomy-heading"><h3>NCBI Taxonomy</h3></div><div data-taxonomy-system="ncbi">${provenance}${lineage}</div></div>`;
  }
  function displaySequencingMethod(value) {
    const normalized = String(value || "").trim().toLowerCase().replaceAll("′", "'").replace(/\s+/g, " ");
    if (normalized === "3' rna-seq (modified from term-seq)") return "Term-seq";
    if (["rna-oligo 3'-end-seq", "rna oligo 3'-end-seq", "3' end-mapping"].includes(normalized)) return "3′ end-mapping";
    return value;
  }
  function sourceFacts(source) {
    const m = source.metadata || {};
    return [["Sequencing methods", displaySequencingMethod(source.assay_family)],
      ["Conditions", m.conditions], ["Replicates", m.replicate_label ? m.replicate_label + (m.replicate_type ? ` (${m.replicate_type})` : "") : ""]];
  }
  function signalMarkup(source) {
    return source.signals.map(info => {
      if (info.signal_conditions?.length) return `<div class="source-signal"><p>Signal tracks · ${esc(displaySequencingMethod(source.assay_family || info.signal_conditions[0].assay))}</p>`
        + info.signal_conditions.map(condition => `<div><p><strong>${esc(condition.label)}</strong></p>${condition.aggregation === "arithmetic_mean" && Number(condition.biological_replicates) > 0 ? `<p class="muted">Mean of ${format(condition.biological_replicates)} biological replicates.</p>` : ""}</div>`).join("") + "</div>";
      const sample = info.signal_sample;
      if (!sample) return "";
      const summary = info.aggregation === "arithmetic_mean" && Number(info.biological_replicates) > 0
        ? `<p class="muted">Mean of ${format(info.biological_replicates)} biological replicates.</p>` : "";
      const conditions = sample.conditions && sample.conditions !== source.metadata?.conditions
        ? `<p class="signal-conditions">${esc(sample.conditions)}</p>` : "";
      return `<div class="source-signal"><p>Signal track · ${esc(sample.assay)}</p>${conditions}${summary}</div>`;
    }).join("");
  }
  function publishedSources(sources) {
    return sources.filter(source => source.release_status === "published_standardized" && Number(source.record_count) > 0);
  }
  function studyCount(sources) {
    const published = publishedSources(sources);
    const merge = published[0]?.metadata?.publication_endpoints;
    if (merge?.source_ids?.length === published.length && published.every(s => merge.source_ids.includes(s.source_id))) {
      return Number(merge.record_count);
    }
    return published.reduce((n, s) => n + Number(s.coordinate_projection?.unique_count ?? s.record_count), 0);
  }
  function studyMarkup(pmid, sources, allSources, total = studyCount(sources)) {
    const first = sources[0], paper = first.publication || {}, citation = paper.citation || {};
    const title = paper.paper_title || first.metadata?.title || `PMID ${pmid}`;
    const paperUrl = /^10\./.test(paper.doi || "") ? `https://doi.org/${paper.doi}` : `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
    const authors = (citation.authors || "").split(/;\s*/).filter(Boolean);
    const byline = [authors.length ? authors[0] + (authors.length > 1 ? " et al." : "") : "", paper.journal, paper.published_year].filter(Boolean).map(esc).join(" · ");
    const published = publishedSources(sources);
    const header = `<header><div><h3>${link(title + " ↗", paperUrl)}</h3><p class="study-citation">${byline ? byline + " · " : ""}${link(`PMID ${pmid} ↗`, `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`)}</p></div>`;
    if (!published.length) return `<article class="study-card audit-card">${header}<span class="badge badge-review">Metadata only</span></header></article>`;
    const fields = new Map();
    const notes = new Set();
    for (const source of published) {
      for (const [label, value] of sourceFacts(source)) {
        if (!value) continue;
        if (!fields.has(label)) fields.set(label, new Set());
        fields.get(label).add(value);
      }
      if (source.signals?.length) notes.add(signalMarkup(source));
    }
    const context = facts([...fields].map(([label, values]) => [label, [...values].join("; ")]));
    const ids = published.map(s => s.source_id);
    const anchors = ids.map(id => `<span id="source-${esc(id)}"></span>`).join("");
    return `<article class="study-card" id="study-${esc(pmid)}">${header}<div class="study-count"><strong>${format(total)}</strong><span>transcript 3′-end records</span></div></header>
      <div class="study-source-list"><div class="source-evidence" data-source-card="${esc(ids.join(" "))}">${anchors}${context ? `<dl class="source-context">${context}</dl>` : ""}${[...notes].join("")}</div></div></article>`;
  }
  function render(data) {
    if (data.metadata_source !== "d1" || data.assembly.accession !== assembly) throw new Error("Unexpected genome data.");
    const a = data.assembly, directory = a.directory || {};
    const presentation = window.BTEDExperimentalAssemblies;
    const title = presentation?.displayName(assembly, a.organism_name) || a.organism_name || assembly;
    const primaryTaxonomy = a.classifications?.records?.find(r => r.system === a.classifications.default_system && r.taxonomy_version === a.classifications.default_version);
    const displayTitle = title === assembly ? primaryTaxonomy?.species || "" : title;
    root.querySelector("[data-experimental-title]").textContent = displayTitle;
    globalThis.BTEDTaxonText?.set(root.querySelector("[data-experimental-title]"), displayTitle);
    document.title = `${title} · ${assembly} · BTED`;
    const count = root.querySelector("[data-experimental-count]");
    const groups = new Map();
    const studySources = [...data.sources, ...(data.projected_studies || [])];
    for (const source of studySources) {
      const group = groups.get(String(source.publication_pmid)) || []; group.push(source); groups.set(String(source.publication_pmid), group);
    }
    const totals = [...groups].map(([pmid, sources]) => data.publication_counts?.[pmid] ?? studyCount(sources));
    const visibleRecords = totals.reduce((sum, n) => sum + n, 0);
    const visibleStudies = totals.filter(n => n > 0).length;
    count.textContent = visibleRecords ? format(visibleRecords) : "Metadata only"; count.className = visibleRecords ? "" : "count-missing";
    const publications = root.querySelector("[data-publication-count]");
    if (publications) {
      publications.textContent = format(visibleStudies);
      publications.className = "";
    }
    if (!root.hasAttribute("data-batter-genome")) {
      const prediction = root.querySelector("[data-prediction-count]");
      const predictionCount = data.predictions?.count ?? a.prediction_count;
      const available = Number.isSafeInteger(predictionCount) && predictionCount >= 0;
      prediction.textContent = available ? format(predictionCount) : "Not available";
      prediction.className = available ? "" : "count-missing";
      const training = root.querySelector("[data-training-count]");
      if (training) { training.textContent = format(directory.training || 0); training.className = ""; }
      const breakdown = root.querySelector("[data-training-breakdown]");
      if (breakdown) breakdown.textContent = "";
    }
    const size = a.contigs.reduce((sum, contig) => sum + Number(contig.length_bp), 0);
    const quality = window.BTEDCheckM?.[assembly];
    const qualityFacts = [["Completeness (CheckM)", Number.isFinite(quality?.[0]) ? quality[0] + "%" : "Not available"], ["Contamination (CheckM)", Number.isFinite(quality?.[1]) ? quality[1] + "%" : "Not available"]];
    const strain = presentation?.strainName(assembly, a.strain || "Not recorded") || a.strain || "Not recorded";
    root.querySelector("[data-experimental-overview]").innerHTML = `<div class="overview-heading"><h2>Reference & taxonomy</h2>${link("NCBI assembly ↗", a.reference_url)}</div><dl class="genome-facts genome-facts--quality">${facts([["Genome source", directory.source], ["Reference strain", strain], ["Genome size", `${Number((size / 1e6).toFixed(2))} Mb`], ["Contigs", format(a.contigs.length)], ...qualityFacts])}</dl>${taxonomyMarkup(a.classifications)}`;
    cards.innerHTML = [...groups].map(([pmid, sources], i) => studyMarkup(pmid, sources, studySources, totals[i])).join("");
    const studyFiles = essentialStudyFiles(data.downloads);
    packageFiles.replaceChildren(...studyFiles.map(file => {
      const a = document.createElement("a"); a.href = file.url; a.dataset.packageFile = ""; a.dataset.zipPath = file.path; return a;
    }));
    const metadata = studyFiles.find(file => /^[^/]+\/metadata\.tsv$/.test(file.path));
    const metadataLink = root.querySelector("[data-study-metadata]");
    if (metadataLink) {
      metadataLink.hidden = !metadata;
      if (metadata) {
        metadataLink.href = metadata.url;
        metadataLink.download = `BTED-Experimental-${assembly}-metadata.tsv`;
      }
    }
    const summary = root.querySelector("[data-download-summary]");
    if (summary) summary.textContent = `${studyFiles.length} files`;
    const selected = new URLSearchParams(location.search).get("source_id");
    cards.querySelectorAll("[data-source-card]").forEach(card => card.classList.toggle("source-highlight", Boolean(selected) && card.dataset.sourceCard.split(" ").includes(selected)));
    button.hidden = visibleRecords === 0; button.disabled = false; root.dataset.metadataSource = "d1";
    root.querySelector(".genome-counts").setAttribute("aria-busy", "false");
  }
  async function load() {
    button.disabled = true; retry.hidden = true; status.textContent = "";
    cards.setAttribute("aria-busy", "true");
    root.querySelector(".genome-counts").setAttribute("aria-busy", "true");
    try {
      const response = await fetch(new URL(`../api/assemblies/${encodeURIComponent(assembly)}/page-metadata`, document.baseURI));
      if (!response.ok) throw new Error("Unable to load study data.");
      render(await response.json()); status.textContent = "";
    } catch (error) {
      cards.replaceChildren(); packageFiles.replaceChildren();
      status.textContent = "Unable to load study data. Retry."; retry.hidden = false;
      root.querySelectorAll(".genome-counts strong").forEach(node => { node.textContent = "Not available"; node.className = "count-missing"; });
    } finally {
      cards.setAttribute("aria-busy", "false");
      root.querySelector(".genome-counts").setAttribute("aria-busy", "false");
    }
  }
  retry.addEventListener("click", load);
  load();
})();
