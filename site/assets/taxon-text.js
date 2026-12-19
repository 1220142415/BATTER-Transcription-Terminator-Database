/* Typography only: never rename, merge, or infer classification membership. */
(() => {
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  function markup(value, rank = "organism") {
    const text = String(value ?? "");
    if (/^(?:Unclassified|Uncultured|Unknown|Not|Genus|Species|Taxonomy|Pending)\b/.test(text)) return escape(text);
    // Codes, GTDB suffixes and missing-status labels remain upright. This is a
    // conservative presentation rule, not a nomenclatural validity assessment.
    if (["phylum", "class", "order", "family", "genus"].includes(rank)) {
      return /^[A-Z][a-z]+$/.test(text) ? `<i class="taxon-name">${escape(text)}</i>` : escape(text);
    }
    const named = /^((?:[A-Z][a-z]+|[A-Z]\.)(?:\s+[a-z][a-z-]+)?)(?=\s|$)/.exec(text);
    if (!named) return escape(text);
    return `<i class="taxon-name">${escape(named[1])}</i>${escape(text.slice(named[1].length))}`;
  }
  globalThis.BTEDTaxonText = {markup, set(element, value, rank) {element.innerHTML = markup(value, rank);}};
})();
