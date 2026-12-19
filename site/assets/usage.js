(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const number = (value) => Number(value).toLocaleString("en");
  const SVG = "http://www.w3.org/2000/svg";
  const colors = [28, 45, 62, 80, 100].map(alpha => `color-mix(in srgb, var(--blue) ${alpha}%, var(--white))`);
  const ranges = ["7", "30", "90", "365", "0"];
  let activeRequest;
  let mapPromise;

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function svgNode(tag, attributes = {}, title) {
    const element = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    if (title !== undefined) {
      const label = document.createElementNS(SVG, "title");
      label.textContent = title;
      element.append(label);
    }
    return element;
  }

  function table(id, rows, cells) {
    $(id).replaceChildren(...rows.map((entry) => {
      const row = node("tr");
      cells(entry).forEach((value, index) => {
        const cell = node(index === 0 ? "th" : "td");
        if (index === 0) cell.scope = "row";
        cell.append(value instanceof Node ? value : document.createTextNode(String(value)));
        row.append(cell);
      });
      return row;
    }));
  }

  function drawMap(report, data) {
    const measured = new Map(report.countries.map((row) => [row.code, row]));
    const max = Math.max(0, ...report.countries.filter((row) => row.code !== "XX").map((row) => row.views));
    const svg = svgNode("svg", { viewBox: `0 0 ${data.width} ${data.height}`, role: "img", "aria-label": "Visits by country or region. Counts are listed in the table below." });
    svg.append(svgNode("path", { d: data.sphere, class: "usage-map-sphere" }));
    const regions = new Map();
    for (const country of data.countries) {
      const code = country.code === "TW" ? "CN" : country.code;
      const region = regions.get(code);
      if (region) region.d += ` ${country.d}`;
      else regions.set(code, { ...country, code, name: code === "CN" ? "China" : country.name });
    }
    for (const country of regions.values()) {
      const row = measured.get(country.code);
      const index = row?.views > 0 ? Math.min(4, Math.floor(Math.log1p(row.views) / Math.log1p(max) * 5)) : -1;
      const name = row?.name || ({ HK: "Hong Kong, China", MO: "Macao, China" }[country.code]) || country.name;
      svg.append(svgNode("path", { d: country.d, fill: index < 0 ? "var(--map-unvisited)" : colors[index], class: "usage-map-country" }, `${name}: ${number(row?.views || 0)} visits`));
    }
    $("usage-map").replaceChildren(svg);
    $("usage-map-max").textContent = `${number(max)} visits`;
  }

  function drawTrend(report) {
    const max = Math.max(1, ...report.daily.map((row) => row.views));
    const svg = svgNode("svg", { viewBox: `0 0 ${report.daily.length * 4} 100`, preserveAspectRatio: "none", role: "img", "aria-label": `Daily visits, ${report.startDay} to ${report.endDay}. Highest daily count: ${number(max)}.` });
    report.daily.forEach((row, index) => {
      const height = row.views / max * 96;
      svg.append(svgNode("rect", { x: index * 4, y: 100 - height, width: 3, height, fill: "var(--blue)" }, `${row.day}: ${number(row.views)} visits`));
    });
    $("usage-trend").replaceChildren(svg);
    $("usage-start").textContent = report.startDay;
    $("usage-end").textContent = report.endDay;
  }

  function shareCell(value) {
      const share = node("span", undefined, "usage-share");
      const track = node("span", undefined, "usage-share-track");
      const bar = node("i");
      bar.style.width = `${value * 100}%`;
      track.append(bar);
      track.setAttribute("aria-hidden", "true");
      share.append(track, `${(value * 100).toFixed(1)}%`);
      return share;
  }

  function render(report) {
    $("usage-views").textContent = number(report.totals.views);
    $("usage-countries").textContent = number(report.totals.countries);
    $("usage-active").textContent = number(report.totals.activeDays);
    table("usage-country-rows", report.countries, row => [row.name, number(row.views), shareCell(row.share)]);
    table("usage-city-rows", report.cities, (row) => {
      const name = node("span", row.city);
      name.append(node("small", [row.region === row.city ? "" : row.region, row.countryName]
        .filter(Boolean).filter((value, index, values) => values.indexOf(value) === index).join(", ")));
      return [name, number(row.views), shareCell(report.totals.views ? row.views / report.totals.views : 0)];
    });
    $("usage-no-cities").hidden = report.cities.length > 0;
    drawTrend(report);
    $("usage-period").textContent = `UTC: ${report.startDay} to ${report.endDay}.${report.firstRecordedDay ? ` First recorded: ${report.firstRecordedDay}.` : ""} Cities: top 50.`;
    $("usage-status").textContent = report.totals.views ? "" : "No visits in this period.";
    $("usage-report").hidden = false;
    document.querySelector(".usage-page").dataset.usageState = "ready";
    document.querySelector(".usage-metrics").setAttribute("aria-busy", "false");
  }

  function loadMap() {
    if (!mapPromise) {
      mapPromise = fetch("assets/usage-world-map.json", { credentials: "omit" })
        .then((response) => {
          if (!response.ok) throw new Error("Map unavailable");
          return response.json();
        })
        .catch((error) => { mapPromise = null; throw error; });
    }
    return mapPromise;
  }

  async function load(days) {
    activeRequest?.abort();
    const controller = new AbortController();
    activeRequest = controller;
    $("usage-status").textContent = "";
    $("usage-retry").hidden = true;
    document.querySelector(".usage-page").dataset.usageState = "loading";
    document.querySelector(".usage-metrics").setAttribute("aria-busy", "true");
    $("usage-report").hidden = true;
    try {
      const mapResult = loadMap().then(data => ({ data }), error => ({ error }));
      const response = await fetch(`/api/usage?days=${days}`, { signal: controller.signal, credentials: "omit" });
      if (!response.ok) throw new Error("Usage unavailable");
      const report = await response.json();
      if (controller.signal.aborted) return;
      render(report);
      const { data } = await mapResult;
      if (!controller.signal.aborted) {
        if (data) drawMap(report, data);
        else $("usage-map").replaceChildren(node("p", "Map unavailable."));
      }
    } catch (error) {
      if (error.name !== "AbortError") {
        $("usage-status").textContent = "Usage unavailable.";
        $("usage-retry").hidden = false;
        document.querySelector(".usage-page").dataset.usageState = "error";
        document.querySelector(".usage-metrics").setAttribute("aria-busy", "false");
        ["usage-views", "usage-countries", "usage-active"].forEach(id => { $(id).textContent = "—"; });
      }
    }
  }

  const requested = new URLSearchParams(location.search).get("days");
  const form = document.querySelector(".usage-range");
  const selectedDays = () => form.querySelector('input:checked').value;
  form.querySelector(`input[value="${ranges.includes(requested) ? requested : "30"}"]`).checked = true;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const days = selectedDays();
    const url = new URL(location.href);
    url.searchParams.set("days", days);
    history.replaceState(null, "", url);
    load(days);
  });
  form.addEventListener("change", () => form.requestSubmit());
  $("usage-retry").addEventListener("click", () => load(selectedDays()));
  load(selectedDays());
})();
