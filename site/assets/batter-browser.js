(function () {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const format = value => Number(value || 0).toLocaleString("en-US");
  async function loadQuality(collection, id, fields) {
    const shard = [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 32;
    try {
      const response = await fetch(new URL(`../assets/checkm/${collection}-${shard}.json`, document.baseURI));
      if (!response.ok) throw new Error("CheckM unavailable");
      const values = (await response.json())[id];
      fields.forEach((field, i) => {
        field.textContent = Number.isFinite(values?.[i]) ? values[i] + "%" : "Not available";
      });
    } catch {
      fields.forEach(field => { field.textContent = "Unavailable"; });
    }
  }

  function link(text, href) {
    const node = document.createElement("a");
    node.textContent = text; node.href = href;
    return node;
  }

  const root = $("[data-batter-genome]");
  if (!root) return;
  const id = root.dataset.assembly || decodeURIComponent(location.pathname.split("/").at(-1));
  const status = $("[data-browser-status]");
  const reload = $("[data-retry-browser]");
  async function loadGenome() {
    root.dataset.browserState = "loading";
    $(".genome-counts")?.setAttribute("aria-busy", "true");
    status.textContent = "Loading genome data…"; reload.disabled = true;
    try {
      if (!id || !/^[A-Za-z0-9_.-]{1,128}$/.test(id)) throw new Error("Genome ID required.");
      const collection = root.dataset.collection;
      const api = new URL(collection ? `../api/collections/${collection}/${encodeURIComponent(id)}` : `../api/batter/${encodeURIComponent(id)}`, document.baseURI);
      const requestedRevision = new URLSearchParams(location.search).get("revision");
      if (requestedRevision) api.searchParams.set("revision", requestedRevision);
      const response = await fetch(api);
      if (response.status === 409) throw new Error("Data version changed. Reopen the genome from the catalog.");
      if (!response.ok) throw new Error(response.status === 404 ? "Genome not found." : "Genome files unavailable.");
      const data = await response.json();
      const pageUrl = new URL(location.href); pageUrl.searchParams.set("revision", data.revision); history.replaceState(null, "", pageUrl);
      const species = (data.taxonomy || "").split(";").find(taxon => taxon.startsWith("s__"))?.slice(3) || "";
      const name = data.organism && data.organism !== id ? data.organism : species;
      const gem = collection === "gem";
      const genomeId = data.genome_id || id;
      const displayId = gem && data.otu_id || id;
      const accession = !gem || !data.otu_id || /^GC[AF]_\d+\.\d+$/.test(genomeId) ? genomeId : null;
      const referenceSource = data.reference.source?.replace(/GTDB R207(?:\.0)?/g, "GTDB");
      document.title = `${name || displayId} · BTED`;
      if ($("[data-batter-title]")) {
        $("[data-batter-title]").textContent = name;
        globalThis.BTEDTaxonText?.set($("[data-batter-title]"), name);
      }
      if ($("[data-batter-id]")) $("[data-batter-id]").textContent = displayId;
      if ($("[data-breadcrumb-genome]")) $("[data-breadcrumb-genome]").textContent = displayId;
      if ($("[data-batter-reference]")) $("[data-batter-reference]").textContent = `Reference sequence: ${referenceSource}. ${format(data.reference.contigs)} contigs · ${format(data.reference.bases)} bp.`;
      const set = data.prediction_set;
      const provenance = $("[data-batter-provenance]");
      if (provenance) {
        const heading = document.createElement("h2"), facts = document.createElement("dl");
        heading.textContent = "Reference details";
        const source = ({ "NCBI-RefSeq": "NCBI RefSeq", "NCBI-MAG": "NCBI GenBank", "NCBI-SAG": "NCBI GenBank" })[data.source_collection] || data.source_collection || "Not recorded";
        const rows = collection
          ? [["Assembly accession", gem && accession && accession !== displayId ? accession : null],
             ["Contigs", gem ? format(data.reference.contigs) : null]]
          : [["Genome ID", accession], ["GEM OTU", data.otu_id], ["Genome source", source],
             ["Reference sequence", referenceSource], ["Genome size", `${format(data.reference.bases)} bp`], ["Contigs", format(data.reference.contigs)]];
        const qualityFields = [];
        if (collection) rows.push(["Completeness (CheckM)", "…"], ["Contamination (CheckM)", "…"]);
        for (const [label, value] of rows) {
          if (!value) continue;
          const item = document.createElement("div"), term = document.createElement("dt"), description = document.createElement("dd");
          term.textContent = label; description.textContent = value; item.append(term, description); facts.append(item);
          if (label.endsWith("(CheckM)")) qualityFields.push(description);
        }
        if (collection) loadQuality(collection, genomeId, qualityFields);
        if (set?.other?.length || Object.keys(set?.aliases || {}).length) {
          const item = document.createElement("div"), term = document.createElement("dt"), description = document.createElement("dd");
          term.textContent = "Prediction coverage";
          if (set.other?.length) description.textContent = `Not covered: ${set.other.join(", ")}.`;
          if (set.aliases) for (const [ref, source] of Object.entries(set.aliases)) {
            if (description.textContent) description.append(document.createElement("br"));
            description.append(`${ref} in GTDB = ${source} in downloads`);
          }
          item.append(term, description); facts.append(item);
        }
        provenance.replaceChildren(heading, facts);
        provenance.hidden = false;
      }
      const taxonomy = $("[data-batter-taxonomy]");
      if (taxonomy) {
        const header = document.createElement("div"), heading = document.createElement("h2"), lineage = document.createElement("dl");
        const classifications = data.classifications;
        const ncbi = classifications?.default_system === "ncbi" && classifications.records.find(
          record => record.system === "ncbi" && record.taxonomy_version === classifications.default_version);
        header.className = "taxonomy-heading"; heading.textContent = ncbi ? "NCBI Taxonomy" : "Taxonomy";
        header.append(heading);
        if (ncbi?.tax_id) header.append(link("TaxID " + ncbi.tax_id + " ↗", ncbi.source_url));
        else if (!gem && !ncbi) header.append(link(collection === "gtdb" ? "GTDB" : data.taxonomy_label || "GTDB", data.taxonomy_url || "https://portal.nersc.gov/GEM/otus/otu_taxonomy.tsv"));
        lineage.className = "taxonomy-lineage";
        const ranks = Object.fromEntries((data.taxonomy || "").split(";").map(value => value.trim()).map(value => [value.slice(0, 1), value.slice(3)]));
        for (const [key, label] of [["p", "Phylum"], ["c", "Class"], ["o", "Order"], ["f", "Family"], ["g", "Genus"], ["s", "Species"]]) {
          const item = document.createElement("div"), term = document.createElement("dt"), value = document.createElement("dd");
          term.textContent = label; value.textContent = ranks[key] || (ncbi ? "Not assigned" : "Not recorded"); item.append(term, value); lineage.append(item);
          if (ranks[key]) globalThis.BTEDTaxonText?.set(value, ranks[key], label.toLowerCase());
        }
        taxonomy.replaceChildren(header, lineage); taxonomy.hidden = false;
      }
      const counts = data.feature_counts || {};
      if (!$(".browser-strands") && (counts.otu_augmentation_span || counts.rfam_training_span || counts.tes_prediction)) {
        const legend = document.createElement("div");
        legend.className = "browser-track-legend";
        legend.setAttribute("aria-label", "Track symbols");
        legend.title = collection ? "Bar: interval. Arrowhead: 3′ end and direction." : "Bar: interval. Arrowhead: 3′ end and direction. Solid flag: experimental transcript 3′ end.";
        for (const [kind, label] of [["plus", "+ strand"], ["minus", "− strand"], ["markers", collection ? "Arrowhead: interval 3′ end and direction" : "Arrowhead: interval end and direction · Solid flag: experimental transcript 3′ end"]]) {
          const item = document.createElement("span"), swatch = document.createElement("i");
          swatch.className = `track-swatch track-swatch-${kind}`;
          swatch.setAttribute("aria-hidden", "true");
          item.append(swatch, label); legend.append(item);
        }
        $(".browser-panel-heading").append(legend);
      }
      const validCount = value => Number.isSafeInteger(value) && value >= 0;
      const hasTrainingCounts = validCount(counts.otu_augmentation_span) && validCount(counts.rfam_training_span);
      const training = hasTrainingCounts ? counts.otu_augmentation_span + counts.rfam_training_span : null;
      for (const [selector, count] of [["[data-prediction-count]", counts.tes_prediction], ["[data-training-count]", training], ["[data-genome-bases]", data.reference.bases], ["[data-genome-contigs]", data.reference.contigs]]) {
        const node = $(selector);
        if (!node) continue;
        node.textContent = !validCount(count) ? "Not available" : selector === "[data-genome-bases]" ? String(Number((count / 1e6).toFixed(2))) : format(count);
        node.className = validCount(count) ? "" : "count-missing";
      }
      if ($("[data-training-breakdown]")) $("[data-training-breakdown]").textContent = hasTrainingCounts ? `OTU ${format(counts.otu_augmentation_span)} · Rfam ${format(counts.rfam_training_span)}` : "";
      $(".genome-counts")?.setAttribute("aria-busy", "false");
      root.dataset.assembly = displayId;
      api.searchParams.set("revision", data.revision);
      const packageFiles = $("[data-genome-package-files]");
      if (packageFiles) {
        const names = ["reference.fa.gz", "prediction.gff3.gz", "prediction.bed.gz", "augmentation.gff3.gz"];
        if (data.annotation.status === "matched") names.push(data.annotation.recovered ? "genes.gff3" : "genes.gff3.gz");
        const files = names.filter(name => data.browser_files[name]).map(name => {
          const url = new URL(api);
          url.pathname += "/files/" + name;
          if (collection === "gtdb") url.searchParams.set("asset_revision", data.browser_files[name].revision || data.asset_revision);
          return [name === "augmentation.gff3.gz" ? "putative.gff3.gz" : name, url.href];
        });
        packageFiles.replaceChildren(...files.map(([name, url]) => {
          const file = link(name, url);
          file.dataset.packageFile = "";
          file.dataset.zipPath = displayId + "/" + name;
          return file;
        }));
        $("[data-download-summary]").textContent = files.length + " files";
        $("[data-download-genome-package]").disabled = false;
      }
      const config = new URL(api); config.pathname += "/config";
      const configResponse = await fetch(config);
      if (!configResponse.ok) throw new Error("Browser files unavailable.");
      const browserConfig = await configResponse.json();
      if (browserConfig.metadata?.combined_reference_status === "separate_views") {
        const note = document.createElement("p"); note.className = "muted";
        note.textContent = "Different references; separate coordinate views.";
        provenance.append(note);
      }
      const frame = $("[data-browser-frame]");
      const trackHeight = browserConfig.defaultSession.views.reduce((height, view) => height + 230 + view.tracks.reduce((sum, track) => sum + (track.type === "ReferenceSequenceTrack" ? 120 : browserConfig.tracks.find(item => item.trackId === track.configuration)?.displays?.[0]?.height || 140), 0), 0);
      $("[data-genome-browser]").style.setProperty("--browser-frame-height", `${Math.min(1500, trackHeight)}px`);
      frame.dataset.config = config.href; frame.title = `${displayId} genome browser`; frame.hidden = false;
      const full = $("[data-batter-full]") || $(".browser-actions a"); full.href = new URL(`../jbrowse/index.html?config=${encodeURIComponent(config.href)}`, document.baseURI).href; full.hidden = false;
      reload.removeEventListener("click", loadGenome);
      const script = document.createElement("script"); script.src = root.dataset.genomePageScript || "../assets/genome-page.js"; document.body.append(script);
    } catch (error) {
      root.dataset.browserState = "error";
      status.textContent = error.message;
      for (const selector of ["[data-prediction-count]", "[data-training-count]", "[data-genome-bases]", "[data-genome-contigs]"]) {
        const node = $(selector);
        if (node && (!node.textContent || node.textContent === "Loading…")) { node.textContent = "Not available"; node.className = "count-missing"; }
      }
    }
    finally { reload.disabled = false; $(".genome-counts")?.setAttribute("aria-busy", "false"); }
  }
  reload.addEventListener("click", loadGenome);
  loadGenome();
})();
