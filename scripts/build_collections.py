"""Build the three independent catalogue entry points, reusing the existing UI."""
import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path

from build_site import browser_actions, esc, genome_content, genome_summary, index_content, page

ROOT = Path(__file__).resolve().parents[1]


def collection_nav(current, depth=0):
    prefix = '../' * depth
    return '<nav class="collection-nav" aria-label="Data collections">' + ''.join(
        f'<a href="{prefix}{key}"' + (' aria-current="page"' if key == current else '') + f'>{label}</a>'
        for key, label in [('experimental', 'Experimental transcript 3′ ends'), ('gtdb', 'GTDB'), ('gem', 'GEM')]) + '</nav>'


def write_gem_otu_shards(site):
    catalogue_path = ROOT / 'data/registry/batter-browser.json'
    if not catalogue_path.exists():
        return
    catalogue = json.loads(catalogue_path.read_text(encoding='utf-8'))
    shards = [{} for _ in range(32)]
    seen_otus = set()
    seen_genomes = set()
    for row in catalogue['genomes']:
        genome_id, otu_id = row[0], row[2]
        if not isinstance(otu_id, str) or not re.fullmatch(r'OTU-\d+', otu_id):
            raise ValueError(f'Invalid GEM OTU ID for {genome_id}: {otu_id!r}')
        if otu_id in seen_otus:
            raise ValueError(f'Duplicate GEM OTU ID: {otu_id}')
        if genome_id in seen_genomes:
            raise ValueError(f'Duplicate GEM genome ID: {genome_id}')
        seen_otus.add(otu_id)
        seen_genomes.add(genome_id)
        shard = sum(otu_id.encode('ascii')) % 32
        shards[shard][otu_id] = genome_id
    out_dir = site / 'assets' / 'gem-otus'
    out_dir.mkdir(parents=True, exist_ok=True)
    for index, mapping in enumerate(shards):
        (out_dir / f'{index}.json').write_text(
            json.dumps(mapping, ensure_ascii=True, separators=(',', ':'), sort_keys=True),
            encoding='utf-8',
        )


def retire_aggregate_directory(site):
    for name in ('genomes.html', 'methodology.html', 'about.html', 'browser.html', 'sources.html', 'catalog.html', 'accession-range-demo.html'):
        (site / name).unlink(missing_ok=True)
    for dirname in ('genomes', 'assemblies', 'records'):
        shutil.rmtree(site / dirname, ignore_errors=True)
    for name in ('genome-directory.json', 'home.js'):
        (site / 'assets' / name).unlink(missing_ok=True)


def detail_layout(content, collection):
    """Keep reference context visible before the browser."""
    content, count = re.subn(r'(<section class="genome-title">.*?</section>)\s*(<section class="genome-summary genome-counts".*?</section>)',
        r'<div class="genome-heading">\1\2</div>', content, count=1, flags=re.S)
    assert count == 1
    if collection == 'experimental':
        pattern = r'<section class="genome-overview" data-experimental-overview.*?</section>'
        reference = re.search(pattern, content, re.S).group(0).replace('data-experimental-overview', 'id="genome-overview" data-experimental-overview')
        final_id, final_label = 'genome-studies', 'Studies & downloads'
        navigation = ''
    else:
        pattern = r'<section class="genome-provenance".*?</section><section class="genome-overview".*?</section>'
        reference = '<div class="genome-reference" id="genome-overview">' + re.search(pattern, content, re.S).group(0) + '</div>'
        final_id, final_label = 'genome-downloads', 'Downloads'
        navigation = '<nav class="genome-section-nav" aria-label="On this genome page">' + ''.join(
            f'<a href="#{target}">{label}</a>' for target, label in [('genome-overview', 'Reference & taxonomy'), ('genome-browser', 'Genome browser'), (final_id, final_label)]) + '</nav>'
    content = re.sub(pattern, '', content, count=1, flags=re.S)
    return content.replace('<section class="browser-panel"', navigation + reference + '<section class="browser-panel"', 1)


def build(site, release_root=ROOT / 'data/public/v0.4.0'):
    registry_path = ROOT / 'data/registry/collections.json'
    if not registry_path.exists():
        return
    registry = json.loads(registry_path.read_bytes())
    snapshot = json.loads((ROOT / 'data/registry/home_statistics.json').read_bytes())
    for item in snapshot['collections']:
        if item['collection'] in registry:
            item['label'] = registry[item['collection']]['label']
        if item['collection'] == 'gtdb':
            for field in ('taxonomy_label', 'taxonomy_version', 'description'):
                item.pop(field, None)
        elif item['collection'] == 'gem':
            item.pop('description', None)
    snapshot_json = json.dumps(snapshot, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    home = f'''<main class="page-shell collection-home" data-load-state="loading"><section class="collection-hero" aria-label="About BTED"><div class="collection-intro"><p class="eyebrow">BTED</p>
<h1>Bacterial Transcript<br>3′ End Database</h1><p>Experimental bacterial transcript 3′ ends and genome-scale predictions of transcription terminators.</p></div>
<div class="home-search"><form data-home-search role="search" autocomplete="off"><label class="visually-hidden" for="home-query">Search species, genome ID or phylum</label><div class="home-search-field"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input id="home-query" name="q" type="search" maxlength="160" placeholder="Search species, genome ID or phylum…" aria-controls="home-search-results"><button type="button" data-home-clear aria-label="Clear search" hidden>×</button></div><button class="button primary" type="submit">Search <span aria-hidden="true">→</span></button></form>
<div class="home-examples"><span>Try an example</span><button type="button" data-home-example="GCF_000005845.2">GCF_000005845.2</button><button type="button" data-home-example="GCF_000009045.1">GCF_000009045.1</button><button type="button" data-home-example="Escherichia" data-home-genus-example>Escherichia</button><button type="button" data-home-example="" data-home-phylum-example hidden></button></div>
<section class="home-search-results" id="home-search-results" aria-label="Search results" hidden><div class="home-results-heading"><p data-home-search-status role="status"></p><button type="button" class="text-link" data-home-dismiss>Clear results</button></div><div data-home-matches></div><button class="button" type="button" data-home-search-retry hidden>Retry search</button></section></div>
<div class="home-metrics" aria-label="Collection statistics"><div><strong data-home-total="experimental" class="data-number">—</strong><span>Experimental transcript 3′-end records</span></div><div><strong data-home-total="gtdb" class="data-number">—</strong><span>GTDB predicted terminators</span></div><div><strong data-home-total="gem" class="data-number">—</strong><span>GEM predicted terminators</span></div><a class="home-download-guide" href="data-notes#downloads"><strong class="home-formats">GFF3 · BED · TSV</strong><span>Download guide <span aria-hidden="true">↗</span></span></a></div>
</section>
<section class="collection-phyla" data-phylum-explorer aria-labelledby="collections">
<div class="collection-phyla-heading"><h2 id="collections">Collections</h2><div class="home-tabs" role="tablist" aria-label="Collections">{''.join(f'<button type="button" role="tab" id="phylum-tab-{key}" data-phylum-tab="{key}" aria-selected="{str(key == "experimental").lower()}" aria-controls="phylum-panel" tabindex="{0 if key == "experimental" else -1}">{label}</button>' for key, label in [('experimental', 'Experimental transcript 3′ ends'), ('gtdb', 'GTDB'), ('gem', 'GEM')])}</div></div>
<div id="phylum-panel" class="home-phylum-panel" role="tabpanel" aria-labelledby="phylum-tab-experimental" data-state="loading" aria-busy="true">
<div class="home-phylum-summary"><dl class="home-collection-stats" data-phylum-summary></dl><a class="button" data-phylum-link href="experimental">Open collection <span aria-hidden="true">→</span></a></div>
<div class="home-composition"><div class="home-composition-heading"><span data-composition-label>Assemblies by phylum (%)</span><span data-composition-readout aria-live="polite"></span></div><div class="home-stacked-bar" data-composition-bar aria-label="Phylum proportions"></div><div class="home-stacked-legend" data-composition-legend></div></div>
<div class="home-phylum-toolbar"><div class="home-filter-field"><label class="visually-hidden" for="phylum-filter">Filter phylum</label><input id="phylum-filter" type="search" placeholder="Filter phylum…"><button type="button" data-phylum-clear aria-label="Clear phylum filter" hidden>×</button></div></div>
<div class="home-phylum-scroll" tabindex="0" role="region" aria-label="Phylum statistics"><table class="home-phylum-table"><thead><tr>
<th scope="col"><button type="button" data-sort="phylum">Phylum</button></th>
<th scope="col" aria-sort="descending"><button type="button" data-sort="genomes" data-phylum-unit>Genomes</button></th>
<th scope="col"><button type="button" data-sort="metric" data-phylum-metric>Transcript 3′-end records</button></th>
<th scope="col"><button type="button" data-sort="length"><span>Assembly length</span><small>Median · Mb</small></button></th>
<th scope="col"><span class="visually-hidden">Browse</span></th></tr></thead><tbody data-phylum-rows></tbody></table><div class="home-phylum-skeleton" aria-hidden="true"></div></div>
<div class="home-phylum-message"><p data-phylum-status role="status"></p><button class="button" type="button" data-phylum-retry hidden>Retry phylum data</button></div>
<div class="home-phylum-footer"><span data-phylum-count></span><button type="button" class="text-link" data-phylum-more hidden>Show all phyla ↓</button></div></div><div class="collection-feedback"><p data-collections-status role="status"></p><button class="button" data-collections-retry hidden>Retry</button></div></section>
</main>'''
    home += '''<dialog class="home-inspect" aria-labelledby="home-inspect-title"><div class="home-inspect-heading"><div><p class="eyebrow" data-inspect-collection></p><h2 id="home-inspect-title"></h2><p data-inspect-organism></p></div><form method="dialog"><button class="button" aria-label="Close genome preview">×</button></form></div><div class="home-inspect-body"><div class="home-inspect-metrics" data-inspect-metrics></div><h3>Available tracks</h3><ul data-inspect-tracks></ul><h3 data-inspect-download-heading>Source downloads</h3><div class="home-inspect-downloads" data-inspect-downloads></div><p data-inspect-status role="status"></p><button type="button" class="button" data-inspect-retry hidden>Retry downloads</button></div><div class="home-inspect-footer"><a class="button" data-inspect-all>All downloads</a><a class="button primary" data-inspect-open>Open genome browser →</a></div></dialog>'''
    home += f'<script id="home-statistics" type="application/json">{snapshot_json}</script>'
    (site / 'index.html').write_text(page('Home', home, current='home', scripts=('assets/homepage.js', 'assets/collections.js')), encoding='utf-8')
    for key, r in registry.items():
        default_sort = 'annotation' if key == 'gem' else 'accession'
        content = index_content([], {}, {}, data_sorts=("endpoints", "predictions") if key == "experimental" else ("predictions", "training") if key == "gem" else ("predictions",), source_filter=False, sequencing_filter=key == "experimental", show_organism=False, compact=True)
        heading = f'''<div class="page-heading"><div><h1>{esc(r['label'])}</h1><p>{esc(r['description'])}</p></div><a class="button directory-notes" href="data-notes#data-types">Data notes ↗</a></div>
<div class="collection-meta"><div data-live-collection="{key}" class="collection-progress" data-load-state="loading" role="status" aria-busy="true"><span class="directory-skeleton summary-skeleton" aria-hidden="true"></span><span class="visually-hidden">Loading collection summary</span></div><button type="button" class="button" data-collections-retry hidden>Retry summary</button></div>'''
        content = re.sub(r'<div class="page-heading">.*?</a></div>', lambda _: heading, content, count=1, flags=re.S)
        content = content.replace('<main>', f'<main class="collection-directory" data-directory-collection="{key}">' + collection_nav(key), 1)
        content = content.replace('data-genome-search-form>', f'data-genome-search-form data-genome-prefix="{key}" data-default-sort="{default_sort}" data-await-collection-version="true" data-genome-pages="api/collections/{key}/directory?v={r["version"]}" inert>')
        if key == 'gem':
            content = content.replace('<th>Genome source</th>', '<th>Collection</th>')
            content = content.replace('<th>Annotation</th>', '<th aria-sort="ascending"><button type="button" data-sort="annotation" title="Annotated genomes first, then Genome ID">Annotation</button></th>')
            content = content.replace('<th aria-sort="ascending"><button type="button" data-sort="accession">', '<th aria-sort="none"><button type="button" data-sort="accession">')
        # Genome category mixes isolation method and sample origin; keep it out of the filters.
        hidden_filters = [('Genome type', 'data-genome-type-filter')]
        if key != 'gem':
            hidden_filters.append(('Gene annotation', 'data-genome-annotation-filter'))
        for label, attribute in hidden_filters:
            content, removed = re.subn(r'\s*<label>' + re.escape(label) + r'<select ' + attribute + r'>.*?</select></label>', '', content, count=1, flags=re.S)
            assert removed == 1, f'Missing expected filter: {label}'
        if key == 'experimental':
            content = content.replace(f'api/collections/{key}/directory?v={r["version"]}', f'api/collections/{key}/directory?v={r["version"]}&amp;reference_status=unified')
        else:
            content = content.replace('title="Also searches study titles and PMID"', '')
        if key == 'gem':
            content = content.replace('Genome ID or species', 'OTU ID, accession or species')
        result_count = re.search(r'<div class="genome-result-count" role="status">.*?</div>', content).group(0)
        content = content.replace(result_count, '<div class="directory-load-message"><p data-genome-load-status role="status" aria-live="polite">Loading genomes…</p><button type="button" class="button" data-genome-retry hidden>Retry</button></div>', 1)
        result_count = result_count.replace('role="status">', 'role="status" hidden>', 1)
        content = content.replace('<tbody data-genome-results>', '<tbody data-genome-results hidden>')
        pagination = '<div class="batter-pagination">' + result_count + '<div class="genome-page-actions"><button class="button" data-genome-prev disabled>Previous</button><select data-genome-page-number aria-label="Page" disabled></select><button class="button" data-genome-next disabled>Next</button></div></div><noscript><p>JavaScript is required to load the catalog.</p></noscript>'
        content = content.replace('</section>\n</main>', pagination + '</section>\n</main>')
        (site / f'{key}.html').write_text(page(r['label'], content, current='genomes', scripts=('assets/directory-cache.js',) + (('assets/experimental-assemblies.js',) if key == 'experimental' else ()) + ('assets/genome-index.js', 'assets/collections.js')), encoding='utf-8')
        (site / key).mkdir(exist_ok=True)
        if key == 'experimental':
            # One data-free shell serves every active D1 experimental assembly.
            content = genome_content({'assembly': ''}, {}, {}, '../api/collections/experimental/config', d1_metadata=True)
            content = re.sub(r'data-config="[^"]*"', 'data-config=""', content)
            content = content.replace('data-live-experimental>', 'data-live-experimental data-collection="experimental">')
            content = content.replace('<p class="breadcrumbs">', collection_nav(key, 1) + '<p class="breadcrumbs">', 1)
            content = content.replace('href="../genomes.html">Genomes', 'href="../experimental">Experimental transcript 3′ ends')
            content = content.replace('<p class="eyebrow">Reference genome</p>', '<p class="eyebrow">Experimental transcript 3′ ends</p>')
            content = detail_layout(content, key)
            # URLs are checked against D1 and internally resolve to this shell.
            for legacy in (site / key).glob('GCF_*.html'):
                legacy.unlink()
            (site / key / 'genome.html').write_text(page(r['label'], content, current='genomes', depth=1,
                scripts=('../assets/experimental-assemblies.js', '../assets/experimental-quality.js', '../assets/study-metadata.js', '../assets/study-download.js', '../assets/genome-page.js')), encoding='utf-8')
        else:
            genome_page_version = hashlib.sha256((ROOT / 'site/assets/genome-page.js').read_bytes()).hexdigest()[:10]
            content = f'''<main class="page-shell genome-page" data-batter-genome data-genome-page data-collection="{key}" data-preserve-default-view="true" data-genome-page-script="../assets/genome-page.js?v={genome_page_version}">
{collection_nav(key, 1)}<p class="breadcrumbs"><a href="../#collections">Collections</a><span>/</span><a href="../{key}">{esc(r['label'])}</a><span>/</span><span data-breadcrumb-genome></span></p>
<section class="genome-title"><div><p class="eyebrow">{esc(r['label'])}</p><h1><span class="genome-accession" data-batter-id></span><em class="genome-organism" data-batter-title></em></h1></div><a class="button" href="#genome-downloads">Downloads ↓</a></section>
{genome_summary(loading=True, collection=key)}
<section class="browser-panel" data-genome-browser id="genome-browser"><div class="browser-panel-heading"><div class="browser-panel-title"><h2>Genome browser</h2>{browser_actions()}</div></div>
<p class="browser-share-status" data-browser-status role="status">Loading genome data…</p><p class="browser-share-status" data-share-status role="status"></p><input class="browser-share-manual" data-share-manual readonly hidden aria-label="Share link">
<iframe data-browser-frame title="Genome browser" loading="lazy" referrerpolicy="no-referrer" hidden></iframe></section>
<section class="genome-provenance" data-batter-provenance hidden></section><section class="genome-overview" data-batter-taxonomy hidden></section>
<section class="study-download-panel" id="genome-downloads" aria-labelledby="genome-downloads-heading">
<div class="section-heading"><div><h2 id="genome-downloads-heading">Downloads</h2><p class="muted" data-download-summary></p></div>
<div class="genome-download-actions"><button class="button primary" type="button" data-download-genome-package aria-label="Download genome data as ZIP" disabled>Download ZIP</button></div></div>
<p class="package-status" data-package-status role="status" aria-live="polite"></p><div hidden data-genome-package-files></div></section></main>'''
            (site / key / 'genome.html').write_text(page(r['label'], detail_layout(content, key), current='genomes', depth=1, scripts=('../assets/batter-browser.js', '../assets/study-download.js')), encoding='utf-8')
    # Normalize navigation links across all generated HTML pages to relative extensionless routes.
    for path in site.rglob('*.html'):
        parts = path.relative_to(site).parts
        if 'jbrowse' in parts:
            continue
        depth = len(parts) - 1
        prefix = '../' * depth
        home_href = prefix or './'
        text = path.read_text(encoding='utf-8')
        text = re.sub(r'href="(?:\.\./)*(?:genomes|gtdb|experimental)\.html"( aria-current="page")?>(?:Genomes|Collections)(?=</a>)',
            f'href="{prefix}experimental"\\1>Collections', text)
        text = re.sub(r'href="(?:\.\./)*index\.html(#[^"]*)?"', f'href="{home_href}\\1"', text)
        text = re.sub(r'href="(?:\.\./)*(?:methodology|data-notes)\.html(#[^"]*)?"', f'href="{prefix}data-notes\\1"', text)
        text = re.sub(r'href="(?:\.\./)*usage\.html(#[^"]*)?"', f'href="{prefix}usage\\1"', text)
        path.write_text(text, encoding='utf-8')
    write_gem_otu_shards(site)
    retire_aggregate_directory(site)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', type=Path, default=ROOT / 'dist/worker-site')
    build(parser.parse_args().site)
