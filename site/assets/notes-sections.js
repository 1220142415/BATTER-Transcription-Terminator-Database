(() => {
  "use strict";
  const content = document.querySelector(".notes-content");
  const nav = document.querySelector(".notes-nav");
  if (!content || !nav) return;
  const sections = [...content.children].filter(element => element.tagName === "SECTION");
  const links = [...nav.querySelectorAll("a[href^='#']")];
  nav.setAttribute("role", "tablist");
  links.forEach(link => {
    const section = document.getElementById(link.hash.slice(1));
    link.id = "notes-tab-" + section.id;
    link.setAttribute("role", "tab");
    link.setAttribute("aria-controls", section.id);
    section.setAttribute("role", "tabpanel");
    section.setAttribute("aria-labelledby", link.id);
    section.tabIndex = 0;
  });
  const select = section => {
    sections.forEach(panel => { panel.hidden = panel !== section; });
    content.dataset.section = section.id;
    links.forEach(link => {
      const selected = link.hash === "#" + section.id;
      link.setAttribute("aria-selected", String(selected));
      link.tabIndex = selected ? 0 : -1;
    });
  };
  const revealHash = () => {
    const target = document.getElementById(location.hash.slice(1));
    const section = sections.find(panel => panel === target || panel.contains(target)) || sections[0];
    select(section);
    if (target && target !== section) {
      const detail = target.closest("details");
      if (detail) detail.open = true;
      requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
    }
  };
  const activate = link => {
    select(document.getElementById(link.hash.slice(1)));
    if (location.hash !== link.hash) history.pushState(null, "", link.hash);
    link.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  nav.addEventListener("click", event => {
    const link = event.target.closest("a[role='tab']");
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    activate(link);
  });
  nav.addEventListener("keydown", event => {
    const index = links.indexOf(event.target);
    if (index < 0) return;
    let next;
    if (event.key === "ArrowRight") next = (index + 1) % links.length;
    else if (event.key === "ArrowLeft") next = (index + links.length - 1) % links.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = links.length - 1;
    else if (event.key === " ") next = index;
    else return;
    event.preventDefault();
    links[next].focus();
    activate(links[next]);
  });
  addEventListener("hashchange", revealHash);
  addEventListener("popstate", revealHash);
  revealHash();
})();
