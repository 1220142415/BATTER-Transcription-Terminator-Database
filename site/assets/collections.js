(function () {
  "use strict";
  const format = n => Number(n).toLocaleString("en-US");
  const retry = document.querySelector("[data-collections-retry]");
  const status = document.querySelector("[data-collections-status]");
  const home = document.querySelector(".collection-home");
  const directorySummary = document.querySelector(".collection-meta [data-live-collection]");
  const setState = state => {
    if (home) home.dataset.loadState = state;
    home?.dispatchEvent(new CustomEvent("bted:collections-state", {detail: state}));
    if (directorySummary && state === "loading") {
      directorySummary.dataset.loadState = state;
      directorySummary.setAttribute("aria-busy", "true");
      const placeholder = document.createElement("span"); placeholder.className = "directory-skeleton summary-skeleton";
      placeholder.setAttribute("aria-hidden", "true"); directorySummary.replaceChildren(placeholder);
    }
  };
  const writeMetric = (node, text) => node.replaceChildren(...text.split(/(\d[\d,]*)/).map(part => {
    if (!/^\d[\d,]*$/.test(part)) return document.createTextNode(part);
    const number = document.createElement("span");
    number.className = "data-number"; number.textContent = part;
    return number;
  }));
  document.querySelector('[data-genome-prefix="experimental"]')?.addEventListener("bted:directory-total", event => {
    const metric = directorySummary?.querySelector(".collection-metric");
    if (metric) writeMetric(metric, `${format(event.detail.total)} genomes`);
  });
  async function load() {
    if (retry) retry.hidden = true;
    if (status) status.textContent = "";
    let data = home ? null : globalThis.BTEDDirectoryCache?.read("api/collections")?.data;
    const cached = !!data;
    if (!data) setState("loading");
    try {
      if (home) data = JSON.parse(document.querySelector("#home-statistics").textContent);
      else if (!data) {
        const response = await fetch("api/collections");
        if (!response.ok) throw new Error("unavailable");
        data = await response.json();
      }
      if (data.metadata_source !== (home ? "snapshot" : "d1")) throw new Error("unexpected source");
      if (!home && !cached) globalThis.BTEDDirectoryCache?.write("api/collections", data);
      const collections = data.collections;
      for (const row of collections) {
        const directory = document.querySelector(`[data-genome-search-form][data-genome-prefix="${row.collection}"]`);
        if (directory) directory.dispatchEvent(new CustomEvent("bted:collection-version", {detail:{version:row.version}}));
        const summary = document.querySelector(`[data-live-collection="${row.collection}"]`);
        if (summary) {
          const metrics = [[directory?.dataset.genomePrefix === "experimental" ? Number(directory.dataset.browseTotal ?? row.browse_total ?? row.total) : row.browse_total ?? row.total, row.collection === "experimental" ? "genomes" : "assemblies"]];
          if (row.partial) metrics[0] = [row.total, `of ${format(row.source_genome_count)} input genomes published · Partial release`];
          if (row.collection === "experimental" && row.coverage) metrics.push([row.coverage.publication_count, "publications"], [row.coverage.species_count, "species"]);
          if (row.collection === "experimental") metrics.push([row.feature_totals.endpoints, "transcript 3′-end records"], [row.feature_totals.unique_endpoints, "unique transcript 3′-end records"]);
          metrics.push([row.feature_totals.predictions, "predicted terminators"]);
          if (row.collection === "gem") metrics.push([row.feature_totals.training, "putative terminators"]);
          summary.replaceChildren(...metrics.map(([value, label]) => {
            const metric = document.createElement("span"); metric.className = "collection-metric";
            writeMetric(metric, `${Number.isSafeInteger(value) && value >= 0 ? format(value) : "—"} ${label}`);
            if (label === "transcript 3′-end records") metric.title = "Distinct sites per publication and reference assembly, summed across publications.";
            if (label === "unique transcript 3′-end records") metric.title = "Distinct assembly, contig, position and strand combinations across publications.";
            if (label === "publications") metric.title = "Distinct publications across published experimental sources; counted once per PMID.";
            if (label === "species") metric.title = "Distinct NCBI species-level TaxIDs across the experimental references; strains and assembly versions are not counted separately.";
            return metric;
          }));
          summary.dataset.loadState = "ready";
          summary.setAttribute("aria-busy", "false");
        }
      }
      if (status) status.textContent = "";
      setState("ready");
      home?.dispatchEvent(new CustomEvent("bted:collections", {detail: collections}));
    } catch {
      document.querySelector("[data-genome-search-form]")?.dispatchEvent(new CustomEvent("bted:collection-error"));
      setState("error");
      if (status) status.textContent = "Collection counts are unavailable. Collection directories remain accessible.";
      document.querySelectorAll("[data-live-collection]").forEach(node => { node.textContent = "Collection summary unavailable."; node.dataset.loadState = "error"; node.setAttribute("aria-busy", "false"); });
      if (retry) retry.hidden = false;
    }
  }
  retry?.addEventListener("click", load);
  load();
})();
