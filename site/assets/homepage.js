/* Homepage interactions use the same collection versions and files as the catalogues. */
(function () {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const home = $(".collection-home");
  if (!home) return;
  const snapshot = JSON.parse($("#home-statistics").textContent);
  const labels = {experimental: "Experimental transcript 3′ ends", gtdb: "GTDB", gem: "GEM"};
  const validCount = n => Number.isSafeInteger(n) && n >= 0;
  const format = n => validCount(n) ? n.toLocaleString("en-US") : "—";
  const compact = n => !validCount(n) ? "—" : n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 2 : 1)}M` : format(n);
  const decimal = n => Number.isFinite(n) ? n.toLocaleString("en-US", {minimumFractionDigits: 1, maximumFractionDigits: 1}) : "—";
  const megabases = bp => Number.isFinite(bp) ? (bp / 1e6).toLocaleString("en-US", {minimumFractionDigits: 2, maximumFractionDigits: 2}) : "—";
  // Fixed naming-family colors; labels, filters and taxonomy membership stay
  // collection-specific. See docs/COLLECTIONS.md for nomenclature sources.
  // GTDB suffixes are separate taxa: never strip _A/_B to assign their colors.
  const neutralColor = "var(--chart-other)";
  const phylumColors = new Map([
    ["var(--chart-actino)", ["Actinomycetota", "Actinobacteriota"]],
    ["var(--chart-proteo)", ["Pseudomonadota", "Proteobacteria"]],
    ["var(--chart-bacillota)", ["Bacillota", "Firmicutes"]],
    ["var(--chart-firmicutes-a)", ["Firmicutes_A"]],
    ["var(--chart-bacteroidota)", ["Bacteroidota"]],
    ["var(--chart-patescibacteria)", ["Patescibacteria"]],
    ["var(--chart-cyano)", ["Cyanobacteriota", "Cyanobacteria"]],
    ["var(--chart-fusobacteriota)", ["Fusobacteriota"]],
    ["var(--chart-spirochaetota)", ["Spirochaetota"]],
  ].flatMap(([color, names]) => names.map(name => [name, color])));
  const phylumLabel = name => name || "Unassigned";
  const phylumColor = name => name ? phylumColors.get(name) || neutralColor : "var(--chart-unassigned)";
  const node = (tag, text, className = "") => {
    const el = document.createElement(tag); el.textContent = text; el.className = className; return el;
  };
  const link = (text, href, className = "text-link") => Object.assign(node("a", text, className), {href});
  const button = (text, action, className = "text-link") => {
    const el = node("button", text, className); el.type = "button"; el.addEventListener("click", action); return el;
  };
  async function readJson(url, signal) {
    const response = await fetch(url, {signal});
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw Object.assign(new Error(detail.error === "local_preview_not_cached" ? "Not cached for this genome or query in the local preview."
        : response.status === 409 ? "Collection updated. Reload this page to continue." : "Data unavailable. Please retry."), {status: response.status, code: detail.error});
    }
    return response.json();
  }
  let collections = [], active = "experimental", phyla = [], expanded = false, otherNames = null;
  let searchAbort, inspectRequest = 0, searchCollections = snapshot.collections;
  const panel = $("#phylum-panel"), filter = $("#phylum-filter");
  const tabs = [...document.querySelectorAll("[data-phylum-tab]")];
  const sortButtons = [...panel.querySelectorAll("button[data-sort]")];
  let sortField = "genomes", descending = true;
  const searchPanel = $("#home-search-results"), input = $("#home-query"), matches = $("[data-home-matches]");
  const dialog = $(".home-inspect");
  const genomeHref = (key, id) => `${key}/${encodeURIComponent(id)}`;

  home.addEventListener("bted:collections-state", event => {
    if (event.detail !== "error") return;
    $("[data-phylum-status]").textContent = "Collection statistics unavailable. Use Retry below.";
    panel.dataset.state = "error"; panel.setAttribute("aria-busy", "false");
    document.querySelectorAll("[data-home-total]").forEach(el => { el.textContent = "—"; });
  });
  home.addEventListener("bted:collections", event => {
    collections = event.detail;
    for (const row of collections) {
      const key = row.collection, total = key === "experimental" ? row.feature_totals.endpoints : row.feature_totals.predictions;
      const value = $(`[data-home-total="${key}"]`);
      value.textContent = compact(total); value.title = format(total);
    }
    const example = $("[data-home-phylum-example]");
    const name = Object.entries(collections.find(row => row.collection === "gtdb")?.phylum_counts || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (name) { example.textContent = name; example.dataset.homeExample = name; example.hidden = false; }
    loadPhyla();
  });

  function setPhylumState(state, message = "") {
    panel.dataset.state = state; panel.setAttribute("aria-busy", String(state === "loading"));
    $("[data-phylum-status]").textContent = message;
    $("[data-phylum-retry]").hidden = state !== "error";
    filter.disabled = state !== "ready";
    sortButtons.forEach(control => { control.disabled = filter.disabled; });
  }
  const countLabel = () => active === "experimental" ? "Genomes" : "Assemblies";
  function loadPhyla() {
    const current = collections.find(row => row.collection === active);
    if (!current) return;
    $("[data-phylum-link]").href = active;
    $("[data-phylum-unit]").textContent = countLabel();
    const metricHeading = $("[data-phylum-metric]");
    if (active === "experimental") metricHeading.textContent = "Transcript 3′-end records";
    else metricHeading.replaceChildren(node("span", "Predicted terminator density"), node("small", "Median · per Mb"));
    setPhylumState("loading");
    $("[data-phylum-rows]").replaceChildren(); $("[data-composition-bar]").replaceChildren();
    $("[data-composition-legend]").replaceChildren(); $("[data-phylum-more]").hidden = true;
    $("[data-phylum-count]").textContent = "";
    try {
      const data = snapshot.phyla[active];
      phyla = [...data.rows];
      sortPhyla("genomes", true);
      const recorded = data.rows.filter(row => row.phylum).length;
      const metrics = [[format(current.browse_total ?? current.total), countLabel()], [format(recorded), "Phyla"]];
      if (active === "experimental") metrics.push([format(current.coverage?.publication_count), "Publications"], [format(current.coverage?.species_count), "Species"],
        [format(current.feature_totals.unique_endpoints), "Unique transcript 3′-end records", "Unique assembly, contig, coordinate and strand combinations."],
        [format(current.feature_totals.predictions), "Predicted terminators"]);
      else metrics.push([(data.assembly_length.total_bp / 1e9).toLocaleString("en-US", {minimumFractionDigits: 2, maximumFractionDigits: 2}) + " Gb", "Total assembly length"],
        [megabases(data.assembly_length.median_bp) + " Mb", "Median assembly length"]);
      $("[data-phylum-summary]").replaceChildren(...metrics.map(([value, label, description]) => {
        const item = node("div", ""); item.append(node("dt", label), node("dd", value));
        if (description) item.title = description;
        return item;
      }));
      setPhylumState("ready"); renderComposition(); renderTable();
    } catch { setPhylumState("error", "Statistics unavailable. Reload this page."); }
  }
  function selectCollection(key) {
    active = key; expanded = false; otherNames = null; filter.value = "";
    $(".home-phylum-scroll").scrollLeft = 0;
    tabs.forEach(tab => {
      const selected = tab.dataset.phylumTab === key;
      tab.setAttribute("aria-selected", String(selected)); tab.tabIndex = selected ? 0 : -1;
    });
    panel.setAttribute("aria-labelledby", `phylum-tab-${key}`);
    loadPhyla();
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => selectCollection(tab.dataset.phylumTab));
    tab.addEventListener("keydown", event => {
      const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : event.key === "ArrowRight" ? (i + 1) % tabs.length : event.key === "ArrowLeft" ? (i + tabs.length - 1) % tabs.length : -1;
      if (index < 0) return;
      event.preventDefault(); tabs[index].focus(); selectCollection(tabs[index].dataset.phylumTab);
    });
  });
  function renderComposition() {
    const total = phyla.reduce((sum, row) => sum + row.genomes, 0);
    const segments = phyla.slice(0, 6).map(row => ({names: [row.phylum], name: phylumLabel(row.phylum), value: row.genomes}));
    const rest = phyla.slice(6);
    if (rest.length) segments.push({names: rest.map(row => row.phylum), name: "Other phyla", value: rest.reduce((sum, row) => sum + row.genomes, 0)});
    const bar = $("[data-composition-bar]"), legend = $("[data-composition-legend]"), readout = $("[data-composition-readout]");
    bar.replaceChildren(); legend.replaceChildren(); readout.textContent = "";
    $("[data-composition-label]").textContent = countLabel() + " by phylum (%)";
    segments.filter(seg => seg.value > 0).forEach(seg => {
      const percent = total ? seg.value / total * 100 : 0;
      const description = `${seg.name} · ${format(seg.value)} ${countLabel().toLowerCase()} (${percent.toFixed(1)}%)`;
      const choose = () => {
        otherNames = seg.names; filter.value = seg.name; expanded = true; renderTable();
      };
      const part = button("", choose, "home-bar-segment"), item = button("", choose, "home-legend-item");
      const color = seg.names.length === 1 ? phylumColor(seg.names[0]) : neutralColor;
      part.style.flexGrow = String(seg.value); part.style.background = color; part.title = description; part.setAttribute("aria-label", description);
      const dot = node("i", ""); dot.style.background = color; dot.setAttribute("aria-hidden", "true");
      const label = node("span", seg.name);
      if (seg.names.length === 1 && seg.names[0]) globalThis.BTEDTaxonText?.set(label, seg.name, "phylum");
      item.append(dot, label, node("span", `${percent.toFixed(1)}%`, "data-number")); item.title = description;
      for (const control of [part, item]) {
        control.addEventListener("mouseenter", () => { readout.textContent = description; });
        control.addEventListener("focus", () => { readout.textContent = description; });
        control.addEventListener("mouseleave", () => { readout.textContent = ""; });
        control.addEventListener("blur", () => { readout.textContent = ""; });
      }
      bar.append(part); legend.append(item);
    });
  }
  function distributionChart(row, d, label, display) {
    if (!d?.n) return node("p", "No distribution data.", "home-density-empty");
    const svgNode = (tag, attributes, text = "") => {
      const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
      if (text) el.textContent = text;
      return el;
    };
    const chart = svgNode("svg", {viewBox:"0 0 270 164", role:"img", class:"home-distribution-chart",
      "aria-label":`${phylumLabel(row.phylum)}: ${label} distribution for ${format(d.n)} ${countLabel().toLowerCase()}`});
    const padding = d.min === d.max ? Math.max(1, d.min * .08) : 0;
    const low = Math.max(0, d.min - padding), high = d.max + padding;
    const x = value => 40 + (value - low) / (high - low) * 216;
    const max = Math.max(...d.bins), height = value => value / max * 94;
    chart.append(svgNode("text", {x:40,y:14}, countLabel()), svgNode("text", {x:256,y:14,"text-anchor":"end"}, `n = ${format(d.n)}`));
    chart.append(svgNode("path", {d:"M40 22V116H256", fill:"none", class:"chart-axis"}));
    chart.append(svgNode("text", {x:34,y:27,"text-anchor":"end"}, format(max)), svgNode("text", {x:34,y:119,"text-anchor":"end"}, "0"));
    d.bins.forEach((count, i) => {
      if (!count) return;
      const start = d.min + (d.max - d.min) * i / d.bins.length;
      const end = d.min + (d.max - d.min) * (i + 1) / d.bins.length;
      const rect = svgNode("rect", {x:d.min === d.max ? x(d.min)-5 : x(start)+.6, y:116-height(count),
        width:d.min === d.max ? 10 : Math.max(1,x(end)-x(start)-1.2), height:height(count), rx:1, fill:phylumColor(row.phylum)});
      rect.append(svgNode("title", {}, `${label}: ${display(start)}${start === end ? "" : `–${display(end)}`} · ${format(count)} ${countLabel().toLowerCase()}`)); chart.append(rect);
    });
    const medianLine = svgNode("path", {d:`M${x(d.median)} 22V116`, class:"chart-median"});
    medianLine.append(svgNode("title", {}, `Median: ${display(d.median)}`)); chart.append(medianLine);
    for (const [value, anchor] of [[low,"start"],[(low+high)/2,"middle"],[high,"end"]])
      chart.append(svgNode("text", {x:x(value),y:133,"text-anchor":anchor}, display(value)));
    chart.append(svgNode("text", {x:148,y:155,"text-anchor":"middle"}, label));
    return chart;
  }
  function sortPhyla(field, desc) {
    sortField = field;
    descending = desc;
    const value = row => {
      if (field === "length") return row.assembly_length.median_bp;
      if (field === "metric") return active === "experimental" ? row.endpoints : row.density?.median;
      return row.genomes;
    };
    phyla.sort((a, b) => {
      const byName = phylumLabel(a.phylum).localeCompare(phylumLabel(b.phylum));
      if (field === "phylum") return desc ? -byName : byName;
      const x = value(a), y = value(b);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.isFinite(y) - Number.isFinite(x) || byName;
      return (desc ? y - x : x - y) || byName;
    });
    for (const control of sortButtons) {
      const header = control.closest("th");
      if (control.dataset.sort === field) header.setAttribute("aria-sort", desc ? "descending" : "ascending");
      else header.removeAttribute("aria-sort");
    }
  }
  sortButtons.forEach(control => control.addEventListener("click", () => {
    const field = control.dataset.sort;
    sortPhyla(field, field === sortField ? !descending : field !== "phylum");
    renderTable();
  }));
  function renderTable() {
    const query = filter.value.trim().toLowerCase();
    const rows = phyla.filter(row => otherNames ? otherNames.includes(row.phylum) : phylumLabel(row.phylum).toLowerCase().includes(query));
    const shown = expanded || query ? rows : rows.slice(0, 8), body = $("[data-phylum-rows]");
    body.replaceChildren();
    for (const row of shown) {
      const tr = node("tr", ""), name = node("td", ""), action = node("td", "");
      const targetPhylum = row.phylum || "Unassigned";
      const href = `${active}?phylum=${encodeURIComponent(targetPhylum)}`;
      const dot = node("i", "", "home-phylum-dot"); dot.style.background = phylumColor(row.phylum); dot.setAttribute("aria-hidden", "true");
      const toggle = () => { const details = tr.querySelector('.home-density-details'); details.open = !details.open; };
      const label = active === "experimental" ? link(targetPhylum, href) : button(targetPhylum, toggle, "home-phylum-toggle");
      if (row.phylum) globalThis.BTEDTaxonText?.set(label, row.phylum, "phylum");
      name.append(dot, label);
      action.append(link("Browse →", href));
      const length = node("td", "", "data-number"), medianLength = megabases(row.assembly_length.median_bp);
      if (active === "experimental") length.textContent = medianLength;
      else {
        const lengthDetails = node("details", "", "home-distribution-details home-length-details"), lengthSummary = node("summary", medianLength);
        lengthSummary.setAttribute("aria-label", `${phylumLabel(row.phylum)}: median assembly length ${medianLength} Mb; show distribution`);
        lengthDetails.append(lengthSummary, distributionChart(row, row.assembly_length.distribution, "Assembly length (Mb)", megabases)); length.append(lengthDetails);
      }
      if (row.assembly_length.n < row.genomes) length.title = `Length available for ${format(row.assembly_length.n)} of ${format(row.genomes)} ${countLabel().toLowerCase()}.`;
      const metric = node("td", "", "data-number");
      if (active === "experimental") metric.textContent = format(row.endpoints);
      else {
        const density = row.density, details = node("details", "", "home-distribution-details home-density-details"), summary = node("summary", decimal(density?.median));
        summary.setAttribute("aria-label", `${phylumLabel(row.phylum)}: median predicted terminator density ${decimal(density?.median)} per Mb; show distribution`);
        details.append(summary, distributionChart(row, density, "Predicted terminators per Mb", decimal)); metric.append(details);
      }
      tr.append(name, node("td", format(row.genomes), "data-number"), metric, length, action);
      // Keep native links for keyboard users and modified clicks.
      tr.addEventListener("click", event => { if (!event.target.closest("a, button, details") && !event.ctrlKey && !event.metaKey && !window.getSelection().toString()) {
        if (active === "experimental") location.href = href; else toggle();
      } });
      body.append(tr);
    }
    $("[data-phylum-clear]").hidden = !query;
    $("[data-phylum-status]").textContent = rows.length ? "" : "No phyla match your filter.";
    $("[data-phylum-count]").textContent = `${shown.length} of ${rows.length} ${rows.some(row => !row.phylum) ? "taxonomic groups" : "phyla"}`;
    $("[data-phylum-more]").hidden = rows.length <= 8 || !!query;
    $("[data-phylum-more]").textContent = expanded ? "Show fewer ↑" : `Show all ${rows.length} ↓`;
  }
  filter.addEventListener("input", () => { otherNames = null; renderTable(); });
  $("[data-phylum-clear]").addEventListener("click", () => { filter.value = ""; otherNames = null; expanded = false; renderTable(); filter.focus(); });
  $("[data-phylum-more]").addEventListener("click", () => { expanded = !expanded; renderTable(); });
  $("[data-phylum-retry]").addEventListener("click", loadPhyla);

  function clearSearch() {
    searchAbort?.abort(); input.value = ""; searchPanel.hidden = true;
    $("[data-home-clear]").hidden = true; matches.replaceChildren(); input.focus();
  }
  async function search() {
    searchAbort?.abort();
    const query = input.value.normalize("NFKC").trim();
    $("[data-home-clear]").hidden = !query;
    if (!query) { searchPanel.hidden = true; return; }
    searchPanel.hidden = false; matches.replaceChildren();
    matches.dataset.state = "ready"; matches.setAttribute("aria-busy", "false");
    $("[data-home-search-retry]").hidden = true;
    const status = $("[data-home-search-status]");
    const tokens = query.split(/[^\p{L}\p{N}_.-]+/u).filter(Boolean);
    if (!tokens.some(token => [...token].length >= 3) || tokens.length > 12) { status.textContent = "Use a word or ID with at least 3 characters, up to 12 words."; return; }
    if (!collections.length) { status.textContent = "Collection data is not available yet. Retry the collection statistics below."; return; }
    const controller = new AbortController(); searchAbort = controller;
    status.textContent = ""; matches.dataset.state = "loading"; matches.setAttribute("aria-busy", "true");
    // Reuse the page's release versions. All three 409 responses share one refresh.
    let refresh;
    const results = await Promise.allSettled(["experimental", "gtdb", "gem"].map(async key => {
      const load = async () => {
        const row = searchCollections.find(item => item.collection === key);
        let phylum = Object.keys(row.phylum_counts || {}).find(name => name.toLowerCase() === query.toLowerCase());
        if (!phylum && query.toLowerCase() === "unassigned" && Number.isInteger(row.total)
            && row.total > Object.values(row.phylum_counts || {}).reduce((sum, count) => sum + Number(count || 0), 0)) {
          phylum = "Unassigned";
        }
        const filter = {[phylum ? "phylum" : "q"]: phylum || query};
        const params = new URLSearchParams({v: row.version, page_size: "3", facets: "0", ...filter});
        if (key === "experimental") params.set("reference_status", "unified");
        const data = await readJson(`api/collections/${key}/directory?${params}`, controller.signal);
        return {key, data, href: `${key}?${new URLSearchParams(filter)}`};
      };
      try { return await load(); }
      catch (error) {
        if (error.status !== 409) throw error;
        refresh ||= readJson("api/collections", controller.signal).then(data => { searchCollections = data.collections; });
        await refresh;
        return load();
      }
    }));
    if (controller.signal.aborted) return;
    matches.dataset.state = "ready"; matches.setAttribute("aria-busy", "false");
    let count = 0, failures = 0, opened = false;
    results.forEach((result, i) => {
      if (result.status !== "fulfilled") { failures++; matches.append(node("p", `${labels[["experimental", "gtdb", "gem"][i]]}: ${result.reason.message}`, "home-search-error")); return; }
      const {key, data, href} = result.value; count += data.total;
      const group = node("details", "", "home-result-group"), heading = node("summary", "", "home-result-group-heading");
      group.open = data.rows.length > 0 && !opened;
      if (group.open) opened = true;
      heading.append(node("span", labels[key], "home-result-group-title"), link(`${format(data.total)} ${data.total === 1 ? "match" : "matches"} →`, href)); group.append(heading);
      if (!data.rows.length) group.append(node("p", "No matches in this collection.", "home-search-empty"));
      data.rows.slice(0, 3).forEach(row => {
        const targetId = displayId(key, row);
        if (!/^[A-Za-z0-9_.-]{1,128}$/.test(targetId)) return;
        const item = node("div", "", "home-search-result"), info = node("div", "");
        info.append(link(targetId, genomeHref(key, targetId), "home-result-id"), node("span", row.batter[3] || "", "home-result-organism"));
        globalThis.BTEDTaxonText?.set(info.querySelector('.home-result-organism'), row.batter[3] || "");
        info.append(node("small", `${row.dataset.taxonomyPhylum || "Not assigned"} · ${format(Number(key === "experimental" ? row.dataset.sortEndpoints : row.dataset.sortPredictions))} ${key === "experimental" ? "transcript 3′-end records" : "predicted terminators"}`));
        item.append(info, button("Preview genome →", () => inspect(key, row), "button home-inspect-button")); group.append(item);
      });
      matches.append(group);
    });
    status.textContent = `${format(count)} ${count === 1 ? "match" : "matches"} across collections${failures ? ` · ${failures} collection${failures > 1 ? "s" : ""} unavailable` : ""}`;
    $("[data-home-search-retry]").hidden = !failures;
  }
  $("[data-home-search]").addEventListener("submit", event => { event.preventDefault(); search(); });
  input.addEventListener("input", () => {
    searchAbort?.abort(); $("[data-home-clear]").hidden = !input.value;
    searchPanel.hidden = true;
    if (!input.value.trim()) clearSearch();
  });
  document.querySelectorAll("[data-home-example]").forEach(el => el.addEventListener("click", () => { input.value = el.dataset.homeExample; search(); }));
  $("[data-home-clear]").addEventListener("click", clearSearch);
  $("[data-home-dismiss]").addEventListener("click", clearSearch);
  $("[data-home-search-retry]").addEventListener("click", search);
  input.addEventListener("keydown", event => { if (event.key === "Escape") { searchAbort?.abort(); searchPanel.hidden = true; } });

  function displayId(key, {batter}) {
    return key === "gem" && batter[2] ? batter[2] : batter[0];
  }

  let inspected;
  function renderInspectTracks(data, files = []) {
    const {key, row} = inspected;
    const list = $("[data-inspect-tracks]"); list.replaceChildren();
    const size = bytes => Number.isSafeInteger(bytes) && bytes > 0
      ? `${(bytes / (bytes >= 1e6 ? 1e6 : 1e3)).toLocaleString("en-US", {maximumFractionDigits: 2})} ${bytes >= 1e6 ? "MB" : "KB"}` : "";
    const add = (label, description, pattern) => {
      const item = node("li", ""), info = node("div", "");
      info.append(node("strong", label)); if (description) info.append(node("small", description));
      item.append(info);
      const file = files.find(file => pattern?.test(file.path || ""));
      if (file) {
        const format = (file.path.split("/").at(-1).match(/\.(fa|fasta|gff3?|bed|bw)(\.gz)?$/i)?.slice(1).join("") || "").replace(/^fa(?=\.|$)/i, "FASTA");
        item.append(node("span", [format.toUpperCase().replace(".GZ", ".gz"), size(file.bytes)].filter(Boolean).join(" · "), "home-track-file"));
      }
      list.append(item);
    };
    const reference = data?.reference || (key === "experimental" ? {bases:data?.predictions?.reference_bases,contigs:data?.predictions?.reference_contigs} : {});
    const bases = reference.bases || row.referenceSize?.[0], contigs = reference.contigs || row.referenceSize?.[1];
    add("Reference sequence", [validCount(bases) ? `${format(bases)} bp` : "", validCount(contigs) ? `${format(contigs)} contig${contigs === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · "), /(?:^|\/)(?:reference\.)?(?:fa|fasta)(?:\.gz)?$/i);
    if (row.batter[9] === "matched" || row.recoveredAnnotation || data?.annotation?.status === "matched") {
      const annotation = data?.annotation;
      const gtdb = key === "gtdb" && annotation?.source?.startsWith("GTDB");
      add(gtdb ? "CDS predictions" : annotation?.display_name || "Gene annotations", [gtdb ? "GTDB" : annotation?.source_label || annotation?.source,
        annotation?.cds_count > 0 ? `${format(annotation.cds_count)} CDS` : ""].filter(Boolean).join(" · "), /(?:genes|annotation|primary-cds).*\.gff3?(?:\.gz)?$/i);
    }
    if (key === "experimental" && Number(row.dataset.sortEndpoints) > 0) {
      add("Experimental transcript 3′ ends", "", /(?:endpoint|3prime|3_prime|merged).*\.gff3?(?:\.gz)?$/i);
    }
    if (Number(row.dataset.signalTracks) > 0) add("Signal tracks", format(Number(row.dataset.signalTracks)));
    if (Number(row.dataset.sortPredictions) > 0) add("Predicted terminators", "", /prediction.*\.gff3?(?:\.gz)?$/i);
  }
  function inspect(key, row) {
    inspected = {key, row};
    const targetId = displayId(key, row), href = genomeHref(key, targetId);
    $("[data-inspect-collection]").textContent = labels[key];
    $("#home-inspect-title").textContent = targetId;
    $("[data-inspect-organism]").textContent = row.batter[3] || "";
    globalThis.BTEDTaxonText?.set($("[data-inspect-organism]"), row.batter[3] || "");
    $("[data-inspect-open]").href = `${href}#genome-browser`;
    $("[data-inspect-download-heading]").hidden = key !== "experimental";
    $("[data-inspect-downloads]").hidden = key !== "experimental";
    $("[data-inspect-all]").textContent = key === "experimental" ? "All downloads" : "Genome downloads";
    $("[data-inspect-all]").href = `${href}#genome-downloads`;
    const metrics = key === "experimental" ? [[Number(row.dataset.sortEndpoints), "transcript 3′-end records"], [Number(row.dataset.sortPredictions), "Predicted terminators"]]
      : [[Number(row.dataset.sortPredictions), "Predicted terminators"]];
    $("[data-inspect-metrics]").replaceChildren(...metrics.map(([value, label]) => {
      const metric = node("div", ""); metric.append(node("strong", format(value), "data-number"), node("span", label)); return metric;
    }));
    renderInspectTracks();
    dialog.showModal(); loadDownloads();
  }
  async function loadDownloads() {
    const request = ++inspectRequest, {key, row} = inspected, targetId = displayId(key, row);
    const downloads = $("[data-inspect-downloads]"), status = $("[data-inspect-status]");
    downloads.replaceChildren(); downloads.dataset.state = "loading"; downloads.setAttribute("aria-busy", "true");
    status.textContent = ""; $("[data-inspect-retry]").hidden = true;
    try {
      const data = await readJson(key === "experimental" ? `api/assemblies/${encodeURIComponent(targetId)}/page-metadata` : `api/collections/${key}/${encodeURIComponent(targetId)}`);
      if (request !== inspectRequest) return;
      const files = key === "experimental" ? data.downloads
        : Object.entries(data.browser_files).map(([path, file]) => ({...file, path}));
      renderInspectTracks(data, files);
      if (key !== "experimental") return;
      const metadata = files.find(file => /^[^/]+\/metadata\.tsv$/.test(file.path));
      if (metadata) {
        const url = new URL(metadata.url, location.href);
        if (!["http:", "https:"].includes(url.protocol)) return;
        const el = link("metadata.tsv ↓", url.href, "button home-file");
        el.download = `BTED-Experimental-${targetId}-metadata.tsv`;
        el.referrerPolicy = "no-referrer"; el.rel = "noreferrer"; downloads.append(el);
      } else status.textContent = "Open All downloads for the available source files.";
    } catch (error) { if (request === inspectRequest) { status.textContent = error.message; $("[data-inspect-retry]").hidden = error.code === "local_preview_not_cached"; } }
    finally { if (request === inspectRequest) { downloads.dataset.state = "ready"; downloads.setAttribute("aria-busy", "false"); } }
  }
  $("[data-inspect-retry]").addEventListener("click", loadDownloads);
  dialog.addEventListener("close", () => { inspectRequest++; });
  dialog.addEventListener("click", event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); } });
})();
