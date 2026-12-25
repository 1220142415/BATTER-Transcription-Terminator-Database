(() => {
  "use strict";
  const canvas = document.querySelector(".curation-canvas");
  if (!canvas || typeof cytoscape !== "function") return;

  const stages = [
    { id: "scope", title: "Study selection",
      text: "Select published studies mapping bacterial transcript 3′ ends at single-nucleotide resolution." },
    { id: "reference", title: "3′-end identification",
      text: "Extract author-reported 3′-end coordinates or identify 3′ ends through sequencing data reanalysis." },
    { id: "integration", title: "Data integration",
      text: "Merge identical strand-specific 3′-end coordinates across experimental conditions for each study." },
    { id: "delivery", title: "Coordinate standardization",
      text: "Map 3′-end coordinates from alternative assemblies to a common reference genome." },
  ];
  const css = getComputedStyle(document.documentElement);
  const color = name => css.getPropertyValue(name).trim();
  const graph = document.createElement("div");
  graph.className = "curation-graph";
  graph.setAttribute("aria-hidden", "true");
  const cards = document.createElement("ol");
  cards.className = "curation-cards";
  cards.setAttribute("aria-label", "Experimental data curation stages");
  stages.forEach((stage, index) => {
    const card = document.createElement("li");
    card.className = "curation-card";
    card.dataset.stage = stage.id;
    card.innerHTML = `<div class="curation-card-heading"><span class="curation-number" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span><h3>${stage.title}</h3></div><p>${stage.text}</p>`;
    cards.append(card);
  });
  canvas.append(graph, cards);
  canvas.hidden = false;
  const cy = cytoscape({
    container: graph,
    elements: [
      ...stages.map(({ id }) => ({ data: { id } })),
      ...stages.slice(1).map((stage, index) => ({ data: { source: stages[index].id, target: stage.id } })),
    ],
    layout: { name: "preset", fit: false },
    zoom: 1, minZoom: 1, maxZoom: 1, zoomingEnabled: false, userZoomingEnabled: false,
    boxSelectionEnabled: false, autounselectify: true,
    style: [
      { selector: "node", style: {
        width: 600, height: 200, shape: "round-rectangle", "background-opacity": 0, "border-width": 0,
      } },
      { selector: "edge", style: {
        width: 1.7, "line-color": color("--accent"), "target-arrow-color": color("--accent"),
        "target-arrow-shape": "triangle", "curve-style": "straight",
      } },
    ],
  });
  const syncCards = () => stages.forEach((stage, index) => {
    const node = cy.getElementById(stage.id);
    const { x, y } = node.renderedPosition();
    cards.children[index].style.transform = `translate(${x - node.width() / 2}px, ${y - node.height() / 2}px)`;
  });
  cy.on("position pan", syncCards);
  cy.on("grab free", "node", event => cards.querySelector(`[data-stage="${event.target.id()}"]`).classList.toggle("is-dragging", event.type === "grab"));
  let previousWidth;
  const arrange = () => {
    if (!canvas.clientWidth || canvas.clientWidth === previousWidth) return;
    previousWidth = canvas.clientWidth;
    const mobile = previousWidth < 600;
    const diagramWidth = previousWidth;
    const margin = 12, gap = mobile ? 24 : 32;
    const cardWidth = mobile ? diagramWidth - margin * 2 : (diagramWidth - margin * 2 - gap) / 2;
    cards.style.transform = "none";
    const sizes = stages.map((stage, index) => {
      const card = cards.children[index];
      card.style.width = `${cardWidth}px`;
      return { width: cardWidth, height: card.offsetHeight };
    });
    const rowHeights = mobile ? sizes.map(size => size.height)
      : [Math.max(sizes[0].height, sizes[1].height), Math.max(sizes[2].height, sizes[3].height)];
    const rowTops = mobile
      ? sizes.map((_, index) => margin + sizes.slice(0, index).reduce((sum, size) => sum + size.height + gap, 0))
      : [margin, margin + rowHeights[0] + gap];
    const bottomTop = mobile ? 0 : rowTops[1];
    cy.batch(() => stages.forEach((stage, index) => {
      const { width, height } = sizes[index];
      // Desktop: 01 → 02, then down to 03 and left to 04.
      const rightColumn = index === 1 || index === 2;
      const x = mobile ? diagramWidth / 2 : margin + width / 2 + (rightColumn ? width + gap : 0);
      const row = mobile ? index : Math.floor(index / 2);
      const y = rowTops[row] + rowHeights[row] / 2;
      const node = cy.getElementById(stage.id);
      node.style({ width, height });
      node.position({ x, y });
    }));
    canvas.dataset.diagramWidth = diagramWidth;
    canvas.style.height = `${mobile ? rowTops[3] + rowHeights[3] + margin : bottomTop + rowHeights[1] + margin}px`;
    cy.resize();
    cy.pan({ x: 0, y: 0 });
    syncCards();
  };
  canvas.addEventListener("wheel", event => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  }, { passive: false });
  canvas.addEventListener("keydown", event => {
    const pan = { ArrowLeft: { x: 50, y: 0 }, ArrowRight: { x: -50, y: 0 }, ArrowUp: { x: 0, y: 50 }, ArrowDown: { x: 0, y: -50 } };
    if (pan[event.key]) { event.preventDefault(); cy.panBy(pan[event.key]); }
  });
  document.fonts.ready.then(() => {
    arrange();
    new ResizeObserver(arrange).observe(canvas);
  });
})();
