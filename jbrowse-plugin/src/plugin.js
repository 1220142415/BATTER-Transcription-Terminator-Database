/* BTED additions for the pinned JBrowse 4.3.0 web application. */
const PLUS = '#0f766e';
const MINUS = '#be123c';
const UNKNOWN = '#64748b';
const MIRROR_HEIGHT = 180;
const MIRROR_RENDERER = 'BTEDMirroredSignalRenderer';
const BRIDGE_CHANNEL = 'bted-browser-v1';

function isBtedEmbed() {
  return typeof window !== 'undefined' && window.parent && window.parent !== window &&
    new URLSearchParams(window.location.search).has('bted_bridge');
}

// Most tracks are self-contained. Indexed formats can be selected together with
// their existing index in one picker; do not guess or mix unrelated files.
export function selectLocalTrackFiles(files) {
  const indexes = files.filter(file => /\.(bai|crai|tbi|csi)$/i.test(file.name));
  const tracks = files.filter(file => !indexes.includes(file));
  if (tracks.length !== 1) throw new Error('Select one track file. Include its matching index only if required.');
  const track = tracks[0];
  const name = track.name.toLowerCase();
  const suffixes = /\.bam$/.test(name) ? ['bai', 'csi'] : /\.cram$/.test(name) ? ['crai'] :
    /\.(bed|gff3?|gtf|bedgraph|vcf)\.(gz|bgz)$/.test(name) ? ['tbi', 'csi'] : /\.bcf$/.test(name) ? ['csi'] : [];
  const matches = suffixes.flatMap(suffix => [name + '.' + suffix,
    ...(/\.(bam|cram)$/.test(name) ? [name.replace(/\.(bam|cram)$/, '') + '.' + suffix] : [])]);
  if (indexes.length > 1 || indexes.some(file => !matches.includes(file.name.toLowerCase()))) {
    throw new Error('The index does not match this track. Select the track and one matching index together.');
  }
  if (suffixes.length && !indexes.length) {
    throw new Error(`This format requires a ${suffixes.map(suffix => '.' + suffix).join(' or ')} index. Select the track and its index together; no index is needed for plain BED/GFF3 or BigWig.`);
  }
  return { track, index: indexes[0] };
}

// JBrowse coordinates are zero-based, half-open; distances below are in bases.
export const PRIMARY_FILTER = "get(feature,'bted_primary_class')!='non-primary'";
export const PRIMARY_DEFINITION = 'Primary termination site: an experimental transcript 3′ end 1–128 nt downstream of a CDS on the same strand.';

function attrValues(feature, key) {
  const raw = feature?.[key] ?? feature?.attributes?.[key];
  if (raw === undefined || raw === null) return [];
  return Array.isArray(raw) ? raw : [raw];
}

function isPseudoFeature(feature) {
  if (feature?.type === 'pseudogene') return true;
  if (attrValues(feature, 'pseudo').some(v => v === true || String(v).trim().toLowerCase() === 'true')) return true;
  if (attrValues(feature, 'gene_biotype').some(v => String(v).trim().toLowerCase() === 'pseudogene')) return true;
  return false;
}

export function cdsBoundaryIndex(features) {
  const references = new Map();
  const pseudogeneIds = new Set();
  function visit(feature, inPseudogene = false) {
    const ref = feature.refName;
    if (!references.has(ref)) references.set(ref, { plus: [], minus: [], cds: new Map() });
    const entry = references.get(ref);
    if (feature.type === 'region' && String(feature.is_circular).toLowerCase() === 'true') entry.length = feature.end;
    const pseudo = inPseudogene || isPseudoFeature(feature);
    if (pseudo) {
      for (const id of [feature.id, feature.uniqueId]) {
        if (id) pseudogeneIds.add(String(id));
      }
    }
    const strand = feature.strand === '+' ? 1 : feature.strand === '-' ? -1 : feature.strand;
    if (feature.type === 'CDS' && [1, -1].includes(strand) && !pseudo) {
      // A multipart CDS has one terminal boundary, not one boundary per segment.
      const key = `${strand}:${feature.id || feature.uniqueId || `${feature.start}:${feature.end}`}`;
      const parents = attrValues(feature, 'parent').concat(attrValues(feature, 'Parent')).flatMap(v => String(v).split(',')).map(v => v.trim()).filter(Boolean);
      const cds = entry.cds.get(key);
      entry.cds.set(key, { strand, start: Math.min(cds?.start ?? feature.start, feature.start),
        end: Math.max(cds?.end ?? feature.end, feature.end),
        parents: [...new Set([...(cds?.parents || []), ...parents])] });
    }
    for (const child of feature.subfeatures || []) visit(child, pseudo);
  }
  for (const feature of features) visit(feature, false);
  for (const entry of references.values()) {
    for (const cds of entry.cds.values()) {
      if (cds.parents.some(parent => pseudogeneIds.has(parent))) continue;
      const boundary = cds.strand === 1 ? cds.end : cds.start + 1;
      (cds.strand === 1 ? entry.plus : entry.minus).push(entry.length ? (boundary - 1) % entry.length + 1 : boundary);
    }
    entry.plus.sort((a, b) => a - b);
    entry.minus.sort((a, b) => a - b);
    delete entry.cds;
  }
  return references;
}

export function classifyPrimaryEndpoint(feature, index) {
  const strand = feature.strand === '+' ? 1 : feature.strand === '-' ? -1 : feature.strand;
  const prediction = feature.type === 'predicted_terminator_region';
  const entry = index?.get(feature.refName);
  if (!entry || !entry.plus.length && !entry.minus.length) {
    return { bted_primary_class: 'unclassified', bted_missing_cds: true };
  }
  if (![1, -1].includes(strand) || !(feature.end > feature.start) || (!prediction && feature.end - feature.start !== 1)) {
    return { bted_primary_class: 'unclassified' };
  }
  const boundaries = strand === 1 ? entry.plus : entry.minus;
  const position = prediction && strand === 1 ? feature.end : feature.start + 1;
  let low = 0, high = boundaries.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (strand === 1 ? boundaries[mid] < position : boundaries[mid] <= position) low = mid + 1;
    else high = mid;
  }
  let boundary = boundaries[strand === 1 ? low - 1 : low];
  if (boundary === undefined && entry?.length && boundaries.length) {
    boundary = strand === 1 ? boundaries.at(-1) - entry.length : boundaries[0] + entry.length;
  }
  const distance = strand === 1 ? position - boundary : boundary - position;
  return distance >= 1 && distance <= 128
    ? { bted_primary_class: 'primary', bted_cds_distance: distance }
    : { bted_primary_class: 'non-primary' };
}

// Reuse the registered annotation and endpoint adapters, including their caches.
// Inputs have already been projected to the same target assembly by the server.
export function combineEnds(batches) {
  const sites = new Map();
  for (const { input, features } of batches) for (const f of features) {
    const strand = f.strand === '+' ? 1 : f.strand === '-' ? -1 : f.strand;
    if (![1, -1].includes(strand) || f.end !== f.start + 1) continue;
    const key = `combined:${f.refName}:${f.start}:${strand}`;
    if (!sites.has(key)) sites.set(key, { uniqueId: key, refName: f.refName, start: f.start,
      end: f.end, strand, source: 'BTED', type: 'terminator_endpoint', support: new Map() });
    const { support } = sites.get(key);
    if (!support.has(input.study)) support.set(input.study, { study: input.study, methods: [], records: [] });
    const entry = support.get(input.study);
    if (input.doi) entry.doi = input.doi;
    if (input.pmid) entry.pmid = input.pmid;
    if (input.method && !entry.methods.includes(input.method)) entry.methods.push(input.method);
    entry.records.push({ assembly: input.origin, sources: input.sources, id: f.id || f.uniqueId });
  }
  return Array.from(sites.values(), site => ({ ...site, support: [...site.support.values()] }))
    .sort((a, b) => a.start - b.start || b.strand - a.strand);
}

export function combinedText(features, format) {
  const rows = format === 'bed' ? [] : ['##gff-version 3'];
  for (const feature of features) {
    const { refName, start, end, strand, support, uniqueId } = feature.toJSON();
    const sign = strand === 1 ? '+' : '-';
    if (format === 'bed') rows.push([refName, start, end, uniqueId, 0, sign].join('\t'));
    else rows.push([refName, 'BTED', 'terminator_endpoint', end, end, '.', sign, '.',
      `ID=${encodeURIComponent(uniqueId)};supporting_studies=${support.length};provenance=${encodeURIComponent(JSON.stringify(support))}`].join('\t'));
  }
  return rows.join('\n') + (rows.length ? '\n' : '');
}

export function primaryEndpointAdapterType(pluginManager) {
  const { AdapterType } = pluginManager.jbrequire('@jbrowse/core/pluggableElementTypes');
  const { ConfigurationSchema } = pluginManager.jbrequire('@jbrowse/core/configuration');
  const { BaseFeatureDataAdapter } = pluginManager.jbrequire('@jbrowse/core/data_adapters/BaseAdapter');
  const { ObservableCreate } = pluginManager.jbrequire('@jbrowse/core/util/rxjs');
  function collect(adapter, region, options) {
    return new Promise((resolve, reject) => {
      const features = [];
      adapter.getFeatures(region, options).subscribe({ next: feature => features.push(feature.toJSON()),
        error: reject, complete: () => resolve(features) });
    });
  }
  class PrimaryEndpointAdapter extends BaseFeatureDataAdapter {
    indexes = new Map();
    async adapters() {
      const source = this.getConf('endpointAdapter');
      const endpoints = source.inputs ? await Promise.all(source.inputs.map(async input => ({
        input, adapter: (await this.getSubAdapter(input.adapter)).dataAdapter,
      }))) : (await this.getSubAdapter(source)).dataAdapter;
      const config = this.getConf('annotationAdapter');
      const annotation = config ? (await this.getSubAdapter(config)).dataAdapter : null;
      const sequenceConfig = this.getConf('sequenceAdapter');
      const sequence = sequenceConfig ? (await this.getSubAdapter(sequenceConfig)).dataAdapter : null;
      return { endpoints, annotation, sequence };
    }
    async getRefNames(options) {
      const { endpoints } = await this.adapters();
      if (!Array.isArray(endpoints)) {
        const names = await endpoints.getRefNames(options);
        const aliases = Object.entries(this.getConf('referenceMap') || {});
        return names.map(name => aliases.find(([, source]) => source === name)?.[0] || name);
      }
      const refs = await Promise.all(endpoints.map(({ adapter }) => adapter.getRefNames(options)));
      return [...new Set(refs.flat())];
    }
    getFeatures(region, options = {}) {
      return ObservableCreate(async observer => {
        const { endpoints, annotation, sequence } = await this.adapters();
        let index;
        if (annotation && sequence && (await annotation.getRefNames(options)).includes(region.refName)) {
          if (!this.indexes.has(region.refName)) {
            // Index the complete contig once: an empty viewport cannot tell us
            // whether CDS annotations are unavailable or simply far away.
            const pending = (async () => {
              const reference = (await sequence.getRegions(options)).find(ref => ref.refName === region.refName);
              if (!reference) return undefined;
              return cdsBoundaryIndex(await collect(annotation, { ...region, ...reference }, options));
            })();
            this.indexes.set(region.refName, pending);
            pending.catch(() => this.indexes.delete(region.refName));
          }
          index = await this.indexes.get(region.refName);
        }
        if (observer.closed) return;
        if (Array.isArray(endpoints)) {
          const batches = await Promise.all(endpoints.map(async ({ input, adapter }) => ({ input,
            features: (await adapter.getRefNames(options)).includes(region.refName)
              ? await collect(adapter, region, options) : [],
          })));
          for (const site of combineEnds(batches)) {
            if (observer.closed) return;
            const data = { ...site, ...classifyPrimaryEndpoint(site, index) };
            observer.next({ id: () => data.uniqueId, get: key => data[key], toJSON: () => data,
              tags: () => Object.keys(data), children: () => undefined, parent: () => undefined });
          }
          observer.complete();
          return;
        }
        const source = this.getConf('referenceMap')?.[region.refName];
        const seen = this.getConf('deduplicateSites') ? new Set() : null;
        const subscription = endpoints.getFeatures(source ? { ...region, refName: source } : region, options).subscribe({
          next(feature) {
            const data = feature.toJSON();
            if (seen) {
              const key = JSON.stringify([data.refName, data.start, data.end, data.strand]);
              if (seen.has(key)) return;
              seen.add(key);
            }
            const classification = classifyPrimaryEndpoint(source ? { ...data, refName: region.refName } : data, index);
            if (source) classification.refName = region.refName;
            const classified = Object.create(feature);
            classified.get = key => key in classification ? classification[key] : feature.get(key);
            classified.toJSON = () => ({ ...feature.toJSON(), ...classification });
            observer.next(classified);
          }, error: error => observer.error(error), complete: () => observer.complete(),
        });
        observer.add(subscription);
      });
    }
  }
  return new AdapterType({ name: 'BTEDPrimaryEndpointAdapter',
    configSchema: ConfigurationSchema('BTEDPrimaryEndpointAdapter', {
      endpointAdapter: { type: 'frozen', defaultValue: {} },
      deduplicateSites: { type: 'boolean', defaultValue: false },
      referenceMap: { type: 'frozen', defaultValue: {} },
      annotationAdapter: { type: 'frozen', defaultValue: null },
      sequenceAdapter: { type: 'frozen', defaultValue: null },
    }, { explicitlyTyped: true }), AdapterClass: PrimaryEndpointAdapter });
}

// Preserve the native callbacks; only offer controls that match the data.
export function compactFeatureMenu(items, display, kind) {
  const strandFilters = ["jexl:get(feature,'strand')==1 || get(feature,'strand')=='+'",
    "jexl:get(feature,'strand')==-1 || get(feature,'strand')=='-'"];
  const filters = display.activeFilters();
  return items.map(item => {
    if (item.label === 'Show...') return { ...item, label: 'Labels and tooltips',
      subMenu: item.subMenu.filter(child => kind === 'reference' ||
        !['Show chevrons', 'Subfeature labels', 'Gene glyph'].includes(child.label)) };
    if (item.label === 'Display mode') return { ...item, label: 'Feature layout',
      subMenu: item.subMenu.filter(child => ['normal', 'compact'].includes(child.label))
        .map(child => ({ ...child, label: child.label === 'normal' ? 'Expanded' : 'Compact' })) };
    if (item.label === 'Filter by...') return { ...item, label: 'Feature filters', subMenu: [
      ...item.subMenu.filter(child => child.label !== 'Edit filters...' &&
        (kind === 'reference' || child.label !== 'Show only genes')),
      ...[['augmentation', 'Show sequence context windows', "jexl:get(feature,'type')!='training_sequence_window' && get(feature,'type')!='rfam_training_window'"],
        ['reference', 'Show reference-region annotations', "jexl:get(feature,'type')!='region'"],
        ['prediction', 'Show non-primary predictions', 'jexl:' + PRIMARY_FILTER],
        ['endpoint', 'Show non-primary sites', 'jexl:' + PRIMARY_FILTER]]
        .filter(([trackKind]) => trackKind === kind).map(([, label, exclude]) => ({
          label, type: 'checkbox', checked: !filters.includes(exclude),
          onClick: () => display.setJexlFilters(filters.includes(exclude)
            ? display.activeFilters().filter(filter => filter !== exclude)
            : [...display.activeFilters(), exclude]),
        })),
      { label: 'Strand', subMenu: ['All strands', '+ strand', '− strand'].map((label, index) => ({
        label, type: 'radio', checked: index ? filters.includes(strandFilters[index - 1]) :
          !strandFilters.some(filter => filters.includes(filter)),
        onClick: () => display.setJexlFilters([
          ...display.activeFilters().filter(filter => !strandFilters.includes(filter)),
          ...(index ? [strandFilters[index - 1]] : []),
        ]),
      })) },
    ] };
    return item;
  });
}

const SCIENTIFIC_KINDS = ['reference', 'endpoint', 'prediction', 'augmentation'];
const FEATURE_TITLES = {
  terminator_endpoint: 'Transcript 3′ end', RNA_3prime_end: 'Transcript 3′ end',
  predicted_terminator_region: 'Predicted terminator', augmented_terminator_span: 'Putative terminator (OTU-derived)',
  rfam_training_span: 'Putative terminator (Rfam-derived)', training_sequence_window: 'Sequence context window',
  rfam_training_window: 'Sequence context window',
};

function annotationName(feature) {
  return feature.name || feature.gene || feature.locus_tag || feature.protein_id;
}

function annotationDetails(feature) {
  const { uniqueId, refName, start, end, strand, type, phase, transl_table } = feature;
  const children = feature.subfeatures || [];
  const proteins = children.filter(child => child.type === 'CDS');
  const protein = proteins.length === 1 ? proteins[0] : {};
  const details = { uniqueId, refName, start, end, strand, type, phase, transl_table,
    __jbrowsefmt: { name: null, type: null, phase: null, transl_table: null },
  };
  const name = annotationName(feature);
  if (name) details.name = name;
  const fields = {
    'Gene product': feature.product || protein.product,
    'Locus tag': feature.locus_tag !== name ? feature.locus_tag : null,
    'Protein accession': (feature.protein_id || protein.protein_id) !== name ? feature.protein_id || protein.protein_id : null,
  };
  for (const [label, value] of Object.entries(fields)) {
    if (value && !['NA', 'N/A', '.', '-'].includes(String(value).trim())) details[label] = value;
  }
  if (feature.pseudo === true || feature.pseudo === 'true' || type === 'pseudogene') details['Annotation status'] = 'Pseudogene';
  else if (feature.partial === true || feature.partial === 'true' || /^(?:01|10|11)$/.test(feature.partial)) details['Annotation status'] = 'Partial';
  if (children.length) details.subfeatures = children.map(annotationDetails);
  return details;
}

// The native sequence controls receive the original coordinates; source data stays intact.
export function scientificFeatureDetails(feature, kind, study) {
  if (kind === 'reference') return annotationDetails(feature);
  const { uniqueId, refName, start, end, strand, associated_gene_or_locus: gene } = feature;
  const details = { uniqueId, refName, start, end, strand,
    type: FEATURE_TITLES[feature.type] || ({ endpoint: 'Transcript 3′ end', prediction: 'Predicted terminator', augmentation: 'Putative terminator' })[kind] };
  details.__jbrowsefmt = { type: null };
  if (kind === 'endpoint' && feature.bted_cds_distance != null) {
    details['Distance downstream of CDS (nt)'] = feature.bted_cds_distance;
  }
  if (kind === 'endpoint' && Array.isArray(feature.support)) {
    details['Supporting studies'] = feature.support.length;
    details['Sequencing methods'] = [...new Set(feature.support.flatMap(s => s.methods))].join(', ');
  } else if (kind === 'endpoint' && study) details.Publication = study.match(/PMID \d+/)?.[0] || study;
  if (gene && !['NA', 'N/A', '-', '.'].includes(String(gene).trim())) details.Gene = gene;
  if (kind === 'prediction') {
    if (feature.score != null) details['Prediction score'] = feature.score;
    if (feature.estimated_false_positives_per_kb != null) {
      details['Estimated false positives per kb'] = feature.estimated_false_positives_per_kb;
    }
  }
  if (kind === 'augmentation') {
    const rfam = /^(RF\d+)-(.+)$/.exec(feature.rfam_source || '');
    const accession = feature.rfam_acc || rfam?.[1];
    const family = feature.rfam_name || rfam?.[2];
    if (accession) details['Rfam accession'] = accession;
    if (family) details['Rfam family'] = family;
    if (feature.reference_validation === 'exact_sequence') details['Reference match'] = 'Exact sequence match';
  }
  return details;
}

export function annotationFeatureLabel(feature) {
  // Match JBrowse's default name label; annotation identifiers remain in details.
  return feature.get('name') || feature.get('id');
}

export function annotationFeatureTooltip(feature) {
  const name = annotationFeatureLabel(feature);
  const locus = feature.get('locus_tag');
  return [name, locus !== name ? locus : null, feature.get('product')].filter(Boolean).join(' · ');
}

export function scientificFeatureLabel(feature) {
  const strand = feature.get('strand');
  const start = Number(feature.get('start')) + 1, end = Number(feature.get('end'));
  const position = start === end ? start.toLocaleString('en-US') :
    `${start.toLocaleString('en-US')}–${end.toLocaleString('en-US')}`;
  return `${FEATURE_TITLES[feature.get('type')] || 'Region'} · ${feature.get('refName')}:${position} (${strand === 1 || strand === '+' ? '+' : strand === -1 || strand === '-' ? '−' : '?'})`;
}

export function compactTrackActions(items, hasDownload) {
  return items.flatMap(item => item.label !== 'Track actions' ? [item] :
    hasDownload ? [] : (item.subMenu || []).filter(child => child.label === 'Save track data')
      .map(child => ({ ...child, label: 'Export visible track data' })));
}

// Keep direct HF reads first; use the registered same-origin copy only after a
// network/CORS failure. Runs in both JBrowse's page and adapter workers.
const nativeFetch = globalThis.fetch.bind(globalThis);
const backupAssets = new Set();
let releaseManifest;
const batterManifests = new Map();
const conditionManifests = new Map();
const publicGemFile = /^https:\/\/huggingface\.co\/datasets\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/resolve\/([a-f0-9]{40})\/gem\/\d{5}-\d{5}\/(OTU-\d+)\/(?:reference|annotations|predictions|putative-terminators)\/([A-Za-z0-9.-]+)$/;
const publicExperimentFile = /^https:\/\/huggingface\.co\/datasets\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/resolve\/[a-f0-9]{40}\/experimental\/(?:original-assemblies\/)?GC[AF]_\d+\.\d+\/(?:reference|annotations|predictions|studies)\/[A-Za-z0-9_./-]+$/;
const publicGtdbFile = /^https:\/\/huggingface\.co\/datasets\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/resolve\/[a-f0-9]{40}\/gtdb\/GC[AF]_\d{4}\/GC[AF]_\d+\.\d+\/(?:reference|annotations|predictions)\/[A-Za-z0-9_.-]+$/;

async function fetchRegisteredBtedAsset(input, init = {}) {
  const url = input instanceof Request ? input.url : String(input);
  const method = init.method || (input instanceof Request ? input.method : 'GET');
  const gem = publicGemFile.exec(url);
  const experiment = publicExperimentFile.test(url);
  const condition = /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/[0-9a-f]{40}\/v0\.5\.0\/(genomes\/experimental-only\/(GCF_\d+\.\d+)\/studies\/PMID_\d+\/sources\/(BATTER_[A-Za-z0-9_]+)\/conditions\/[A-Za-z0-9_-]+\/mean3\/signal\.(?:plus|minus)\.bw)$/.exec(url);
  const match = condition || /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/[0-9a-f]{40}\/v0\.[34]\.0\/(.+)$/.exec(url)
    || /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/[0-9a-f]{40}\/v0\.5\.0\/(genomes\/experimental-only\/[A-Za-z0-9_.-]+\/studies\/PMID_\d+\/sources\/BATTER_[A-Za-z0-9_]+\/samples\/GSM\d+\/signal\.(?:plus|minus)\.bw)$/.exec(url)
    || /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/[0-9a-f]{40}\/v0\.5\.0\/(genomes\/experimental-only\/GCF_\d+\.\d+\/predictions\/BATTER-TPE-\d{8}\/prediction\.(?:bed|gff3\.gz(?:\.tbi)?))$/.exec(url)
    || /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/[0-9a-f]{40}\/v0\.5\.0\/(genomes\/experimental-only\/GCF_000005845\.2\/reference\/reference\.fna(?:\.fai)?)$/.exec(url);
  const batter = /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/([0-9a-f]{40})\/v0\.5\.0\/genomes\/batter-(\d{3})\/([A-Za-z0-9_.-]+)\/(?:reference|training|predictions|annotations\/batter)\/([^/]+)$/.exec(url)
    || /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/([0-9a-f]{40})\/v0\.5\.0\/batter\/batches\/(\d{3})\/genomes\/([A-Za-z0-9_.-]+)\/([^/]+)$/.exec(url);
  const recovered = /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/([0-9a-f]{40})\/v0\.5\.1\/annotation-recovery\/2026-10-14\/genomes\/([A-Za-z0-9_.-]+)\/(genes\.gff3)$/.exec(url)
    || /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/([0-9a-f]{40})\/v0\.5\.0\/genomes\/batter-\d{3}\/([A-Za-z0-9_.-]+)\/annotations\/(?:recovered\/genes\.gff3|genes\.gff3(?:\.gz(?:\.tbi)?)?)$/.exec(url);
  if (!['GET', 'HEAD'].includes(method)) return nativeFetch(input, init);
  // New DOI/source layouts need the same HF request policy without claiming a
  // legacy fallback registration. Range, abort and caller cache options survive.
  if (!match && !batter && !recovered && !gem && !experiment) return nativeFetch(input,
    publicGtdbFile.test(url) || /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/[0-9a-f]{40}\/v0\.[345]\.0\//.test(url)
      ? { ...init, credentials: 'omit', referrerPolicy: 'no-referrer' } : init);
  const signal = init.signal || (input instanceof Request ? input.signal : undefined);
  let originalError;
  if (!backupAssets.has(url)) {
    try {
      const response = await nativeFetch(input, { ...init, cache: init.cache === 'no-store' || (input instanceof Request && input.cache === 'no-store') ? 'no-store' : 'force-cache', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (response.ok || !([403, 408, 429].includes(response.status) || response.status >= 500)) return response;
      originalError = new Error(`Data origin returned HTTP ${response.status}.`);
    } catch (error) {
      if (signal?.aborted || !(error instanceof TypeError)) throw error;
      originalError = error;
    }
  }
  try {
    if (batter || recovered || gem) {
      const genome = gem ? gem[2] : batter ? batter[3] : recovered[2];
      const key = gem ? `gem/${gem[1]}/${genome}` : batter ? `${batter[1]}/${genome}` : `annotation/${recovered[1]}/${genome}`;
      if (!batterManifests.has(key)) {
        const query = batter ? `?revision=${batter[1]}` : '';
        const path = gem ? `/api/collections/gem/${genome}` : `/api/batter/${encodeURIComponent(genome)}${query}`;
        const promise = nativeFetch(globalThis.location.origin + path, { signal, cache: 'no-cache' }).then(response => {
          if (!response.ok) throw new Error('Putative terminator metadata unavailable.');
          return response.json();
        });
        batterManifests.set(key, promise);
        promise.catch(() => batterManifests.delete(key));
      }
      const metadata = await batterManifests.get(key);
      const file = gem ? gem[3].replace(/^putative\./, 'augmentation.') : batter ? batter[4] : url.slice(url.lastIndexOf('/') + 1);
      const asset = metadata.browser_files?.[file];
      const versionMatched = gem ? metadata.otu_id === genome && /^[0-9a-f]{40}$/.test(metadata.revision)
        && /^[0-9a-f]{64}$/.test(asset?.sha256 || '') && /^[A-Za-z0-9_.-]+$/.test(metadata.genome_id)
        && asset.fallback_url === `/api/batter/${encodeURIComponent(metadata.genome_id)}/files/${file}?revision=${metadata.revision}`
        : batter ? metadata.revision === batter[1] && metadata.batch === batter[2]
        : metadata.annotation?.annotation_revision === recovered[1];
      if (!versionMatched || asset?.url !== url ||
          !asset.fallback_url?.startsWith(`/api/batter/${encodeURIComponent(gem ? metadata.genome_id : genome)}/files/`)) throw new Error('No matching augmentation backup.');
      const backupRequest = new Request(new URL(asset.fallback_url, `${globalThis.location.origin}/`), input instanceof Request ? input : init);
      const response = await nativeFetch(backupRequest, init);
      if (!response.ok || response.headers.get('x-bted-sha256') !== asset.sha256 || response.headers.get('x-bted-revision') !== metadata.revision) throw new Error('Putative terminator backup mismatched.');
      backupAssets.add(url);
      return response;
    }
    let asset;
    if (condition) {
      const sourceId = condition[3];
      if (!conditionManifests.has(sourceId)) {
        const promise = nativeFetch(`${globalThis.location.origin}/api/sources/${sourceId}`, { signal, cache: 'no-cache' }).then(response => {
          if (!response.ok) throw new Error('Signal metadata unavailable.');
          return response.json();
        });
        conditionManifests.set(sourceId, promise);
        promise.catch(() => conditionManifests.delete(sourceId));
      }
      const payload = await conditionManifests.get(sourceId);
      const entry = payload.source?.assets?.find(a => a.logical_path === condition[1] && a.asset_kind === 'bigwig');
      if (payload.release?.release_version !== 'v0.4.0' || payload.source?.assembly_accession !== condition[2]
          || payload.source?.source_id !== sourceId || !/^[0-9a-f]{64}$/.test(entry?.sha256 || '')) throw new Error('Signal metadata mismatched.');
      asset = { url: entry.origin_url, sha256: entry.sha256, fallback_url: `/api/assets/${entry.asset_key}` };
    } else {
      releaseManifest ||= nativeFetch(`${globalThis.location.origin}/assets/data-release.json`, { cache: 'no-cache' }).then(response => {
        if (!response.ok) throw new Error('Data manifest unavailable.');
        return response.json();
      });
      const manifest = await releaseManifest;
      if (manifest.releaseVersion !== 'v0.4.0') throw new Error('Data manifest mismatched.');
      // Logical keys stay stable even when a file moves to the public PMID layout.
      asset = experiment ? Object.values(manifest.assets || {}).find(entry => entry.url === url)
        : manifest.assets?.[decodeURIComponent(match[1])];
    }
    if (asset?.url !== url ||
        !/^\/api\/assets\/v0\.4\.0--[0-9a-f]{64}$/.test(asset.fallback_url || '')) throw originalError || new Error('No matching backup asset.');
    const backupRequest = new Request(new URL(asset.fallback_url, `${globalThis.location.origin}/`), input instanceof Request ? input : init);
    const response = await nativeFetch(backupRequest, init);
    if (!response.ok || response.headers.get('x-bted-sha256') !== asset.sha256) throw new Error('Backup asset unavailable or mismatched.');
    backupAssets.add(url);
    return response;
  } catch (error) {
    if (signal?.aborted) throw error;
    throw originalError || error;
  }
}
// Version-pinned data can be reused across iframe loads and adapter workers.
// Cache Storage cannot store 206 directly: the internal entry is 200, and the
// original status and Range headers are restored when that exact slice is read.
const ASSET_CACHE = 'bted-genome-slices-v1';
const MAX_CACHED_SLICE = 512 * 1024;
const MAX_CACHED_SLICES = 128;
function immutableGenomeUrl(value) {
  if (publicGemFile.test(value) || publicExperimentFile.test(value) || publicGtdbFile.test(value)) return true;
  if (/^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/[0-9a-f]{40}\/v0\.[345]\.0\//.test(value)) return true;
  if (/^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/[0-9a-f]{40}\/v0\.5\.1\/annotation-recovery\/2026-10-14\/genomes\/[A-Za-z0-9_.-]+\/genes\.gff3$/.test(value)) return true;
  try {
    const url = new URL(value, globalThis.location.origin);
    return url.origin === globalThis.location.origin &&
      (/^\/api\/assets\/v0\.4\.0--[0-9a-f]{64}$/.test(url.pathname) ||
       /^\/api\/batter\/[A-Za-z0-9_.-]+\/files\/[^/]+$/.test(url.pathname) &&
       /^[0-9a-f]{40}$/.test(url.searchParams.get('revision') || ''));
  } catch { return false; }
}
export async function fetchBtedAsset(input, init = {}) {
  const url = input instanceof Request ? input.url : String(input);
  const method = init.method || (input instanceof Request ? input.method : 'GET');
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  new Headers(init.headers).forEach((value, name) => headers.set(name, value));
  const signal = init.signal || (input instanceof Request ? input.signal : undefined);
  const eligible = method === 'GET' && init.cache !== 'no-store' &&
    !(input instanceof Request && input.cache === 'no-store') &&
    immutableGenomeUrl(url) &&
    !['authorization', 'if-range', 'if-none-match', 'if-modified-since'].some(name => headers.has(name));
  let cache;
  let key;
  if (eligible && globalThis.caches) {
    signal?.throwIfAborted();
    try {
      cache = await globalThis.caches.open(ASSET_CACHE);
      key = new URL(globalThis.location.origin);
      key.pathname = '/__bted-genome-cache__';
      key.searchParams.set('asset', url);
      key.searchParams.set('range', headers.get('range') || '');
      const stored = await cache.match(key.href);
      signal?.throwIfAborted();
      if (stored) {
        const restoredHeaders = new Headers(stored.headers);
        const status = Number(restoredHeaders.get('x-bted-cached-status'));
        restoredHeaders.delete('x-bted-cached-status');
        return new Response(stored.body, { status, headers: restoredHeaders });
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      cache = undefined; // Private mode/quota failures must not block browsing.
    }
  }
  const response = await fetchRegisteredBtedAsset(input, init);
  const size = Number(response.headers.get('content-length'));
  if (cache && [200, 206].includes(response.status) && size > 0 && size <= MAX_CACHED_SLICE) {
    try {
      const bytes = await response.clone().arrayBuffer();
      signal?.throwIfAborted();
      if (bytes.byteLength === size && bytes.byteLength <= MAX_CACHED_SLICE) {
        const storedHeaders = new Headers(response.headers);
        storedHeaders.set('x-bted-cached-status', String(response.status));
        storedHeaders.delete('vary'); // Exact URL and range are encoded in the key.
        await cache.put(key.href, new Response(bytes, { headers: storedHeaders }));
        const keys = await cache.keys();
        for (const old of keys.slice(0, Math.max(0, keys.length - MAX_CACHED_SLICES))) await cache.delete(old);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return response;
}
if (/^https?:\/\//.test(globalThis.location?.origin || '')) globalThis.fetch = fetchBtedAsset;

function signalValue(feature) {
  const raw = feature.get('summary') ? feature.get('maxScore') : feature.get('score');
  const number = Number(raw);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
}

function signalBar(feature, region, bpPerPx) {
  const start = Number(feature.get('start'));
  const end = Number(feature.get('end'));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
  const left = (region.reversed ? region.end - end : start - region.start) / bpPerPx;
  const right = (region.reversed ? region.end - start : end - region.start) / bpPerPx;
  return { left, right: Math.max(left + 1, right) };
}

function signalHit(features, region, bpPerPx, source, x) {
  let hit, highest = 0;
  for (const feature of features) {
    if (feature.get('source') !== source) continue;
    const bar = signalBar(feature, region, bpPerPx);
    if (!bar || x < bar.left || x >= bar.right) continue;
    // At low zoom, overlapping minimum-width bars show the tallest signal.
    const value = signalValue(feature);
    if (value > highest) {
      hit = feature;
      highest = value;
    }
  }
  return hit;
}

// JBrowse 4.3's multi-wiggle tooltip prints both bounds verbatim. Only the
// tooltip uses 1-based inclusive coordinates; selection keeps the BigWig feature.
function signalTooltip(feature) {
  if (!feature) return undefined;
  return { get: key => key === 'start' ? Number(feature.get('start')) + 1 : feature.get(key) };
}

export function paintMirroredSignal(ctx, features, region, bpPerPx, width, height = MIRROR_HEIGHT, scaleMax, scaleType = 'linear') {
  const baseline = height / 2;
  const observed = [...features].filter((feature) => ['plus', 'minus'].includes(feature.get('source')));
  if (!Number.isFinite(scaleMax) || scaleMax <= 0) throw new Error('Visible-window signal scale is unavailable');
  const maximum = scaleMax;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#f8fbfa';
  ctx.fillRect(0, 0, width, baseline);
  ctx.fillStyle = '#fff8fa';
  ctx.fillRect(0, baseline, width, baseline);
  ctx.strokeStyle = '#82919b';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, baseline + 0.5);
  ctx.lineTo(width, baseline + 0.5);
  ctx.stroke();
  for (const feature of observed) {
    const source = feature.get('source');
    const bar = signalBar(feature, region, bpPerPx);
    if (!bar || bar.right <= 0 || bar.left >= width) continue;
    const value = signalValue(feature);
    const fraction = scaleType === 'log' ? Math.log1p(value) / Math.log1p(maximum) : value / maximum;
    const magnitude = Math.min(1, fraction) * (baseline - 14);
    if (!magnitude) continue;
    ctx.fillStyle = source === 'plus' ? PLUS : MINUS;
    ctx.fillRect(bar.left, source === 'plus' ? baseline - magnitude : baseline + 1, bar.right - bar.left, magnitude);
  }
  return maximum;
}

export function strandColor(feature) {
  const value = feature?.get?.('strand');
  if (value === '+' || value === 1 || value === '1') return PLUS;
  if (value === '-' || value === -1 || value === '-1') return MINUS;
  return UNKNOWN;
}

export function augmentationColor(feature) {
  const attributes = feature?.get?.('attributes') || {};
  const value = attributes.dataset_class;
  const dataset = Array.isArray(value) ? value[0] : value;
  if (['training_sequence_window', 'rfam_training_window'].includes(feature?.get?.('type'))) return dataset === 'rfam_training_window' ? '#ddd6fe' : '#bfdbfe';
  return strandColor(feature);
}

export function isBtedScientificFeature(feature) {
  const source = feature.get('source') || '';
  const type = feature.get('type');
  if (type === 'predicted_terminator_region' && /^RNIE(?:,|%2C)batter$/i.test(source)) return true;
  if (type === 'RNA_3prime_end' && /^(?:R\d{2}|N\d{2})_/.test(source)) return true;
  return /^(?:BATTER|BTED)(?:[_-]|$)/.test(source) &&
    ['terminator_endpoint', 'RNA_3prime_end', 'augmented_terminator_span', 'rfam_training_span',
      'predicted_terminator_region', 'training_sequence_window', 'rfam_training_window'].includes(type);
}

// Predictions contain intervals, not independently resolved single-base 3′ end sites.
export function predictionTooltip(feature) {
  const strand = feature.get('strand');
  const plus = strand === 1 || strand === '+';
  const minus = strand === -1 || strand === '-';
  const start = feature.get('start') + 1, end = feature.get('end');
  const format = coordinate => Number(coordinate).toLocaleString('en-US');
  return `${feature.get('refName')}:${format(start)}–${format(end)} (${plus ? '+' : minus ? '−' : '?'}) · ${format(end - start + 1)} bp` +
    (plus || minus ? ` · 3′ boundary: ${format(plus ? end : start)}` : '') +
    ` · Score: ${feature.get('score') ?? 'Unavailable'}`;
}

// Native Box layout reserves space for a 7 px direction marker and provides hit detection.
export function drawBtedScientificFeature({ ctx, feature, featureLayout: box, reversed, canvasWidth }) {
  const type = feature.get('type');
  const directionalRegion = ['augmented_terminator_span', 'rfam_training_span', 'predicted_terminator_region'].includes(type);
  const color = type === 'terminator_endpoint' || type === 'RNA_3prime_end' || directionalRegion ? strandColor(feature) : augmentationColor(feature);
  const strand = feature.get('strand');
  const direction = (strand === 1 || strand === '+' ? 1 : strand === -1 || strand === '-' ? -1 : 0) * (reversed ? -1 : 1);
  const left = box.x, right = left + box.width;
  if (right + 7 < 0 || left - 7 > canvasWidth) return;
  const height = box.height, top = box.y, mid = top + height / 2;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.25;
  if (type === 'training_sequence_window' || type === 'rfam_training_window') {
    ctx.fillRect(left, top + height * 0.2, box.width, height * 0.6);
    return;
  }
  const endpoint = type === 'terminator_endpoint' || type === 'RNA_3prime_end';
  // Single-base endpoints anchor at the base center; interval arrows anchor at the 3′ boundary.
  const anchor = endpoint ? left + box.width / 2 : direction > 0 ? right : left;
  const drawMarker = (x, y) => {
    const category = feature.get('bted_primary_class');
    if (category === 'non-primary' || category === 'unclassified') {
      ctx.stroke();
      if (category === 'unclassified') ctx.fillRect(x - 1, y - 1, 2, 2);
    } else ctx.fill();
  };
  if (direction) {
    if (endpoint) {
      const poleHeight = Math.min(12, height - 2);
      const flagTop = mid - poleHeight / 2, flagBottom = flagTop + poleHeight / 2;
      const flagMid = flagTop + poleHeight / 4;
      ctx.beginPath();
      ctx.moveTo(anchor, flagTop);
      ctx.lineTo(anchor + direction * 6, flagTop);
      ctx.lineTo(anchor + direction * 4, flagMid);
      ctx.lineTo(anchor + direction * 6, flagBottom);
      ctx.lineTo(anchor, flagBottom);
      ctx.closePath();
      drawMarker(anchor + direction * 2.25, flagMid);
      ctx.strokeStyle = '#1f2937';
      ctx.beginPath();
      ctx.moveTo(anchor, flagTop);
      ctx.lineTo(anchor, flagTop + poleHeight);
      ctx.stroke();
    } else {
      // The interval bar shows the span; its outward arrowhead marks the 3′ boundary.
      ctx.fillRect(left, mid - 1.5, box.width, 3);
      ctx.beginPath();
      ctx.moveTo(anchor, mid - 4);
      ctx.lineTo(anchor + direction * 6, mid);
      ctx.lineTo(anchor, mid + 4);
      ctx.closePath();
      drawMarker(anchor + direction * 2, mid);
    }
    // JBrowse builds hit bounds after draw(); include the full interval and the flag on either strand.
    const hitLeft = Math.min(endpoint ? anchor : left, anchor + direction * 6) - 1;
    const hitRight = Math.max(endpoint ? anchor : right, anchor + direction * 6) + 1;
    box.x = hitLeft;
    box.totalLayoutWidth = hitRight - hitLeft;
  } else if (endpoint) {
    ctx.beginPath();
    ctx.moveTo(anchor, top);
    ctx.lineTo(anchor, top + height);
    ctx.stroke();
  } else {
    // With no strand, no 3′ boundary can be chosen: preserve the interval as a neutral bar.
    const barHeight = Math.max(3, Math.min(6, height * 0.55));
    ctx.fillRect(left, mid - barHeight / 2, box.width, barHeight);
  }
}

// Counts describe published records across the entire contig, not the viewport or signal coverage.
export function experimentalContigCoverage(tracks, assemblyName, refName) {
  const endpoints = tracks.filter(track => track.assemblyNames?.includes(assemblyName) &&
    track.metadata?.btedAbout?.kind === 'endpoint' && !track.metadata.btedCombined);
  if (!endpoints.length) return { status: 'unavailable', count: null };
  let count = 0;
  for (const track of endpoints) {
    const counts = track.metadata.btedContigCounts;
    if (!counts || Object.values(counts).some(n => !Number.isSafeInteger(n) || n < 0)) {
      return { status: 'unknown', count: null };
    }
    count += counts[refName] || 0;
  }
  return { status: count ? 'covered' : 'empty', count };
}

export function endpointTrackCount(track, refName) {
  if (track?.metadata?.btedAbout?.kind !== 'endpoint') return null;
  const coverage = experimentalContigCoverage([track], track.assemblyNames?.[0], refName);
  return { status: coverage.status, count: coverage.count,
    text: coverage.count === null ? 'Count unavailable' : `${coverage.count.toLocaleString('en-US')} ${coverage.count === 1 ? 'record' : 'records'}`,
    title: coverage.count === null ? 'Count unavailable' :
      `${refName} · ${coverage.count.toLocaleString('en-US')} ${coverage.count === 1 ? 'record' : 'records'} · Whole contig, both strands` };
}

export function totalLabel(total) {
  return 'Total ' + (total?.toLocaleString('en-US') ?? '—');
}

export function scientificTrackCount(track, refName, activeFilters) {
  const kind = track?.metadata?.btedAbout?.kind;
  if (kind === 'endpoint' || (kind === 'prediction' && track.adapter?.type === 'BTEDPrimaryEndpointAdapter')) {
    if (track.metadata.btedUncovered?.includes(refName)) {
      return { kind, status: 'unknown', text: 'Not covered', title: 'This contig was not included in the prediction run.' };
    }
    const count = track.metadata.btedContigCounts?.[refName];
    const summary = kind === 'endpoint' ? { ...endpointTrackCount(track, refName), kind }
      : { kind, count, status: count == null ? 'unknown' : count ? 'covered' : 'empty', title: 'Predicted terminators · Whole contig, both strands' };
    if (track.adapter?.type === 'BTEDPrimaryEndpointAdapter') {
      const filters = activeFilters ?? (track.displays || []).flatMap(display => display.jexlFilters || []);
      const primary = filters.some(filter => filter.replace(/^jexl:/, '') === PRIMARY_FILTER);
      summary.filterLabel = primary ? 'Primary' : kind === 'prediction' ? 'All predictions' : 'All transcript 3′ ends';
      summary.text = totalLabel(summary.count);
      const definition = kind === 'prediction' ? 'Primary: the predicted 3′ boundary is 1–128 nt downstream of a CDS on the same strand.' : PRIMARY_DEFINITION;
      summary.title = `${primary ? definition + ' Non-primary sites are hidden; unclassified records remain visible.' : 'Primary and non-primary sites are included.'} ${summary.title}. Total includes hidden records.`;
    }
    return summary;
  }
  if (!['augmentation', 'prediction'].includes(kind)) return null;
  const counts = track.metadata.btedContigCounts;
  const count = counts && Object.values(counts).every(n => Number.isSafeInteger(n) && n >= 0)
    ? counts[refName] ?? null : null;
  const detail = track.metadata.btedContigBreakdown?.[refName];
  const breakdown = kind === 'augmentation' && detail
    ? ` · OTU: ${detail.otu.toLocaleString('en-US')}; Rfam: ${detail.rfam.toLocaleString('en-US')}` : '';
  const unit = `${kind === 'prediction' ? 'predicted' : 'putative'} terminator${count === 1 ? '' : 's'}`;
  return { kind, status: count === null ? 'unknown' : count ? 'covered' : 'empty',
    text: count === null ? 'Count unavailable' : `${count.toLocaleString('en-US')} ${unit}`,
    title: count === null ? 'Count unavailable' :
      `${refName} · ${count.toLocaleString('en-US')} ${unit} · Whole contig, both strands${breakdown}` };
}

function value(input) {
  if (input === undefined || input === null) return '';
  return String(input).trim();
}

function safeLink(input) {
  const text = value(input);
  if (!text) return '';
  try {
    const url = new URL(text, window.location.href);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

export function downloadUrl(raw) {
  const url = safeLink(raw);
  if (!url) return '';
  const parsed = new URL(url);
  if (parsed.origin === window.location.origin) return url;
  if (publicGemFile.test(url) || publicExperimentFile.test(url) || publicGtdbFile.test(url)) return url;
  if (parsed.hostname === 'huggingface.co' &&
      /^\/datasets\/liurulong\/terminator\/resolve\/[0-9a-f]{40}\/(?:v0\.[34]\.0\/|v0\.5\.0\/(?:genomes\/(?:batter-\d{3}|experimental-only)\/[A-Za-z0-9_.-]+\/(?:reference|training|predictions|annotations|studies)\/|GTDB-TES-predictions\/genomes\/\d{4}\/GC[AF]_\d+\.\d+\/(?:reference|predictions|annotations)\/))/.test(parsed.pathname)) return url;
  return '';
}

function metadataFor(config, readConfObject, getConf) {
  try {
    const plain = readConfObject(config);
    if (plain?.metadata?.btedAbout) return plain.metadata.btedAbout;
  } catch { /* Configuration models and plain objects use different readers. */ }
  try {
    const metadata = getConf(config, 'metadata');
    if (metadata?.btedAbout) return metadata.btedAbout;
  } catch { /* Keep the original About for unrelated tracks. */ }
  return null;
}

export function visibleGff3(text, region) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (line === '##FASTA') break;
    if (!line || line.startsWith('#')) continue;
    const fields = line.split('\t');
    if (fields.length !== 9) throw new Error('The source GFF3 has a malformed feature row.');
    const start = Number(fields[3]);
    const end = Number(fields[4]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) throw new Error('The source GFF3 has an invalid coordinate.');
    if (fields[0] === region.ref && start <= region.end && end >= region.start) rows.push(line);
  }
  return `##gff-version 3\n##sequence-region ${region.ref} ${region.start} ${region.end}\n${rows.join('\n')}${rows.length ? '\n' : ''}`;
}

function configId(track) {
  return typeof track?.configuration === 'string'
    ? track.configuration : track?.configuration?.trackId || track?.trackId || '';
}

export function sharedView(view, allowed) {
  if (!view || !Number.isFinite(view.width) || view.width <= 0 ||
      !Number.isFinite(view.bpPerPx) || view.bpPerPx <= 0 || view.displayedRegions?.length !== 1) {
    throw new Error('Open one reference sequence before sharing this view.');
  }
  const left = view.pxToBp(0);
  const center = view.pxToBp(view.width / 2);
  const right = view.pxToBp(view.width);
  if (center.oob || !Number.isSafeInteger(center.coord) || center.coord < 1 ||
      left.refName !== center.refName || right.refName !== center.refName) {
    throw new Error('The current view crosses reference sequences and cannot be shared.');
  }
  const tracks = view.tracks.map((track) => ({
    id: configId(track), height: track.displays?.[0]?.height ?? track.displays?.[0]?.heightPreConfig,
  })).filter((track) => allowed.has(track.id));
  if (tracks.some((track) => !Number.isFinite(track.height) || track.height < 20 || track.height > 1000)) {
    throw new Error('A visible track has an invalid height.');
  }
  return {
    version: 1, ref: center.refName, center: center.coord,
    zoom: view.bpPerPx, reversed: center.reversed === true, tracks,
  };
}

export function validateSharedState(state, allowed) {
  if (!state || state.version !== 1 || typeof state.ref !== 'string' || !state.ref || state.ref.length > 255 ||
      !Number.isSafeInteger(state.center) || state.center < 1 ||
      !Number.isFinite(state.zoom) || state.zoom <= 0 || typeof state.reversed !== 'boolean' ||
      !Array.isArray(state.tracks) || state.tracks.length > allowed.size) {
    throw new Error('The shared browser link is invalid.');
  }
  const seen = new Set();
  for (const track of state.tracks) {
    if (!track || !allowed.has(track.id) || seen.has(track.id) ||
        !Number.isFinite(track.height) || track.height < 20 || track.height > 1000) {
      throw new Error('The shared browser link contains an unavailable track.');
    }
    seen.add(track.id);
  }
  return state;
}

export async function showDefaultLocalReference(view, assembly, assemblyName) {
  const refName = view?.displayedRegions?.[0]?.refName;
  const reference = assembly?.regions?.find((region) => region.refName === refName);
  const start = Number(reference?.start ?? 0);
  const end = Number(reference?.end);
  if (!reference || !Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
      !Number.isFinite(view.width) || view.width <= 0 ||
      !Number.isFinite(view.bpPerPx) || view.bpPerPx <= 0 ||
      !Number.isFinite(view.offsetPx)) {
    throw new Error('The reference sequence is unavailable.');
  }
  const initialSpan = view.bpPerPx * 1000;
  const center = Math.min(end, Math.max(start + 1,
    Math.round(start + (view.offsetPx + 500) * view.bpPerPx)));
  await view.navToLocString(`${refName}:${center}`, assemblyName);
  view.zoomTo(Math.max(0.001, initialSpan / view.width), view.width / 2);
}

export function visibleTrackHeight(blocks, regions) {
  let bottom = 0;
  for (const block of blocks) {
    for (const rect of block.layout?.getRectangles().values() || []) {
      const feature = rect[4];
      if (regions.some(region => region.refName === feature.refName &&
          feature.featureStartBp < region.end && feature.featureEndBp > region.start)) {
        bottom = Math.max(bottom, rect[3]);
      }
    }
  }
  return Math.max(40, Math.min(1000, Math.ceil(bottom) + 8));
}

export function fitTrackMessages(root, views = []) {
  const displays = new Map(views.flatMap(view => (view.tracks || []).map(track =>
    [`trackRenderingContainer-${view.id}-${configId(track)}`, track.displays[0]])));
  for (const track of root.querySelectorAll('[data-testid^="trackRenderingContainer-"]')) {
    const top = track.getBoundingClientRect().top - track.scrollTop;
    const height = Math.max(0, ...Array.from(track.querySelectorAll('.MuiAlert-root'),
      message => message.getBoundingClientRect().bottom - top));
    const minHeight = height ? `${Math.ceil(height) + 4}px` : '';
    if (track.style.minHeight !== minHeight) track.style.minHeight = minHeight;
    const display = displays.get(track.dataset?.testid);
    const overflow = display?.btedAutoHeight && display.height < 1000 ? 'hidden' : '';
    if (track.style.overflowY !== overflow) track.style.overflowY = overflow;
  }
}

export default class BTEDTrackPlugin {
  name = 'BTEDTrackPlugin';
  version = '1.0.0';

  // JBrowse 4.3.0 calls configure() on every installed plugin.
  configure() {}

  install(pluginManager) {
    pluginManager.addAdapterType(() => primaryEndpointAdapterType(pluginManager));
    pluginManager.jexl.addFunction('btedStrandColor', strandColor);
    pluginManager.jexl.addFunction('btedAugmentationColor', augmentationColor);
    pluginManager.jexl.addFunction('btedPredictionTooltip', predictionTooltip);
    pluginManager.jexl.addFunction('btedFeatureLabel', scientificFeatureLabel);
    pluginManager.jexl.addFunction('btedAnnotationLabel', annotationFeatureLabel);
    pluginManager.jexl.addFunction('btedAnnotationTooltip', annotationFeatureTooltip);
    const React = pluginManager.jbrequire('react');
    const { readConfObject, getConf, ConfigurationSchema } = pluginManager.jbrequire('@jbrowse/core/configuration');
    const { getContainingTrack, getContainingView, getSession, getRpcSessionId, fetchAndMaybeUnzipText } = pluginManager.jbrequire('@jbrowse/core/util');
    const { Dialog } = pluginManager.jbrequire('@jbrowse/core/ui');
    const FeatureRendererType = pluginManager.jbrequire('@jbrowse/core/pluggableElementTypes/renderers/FeatureRendererType').default;
    const h = React.createElement;

    pluginManager.addGlyphType(() => {
      const { GlyphType } = pluginManager.jbrequire('@jbrowse/core/pluggableElementTypes');
      return new GlyphType({ name: 'BTEDScientificGlyph', priority: 100,
        match: isBtedScientificFeature, draw: drawBtedScientificFeature });
    });

    function isMirrored(display) {
      try {
        return getConf(getContainingTrack(display), 'metadata')?.btedMirroredSignal === true;
      } catch {
        return false;
      }
    }

    let TrackMessage;
    function trackMessageComponent() {
      if (!TrackMessage) {
        const { observer } = pluginManager.jbrequire('mobx-react');
        const { Alert } = pluginManager.jbrequire('@mui/material');
        TrackMessage = observer(function TrackMessage({ model }) {
          const error = model.error || Array.from(model.blockState.values()).find(block => block.error)?.error;
          const tooLarge = model.regionTooLarge;
          return h('div', { style: { paddingTop: model.prefersOffset ? 0 : 30 } }, h(Alert, {
            severity: error ? 'error' : tooLarge ? 'warning' : 'info',
            action: error || tooLarge ? h('button', { type: 'button', className: 'bted-track-message-action', onClick: () => {
              if (!error) model.setFeatureDensityStatsLimit(model.featureDensityStats);
              model.reload();
            } }, error ? 'Retry' : 'Force load') : undefined,
          }, error ? String(error) : tooLarge ?
            [model.regionTooLargeReason, 'Zoom in to see features or force load (may be slow)'].filter(Boolean).join('. ') :
            'Zoom in to see sequence'));
        });
      }
      return TrackMessage;
    }

    function MirroredRendering({ pixelData, width, height, features, regions, bpPerPx, displayModel }) {
      const canvasRef = React.useRef(null);
      React.useEffect(() => {
        const ctx = canvasRef.current?.getContext('2d');
        if (!ctx || !pixelData) return;
        const image = ctx.createImageData(width, height);
        image.data.set(pixelData);
        ctx.putImageData(image, 0, 0);
      }, [pixelData, width, height]);
      function hit(event) {
        const rect = canvasRef.current?.getBoundingClientRect();
        const region = regions?.[0];
        if (!rect?.width || !region || !features?.values) return undefined;
        const source = event.clientY - rect.top < rect.height / 2 ? 'plus' : 'minus';
        const x = (event.clientX - rect.left) * width / rect.width;
        return signalHit(features.values(), region, bpPerPx, source, x);
      }
      return h('canvas', {
        ref: canvasRef, width, height, 'aria-label': 'Experimental signal: plus strand above, minus strand below',
        style: { display: 'block', width: '100%', height },
        onMouseMove: (event) => displayModel?.setFeatureUnderMouse?.(signalTooltip(hit(event))),
        onMouseLeave: () => displayModel?.setFeatureUnderMouse?.(undefined),
        onClick: (event) => { const feature = hit(event); if (feature) displayModel?.selectFeature?.(feature); },
      });
    }

    class MirroredSignalRenderer extends FeatureRendererType {
      supportsSVG = false;

      async render(args) {
        const features = await this.getFeatures(args);
        const region = args.regions[0];
        const width = Math.max(1, Math.ceil((region.end - region.start) / args.bpPerPx));
        const height = args.height || MIRROR_HEIGHT;
        const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('BTED mirrored signal needs a 2D canvas');
        const scoreMax = args.scaleOpts?.stats?.scoreMax;
        const sharedMax = scoreMax === 0 ? 1 : scoreMax;
        const visibleMax = paintMirroredSignal(ctx, features.values(), region, args.bpPerPx, width, height, sharedMax, args.scaleOpts?.scaleType);
        return { features, width, height, visibleMax, signalScale: args.scaleOpts?.scaleType, pixelData: ctx.getImageData(0, 0, width, height).data };
      }
    }

    pluginManager.addRendererType((pm) => new MirroredSignalRenderer({
      name: MIRROR_RENDERER,
      ReactComponent: MirroredRendering,
      configSchema: ConfigurationSchema(MIRROR_RENDERER, {}, { explicitlyTyped: true }),
      pluginManager: pm,
    }));
    pluginManager.addToExtensionPoint('Core-extendSession', model => model.extend(self => {
      const originalMenu = self.getTrackActionMenuItems;
      return { views: { getTrackActionMenuItems(config, extra) {
        const items = originalMenu(config, extra);
        return isBtedEmbed() && metadataFor(config, readConfObject, getConf) ? compactTrackActions(items,
          Boolean(readConfObject(config)?.metadata?.btedDownloads?.length)) : items;
      } } };
    }));
    pluginManager.addToExtensionPoint('Core-extendPluggableElement', (element) => {
      if (['LinearBasicDisplay', 'LinearReferenceSequenceDisplay', 'MultiLinearWiggleDisplay'].includes(element.name)) {
        element.stateModel = element.stateModel.extend(self => {
          const NativeMessage = self.DisplayMessageComponent;
          return { views: { get DisplayMessageComponent() {
            if (!isBtedEmbed() || !metadataFor(getContainingTrack(self).configuration, readConfObject, getConf)) return NativeMessage;
            const message = self.error || Array.from(self.blockState.values()).some(block => block.error) ||
              self.regionTooLarge || element.name === 'LinearReferenceSequenceDisplay' && getContainingView(self).bpPerPx > 3;
            return message ? trackMessageComponent() : NativeMessage;
          } } };
        });
      }
      if (element.name === 'LinearGenomeView') {
        element.stateModel = element.stateModel.extend(self => {
          const originalMenu = self.menuItems;
          return { views: { menuItems() {
            const items = originalMenu();
            if (!isBtedEmbed()) return items;
            const mirrored = self.tracks.some(track => getConf(track, 'metadata')?.btedMirroredSignal);
            return items.filter(item => item.label !== 'Return to import form' &&
              !(mirrored && item.label === 'Export SVG')).map(item => item.label === 'Show...' ? {
                ...item, subMenu: item.subMenu.filter(child => child.label !== 'Show header'),
              } : item);
          } } };
        });
        return element;
      }
      if (['FeatureTrack', 'MultiQuantitativeTrack', 'ReferenceSequenceTrack'].includes(element.name)) {
        element.stateModel = element.stateModel.extend(self => {
          const originalMenu = self.trackMenuItems;
          return { views: { trackMenuItems() {
            const items = originalMenu();
            if (!isBtedEmbed() || !metadataFor(self.configuration, readConfObject, getConf)) return items;
            return items.filter(item => item.label !== 'Display types' || element.name === 'ReferenceSequenceTrack')
              .map(item => item.label === 'Display types' ? { ...item, label: 'Sequence display' } : item);
          } } };
        });
        return element;
      }
      if (element.name === 'LinearReferenceSequenceDisplay') {
        element.stateModel = element.stateModel.extend(self => {
          const originalMenu = self.trackMenuItems;
          return { views: {
            trackMenuItems() {
              return withDownloadMenu(self, originalMenu());
            },
            get sequenceHeight() {
              const strands = Number(self.showForwardActual) + Number(self.showReverseActual);
              const bases = !isBtedEmbed() || getContainingView(self).bpPerPx <= 1;
              return self.rowHeight * strands * (3 * Number(self.showTranslationActual) + Number(bases));
            },
          }, actions: {
            afterAttach() {
              if (isBtedEmbed()) self.rowHeight = 12;
            },
          } };
        });
        return element;
      }
      if (element.name === 'LinearBasicDisplay') {
        element.stateModel = element.stateModel.extend((self) => {
          const originalMenu = self.trackMenuItems;
          return { views: {
            get btedAutoHeight() {
              return isBtedEmbed() && self.heightPreConfig === undefined &&
                SCIENTIFIC_KINDS.includes(metadataFor(getContainingTrack(self).configuration, readConfObject, getConf)?.kind);
            },
            get height() {
              if (self.heightPreConfig !== undefined) return self.heightPreConfig;
              const kind = metadataFor(getContainingTrack(self).configuration, readConfObject, getConf)?.kind;
              if (!isBtedEmbed() || !SCIENTIFIC_KINDS.includes(kind)) return getConf(self, 'height');
              // Use the native layout for the current genomic window. Manual
              // resizing and shared heights still take precedence.
              return visibleTrackHeight(self.blockState.values(), getContainingView(self).visibleRegions);
            },
            get prefersOffset() {
              return ['endpoint', 'prediction', 'augmentation'].includes(metadataFor(getContainingTrack(self).configuration, readConfObject, getConf)?.kind);
            },
            trackMenuItems() {
            const items = originalMenu();
            const kind = metadataFor(getContainingTrack(self).configuration, readConfObject, getConf)?.kind;
            return withDownloadMenu(self, kind && (isBtedEmbed() || ['endpoint', 'prediction'].includes(kind)) ? compactFeatureMenu(items, self, kind) : items);
          } }, actions: {
            afterAttach() {
              const kind = metadataFor(getContainingTrack(self).configuration, readConfObject, getConf)?.kind;
              // JBrowse copies the configured default into newly opened tracks.
              if (isBtedEmbed() && SCIENTIFIC_KINDS.includes(kind) && self.heightPreConfig === getConf(self, 'height')) {
                self.heightPreConfig = undefined;
              }
            },
          } };
        });
        return element;
      }
      if (element.name !== 'MultiLinearWiggleDisplay') return element;
      const native = { xyplot: 'MultiXYPlotRenderer', multirowxy: 'MultiRowXYPlotRenderer',
        multirowdensity: 'MultiDensityRenderer', multiline: 'MultiLineRenderer', multirowline: 'MultiRowLineRenderer' };
      element.stateModel = element.stateModel.extend((self) => {
        const originalMenu = self.trackMenuItems;
        return { views: {
          get height() {
            return self.heightPreConfig ?? (isBtedEmbed() && isMirrored(self) ? 100 : getConf(self, 'height'));
          },
          get autoscaleType() {
            return isMirrored(self) ? 'local' : self.autoscale ?? getConf(self, 'autoscale');
          },
          get rendererTypeName() {
            return isMirrored(self) ? MIRROR_RENDERER : native[self.rendererTypeNameSimple] || 'MultiXYPlotRenderer';
          },
          trackMenuItems() {
            const items = originalMenu();
            if (!isMirrored(self)) return withDownloadMenu(self, items);
            const hidden = new Set(['Renderer type', 'Edit colors/arrangement...', 'Fill mode', 'Show sidebar']);
            return withDownloadMenu(self, items.filter(item => !hidden.has(item.label)).map(item =>
              item.label === 'Score' ? { ...item, label: 'Signal scale',
                subMenu: item.subMenu.filter(child => ['Autoscale type', 'Scale type'].includes(child.label)).map(child =>
                  child.label === 'Scale type' ? { ...child, subMenu: child.subMenu.map(option => ({
                    ...option, label: option.label === 'Log scale' ? 'Log (1 + value)' : 'Linear',
                  })) } : {
                    ...child, label: 'Scale to', subMenu: child.subMenu.filter(option => option.label === 'Local')
                      .map(option => ({ ...option, label: 'Visible window' })),
                  }) } : item));
          },
        }, actions: {
          afterAttach() {
            if (isBtedEmbed() && isMirrored(self) && self.heightPreConfig === getConf(self, 'height')) self.heightPreConfig = undefined;
          },
        } };
      });
      return element;
    });

    function facts(items) {
      const entries = items.filter(([, item]) => value(item));
      if (!entries.length) return null;
      return h('dl', { className: 'bted-about-facts' }, entries.map(([label, item]) =>
        h('div', { key: label }, h('dt', null, label), h('dd', null, value(item)))));
    }

    function links(items) {
      const entries = items.map(([label, href]) => [label, safeLink(href)]).filter(([, href]) => href);
      if (!entries.length) return null;
      return h('div', { className: 'bted-about-links' }, entries.map(([label, href]) =>
        h('a', { key: label, href, className: 'bted-about-action', target: '_blank', rel: 'noopener noreferrer' }, label)));
    }

    function BTEDAbout({ config }) {
      const about = metadataFor(config, readConfObject, getConf);
      if (!about) return null;
      const kind = value(about.kind);
      const metadata = readConfObject(config).metadata || {};
      const { useTheme } = pluginManager.jbrequire('@mui/material/styles');
      const theme = useTheme();
      const study = ['endpoint', 'signal'].includes(kind);
      const original = metadata.original_assembly;
      const number = input => Number.isSafeInteger(Number(input)) && value(input) !== ''
        ? Number(input).toLocaleString('en-US') : '';
      const count = number(about.record_count);
      const units = kind === 'endpoint' ? 'transcript 3′ ends' : kind === 'reference' ? about.count_unit || 'features'
        : `${kind === 'prediction' ? 'predicted' : 'putative'} terminator${Number(about.record_count) === 1 ? '' : 's'}`;
      const rows = kind === 'sequence' ? [
        ['Reference source', about.evidence], ['Assembly', about.assembly],
        ['Sequence length', number(about.bases) ? `${number(about.bases)} bp` : ''],
        ['Contigs', number(about.contigs)],
      ] : [
        ['Annotation source', kind === 'reference' ? about.annotation_source || about.evidence : ''],
        ['Annotation type', kind === 'reference' ? about.annotation_type : ''],
        [kind === 'prediction' ? 'Prediction method' : 'Sequencing methods', kind === 'prediction' ? value(about.assay).replace(/\bBATTER-TPE\b/g, 'BATTER') : study ? about.assay : ''],
        ['Derivation', kind === 'augmentation' ? about.evidence : ''],
        ['Track total', count ? `${count} ${units}` : ''],
        ['Matched contigs', kind === 'reference' ? about.matched_contigs : ''],
        ['Assembly', original ? '' : about.assembly],
        ['Conditions', study ? about.conditions : ''],
        ['Signal values', kind === 'signal' ? metadata.signal_values : ''],
        ['Replicates', kind === 'signal' ? about.replicates : ''],
      ];
      const notes = [
        kind === 'signal' ? '+ strand above zero; − strand below.' : '',
        kind === 'prediction' ? 'The arrowhead marks the 3′ boundary of the predicted interval.' : '',
        kind === 'augmentation' ? 'Counts exclude sequence context windows.' : '',
      ].filter(Boolean);
      const studyLinks = study ? links([
        [about.pmid ? `PMID ${about.pmid}` : 'PubMed', about.pubmed_url], ['DOI', about.doi_url],
      ]) : null;
      const citation = study && about.title ? h('details', { className: 'bted-about-citation' },
        h('summary', null, 'Publication details'), h('p', null, about.title),
        h('p', null, [about.authors, about.journal, about.year].map(value).filter(Boolean).join(' · '))) : null;
      return h('div', { className: 'bted-about', style: { color: theme.palette.text.primary, '--bted-about-accent': theme.palette.primary.main }, ref: node => {
        const dialog = node?.closest('[role="dialog"]');
        const title = dialog?.querySelector('.MuiDialogTitle-root > span');
        if (title) title.textContent = kind === 'signal' ? 'Experimental signal'
          : kind === 'endpoint' ? 'Experimental transcript 3′ ends'
            : title.textContent.replace(/^(?:BATTER|BTED)_[A-Za-z0-9_]+\s*·\s*/, '');
        const frame = window.frameElement;
        if (dialog && frame) {
          const parent = frame.ownerDocument.defaultView;
          const frameTop = frame.getBoundingClientRect().top;
          const headerBottom = frame.ownerDocument.querySelector('.site-header')?.getBoundingClientRect().bottom || 0;
          const top = Math.max(0, headerBottom - frameTop);
          const height = Math.min(window.innerHeight, parent.innerHeight - frameTop) - top;
          if (height > 100) {
            const container = dialog.parentElement;
            container.style.height = `${height}px`;
            container.style.marginTop = `${top}px`;
            dialog.style.maxHeight = `${height - 28}px`;
          }
        }
      } },
        h('style', null, '.MuiDialog-paper:has(.bted-about){width:min(640px,calc(100vw - 28px));max-width:640px;margin:14px}.bted-about{box-sizing:border-box;padding:0 24px 22px;font-size:14px;line-height:1.55;overflow-wrap:anywhere;overflow-y:auto;min-height:0}.bted-about-facts{margin:0}.bted-about-facts>div{display:grid;grid-template-columns:150px minmax(0,1fr);gap:18px;padding:7px 0}.bted-about-facts dt{font-size:13px;opacity:.75}.bted-about-facts dd{min-width:0;margin:0;font-variant-numeric:tabular-nums}.bted-about-note{margin:12px 0 0;font-size:13px}.bted-about-links{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:16px}.bted-about-action{display:inline-flex;align-items:center;min-height:32px;color:var(--bted-about-accent);text-underline-offset:3px;font-size:13px;font-weight:600}.bted-about-action:hover{text-decoration-thickness:2px}.bted-about-action:focus-visible,.bted-about-citation summary:focus-visible{outline:2px solid currentColor;outline-offset:3px}.bted-about-citation{margin-top:12px;font-size:13px}.bted-about-citation summary{cursor:pointer;min-height:28px}.bted-about-citation p{margin:8px 0}@media(max-width:480px){.bted-about{padding:0 16px 18px}.bted-about-facts>div{grid-template-columns:1fr;gap:1px;padding:6px 0}}'),
        original ? h('p', { className: 'bted-about-note' }, `Coordinates mapped from ${original} to ${about.assembly}.`) : null,
        facts(rows), ...notes.map(note => h('p', { key: note, className: 'bted-about-note' }, note)),
        studyLinks, citation, links([
          ['Reference source', kind === 'sequence' ? about.reference_url : ''],
          ['Annotation source', kind === 'reference' ? about.source_url || about.reference_url : ''],
          ['Method reference', ['prediction', 'augmentation'].includes(kind) ? about.doi_url : ''],
        ]));
    }

    // Keep native sequence, track selection and import callbacks intact.
    // Scientific features use a small presentation copy; the portal controls placement.
    if (typeof document !== 'undefined' && document.head) {
      const style = document.createElement('style');
      style.textContent = '.bted-feature-summary .MuiAccordionDetails-root>p,.bted-feature-summary .MuiAccordionDetails-root>hr{display:none}.bted-feature-summary .MuiAccordionSummary-content .MuiTypography-button{text-transform:none}.bted-feature-summary .MuiAccordionSummary-root,.bted-feature-summary .MuiAccordionSummary-root .MuiTypography-root,.bted-feature-summary .MuiAccordionSummary-root .MuiSvgIcon-root{color:#1E4E79!important}';
      document.head.append(style);
    }
    const widgetTitles = { BaseFeatureWidget: 'Feature details',
      HierarchicalTrackSelectorWidget: 'Tracks', AddTrackWidget: 'Import tracks' };
    const externalWidgets = new WeakMap();
    const scientificWidgets = new WeakMap();
    pluginManager.addToExtensionPoint('Core-replaceWidget', (Original, { model }) => {
      if (model?.type === 'BaseFeatureWidget' &&
          SCIENTIFIC_KINDS.includes(metadataFor(model.track?.configuration, readConfObject, getConf)?.kind)) {
        if (!scientificWidgets.has(Original)) {
          const Native = Original;
          const { observer } = pluginManager.jbrequire('mobx-react');
          const FeatureDetails = pluginManager.jbrequire('@jbrowse/core/BaseFeatureWidget/BaseFeatureDetail')
            ['@jbrowse/core/BaseFeatureWidget/BaseFeatureDetail/FeatureDetails'];
          scientificWidgets.set(Original, observer(function ScientificFeatureDetails(props) {
            const { model } = props;
            if (model.error || !model.featureData ||
                !SCIENTIFIC_KINDS.includes(metadataFor(model.track?.configuration, readConfObject, getConf)?.kind)) {
              return h(Native, props);
            }
            const kind = metadataFor(model.track.configuration, readConfObject, getConf).kind;
            const feature = scientificFeatureDetails(model.featureData, kind, getConf(model.track, 'name'));
            const child = feature.subfeatures?.[0];
            // Limit the native accordion only. CDS and protein sequence modes still need the child.
            const redundantCDS = kind === 'reference' && feature.type === 'gene' &&
              feature.subfeatures?.length === 1 && child.type === 'CDS' && !child.subfeatures?.length &&
              ['refName', 'start', 'end', 'strand'].every(key => child[key] === feature[key]) &&
              ['Gene product', 'Locus tag', 'Protein accession', 'Annotation status'].every(key =>
                !child[key] || child[key] === feature[key] || child[key] === feature.name);
            return h('div', { className: 'bted-feature-summary' },
              h(FeatureDetails, { model, depth: redundantCDS ? model.maxDepth : 1, feature }),
              Array.isArray(model.featureData.support) ? h('div', { style: { margin: '12px', overflowWrap: 'anywhere' } },
                h('strong', null, 'Publications'), model.featureData.support.map(s => h('div', { key: s.study, style: { marginTop: 6 } }, links([s.doi
                ? [s.doi, `https://doi.org/${s.doi}`] : [`PMID ${s.pmid}`, `https://pubmed.ncbi.nlm.nih.gov/${s.pmid}/`]])))) : null);
          }));
        }
        Original = scientificWidgets.get(Original);
      }
      if (!isBtedEmbed() || !widgetTitles[model?.type]) return Original;
      let host;
      try {
        host = window.parent.document.querySelector('[data-browser-feature-details]');
      } catch { return Original; }
      const target = host?.querySelector('[data-feature-details-content]')?.shadowRoot
        ?.querySelector('[data-native-feature-details]');
      if (!target) return Original;
      // Set before the drawer commit, preventing even a transient layout shrink.
      document.documentElement.dataset.btedExternalDetails = '';
      if (!externalWidgets.has(Original)) {
        const { createPortal } = pluginManager.jbrequire('react-dom');
        const { ThemeProvider, useTheme } = pluginManager.jbrequire('@mui/material/styles');
        function ExternalFeatureDetails(props) {
          const theme = useTheme();
          const [importSource, setImportSource] = React.useState('local');
          const [importError, setImportError] = React.useState('');
          const portalTheme = React.useMemo(() => ({ ...theme, components: {
            ...theme.components,
            ...Object.fromEntries(['MuiPopover', 'MuiPopper', 'MuiModal'].map(name => [name, {
              ...theme.components?.[name],
              defaultProps: { ...theme.components?.[name]?.defaultProps, container: target },
            }])),
          } }), [theme]);
          React.useEffect(() => {
            const close = host.querySelector('[data-close-feature-details]');
            const title = widgetTitles[props.model.type];
            host.querySelector('h2').textContent = title;
            target.dataset.widgetType = props.model.type;
            close.setAttribute('aria-label', `Close ${title.toLowerCase()}`);
            const note = host.querySelector('[data-browser-widget-note]');
            note.hidden = props.model.type !== 'AddTrackWidget';
            note.textContent = props.model.type === 'AddTrackWidget'
              ? 'Use matching reference and contig names. Local files stay in your browser.' : '';
            const closeDetails = () => {
              props.session.hideWidget(props.model);
              window.frameElement?.focus({ preventScroll: true });
            };
            const escape = event => { if (event.key === 'Escape') closeDetails(); };
            const style = document.createElement('style');
            target.prepend(style);
            // Emotion inserts rules through CSSOM. Copy after native content
            // changes so newly expanded properties receive their original styles.
            let update;
            function syncStyles() {
              cancelAnimationFrame(update);
              update = requestAnimationFrame(() => {
                style.textContent = [...document.styleSheets].map(sheet => {
                  try { return [...sheet.cssRules].map(rule => rule.cssText).join('\n'); }
                  catch { return ''; }
                }).join('\n') + `
                  [data-native-feature-details]{color:#0F172A;font:14px/1.5 Arial,sans-serif}
                  .MuiAccordion-root{box-shadow:none!important;border:1px solid #E2E8F0}
                  .MuiAccordionSummary-root{background:#F8FAFC!important}
                  .MuiAccordionDetails-root{padding:12px 14px!important}
                  .MuiAccordionDetails-root > p{margin:10px 0 6px;font-weight:600;color:#334155}
                  .css-2imjyh{display:grid;grid-template-columns:140px minmax(0,1fr);border-bottom:1px solid #E2E8F0;font-size:13px}
                  .css-c392m0{width:auto!important;padding:5px 9px;background:#F8FAFC;overflow-wrap:anywhere}
                  .css-1rdet1e{padding:5px 9px;overflow-wrap:anywhere}
                  [data-widget-type="HierarchicalTrackSelectorWidget"] .MuiFab-root{display:none}
                  [data-widget-type="AddTrackWidget"] [aria-label="local file"]{display:none}
                  .bted-local-track-files{display:grid;gap:12px;margin:8px 0 18px;padding:12px;border:1px solid #E2E8F0;border-radius:6px;background:#F8FAFC}
                  .bted-local-track-files label{display:grid;gap:5px;font-size:12px;font-weight:600}
                  .bted-local-track-files input{max-width:100%;font:12px Arial,sans-serif}
                  .bted-local-track-files p{margin:0;font-size:12px}
                  .bted-import-source{display:flex;gap:8px;margin:4px 0 12px}
                  .bted-import-source button{padding:7px 12px;border:1px solid #C8DAEA;border-radius:6px;background:#fff;color:#334155;cursor:pointer;font:600 12px Arial,sans-serif}
                  .bted-import-source button[aria-pressed="true"]{background:#EEF4FA;border-color:#1E4E79}
                  .bted-import-source button:focus-visible{outline:2px solid #1E4E79;outline-offset:2px}
                  .bted-native-import > .MuiFormControl-root{display:none}
                  .bted-native-import--local .MuiPaper-root:has([aria-label="file, url, or account picker"]){display:none}
                  @media(max-width:600px){.css-2imjyh{grid-template-columns:110px minmax(0,1fr)}}
                `;
              });
            }
            const observer = new MutationObserver(records => {
              if (records.some(record => record.target !== style && !style.contains(record.target))) syncStyles();
            });
            observer.observe(target, { childList: true, subtree: true, attributes: true });
            observer.observe(document.head, { childList: true, subtree: true });
            syncStyles();
            host.hidden = false;
            document.documentElement.dataset.btedExternalDetails = '';
            close.addEventListener('click', closeDetails);
            host.addEventListener('keydown', escape);
            close.focus({ preventScroll: true });
            const onUnload = () => { host.hidden = true; };
            window.addEventListener('pagehide', onUnload);
            return () => {
              observer.disconnect();
              cancelAnimationFrame(update);
              style.remove();
              host.hidden = true;
              delete document.documentElement.dataset.btedExternalDetails;
              close.removeEventListener('click', closeDetails);
              host.removeEventListener('keydown', escape);
              window.removeEventListener('pagehide', onUnload);
            };
          }, [props.model, props.session]);
          // Native File System pickers run in the iframe's window, which lacks
          // activation after a click in the outer portal. HTML file inputs live
          // with the portal; use JBrowse's blob registry and native import form.
          const importing = props.model.type === 'AddTrackWidget';
          const localFiles = importing && importSource === 'local' ? h('div', { className: 'bted-local-track-files' },
            h('label', null, 'Track file', h('input', { type: 'file', multiple: true, onChange: event => {
              const files = [...(event.target.files || [])];
              if (!files.length) return;
              props.model.setTrackData(undefined);
              props.model.setIndexTrackData(undefined);
              try {
                const selected = selectLocalTrackFiles(files);
                const location = file => pluginManager.jbrequire('@jbrowse/core/util/tracks').storeBlobLocation({
                  // RPC serialization expects the iframe's File realm.
                  blob: new File([file], file.name, { type: file.type, lastModified: file.lastModified }),
                });
                props.model.setTrackData(location(selected.track));
                if (selected.index) props.model.setIndexTrackData(location(selected.index));
                setImportError('');
              } catch (error) { setImportError(error.message); }
            } })),
            h('p', null, 'BED, GFF3 and BigWig: select one file. BAM or indexed compressed tracks: select the track and its matching index together.'),
            importError ? h('p', { role: 'alert' }, importError) : null) : null;
          const nativeImport = h(Original, { ...props, toolbarHeight: 0, modal: true,
            ...(props.model.type === 'HierarchicalTrackSelectorWidget' ? {
              overrideDimensions: { height: 'min(480px, calc(100dvh - 240px))', position: 'relative' },
            } : {}),
          });
          return createPortal(h(ThemeProvider, { theme: portalTheme },
            ...(importing ? [h('div', { className: 'bted-import-source', role: 'group', 'aria-label': 'Track source' },
              ...[['local', 'Local file'], ['remote', 'Remote URL']].map(([source, label]) => h('button', {
                key: source, type: 'button', 'aria-pressed': importSource === source,
                onClick: () => {
                  if (source === importSource) return;
                  props.model.clearData();
                  setImportError('');
                  setImportSource(source);
                },
              }, label)))] : []),
            ...(localFiles ? [localFiles] : []),
            importing ? h('div', { key: importSource, className: `bted-native-import${importSource === 'local' ? ' bted-native-import--local' : ''}` }, nativeImport) : nativeImport), target);
        }
        externalWidgets.set(Original, ExternalFeatureDetails);
      }
      return externalWidgets.get(Original);
    });

    pluginManager.addToExtensionPoint('Core-replaceAbout', (Original, props) =>
      metadataFor(props?.config, readConfObject, getConf) ? BTEDAbout : Original);

    if (typeof document !== 'undefined' && document.head) {
      const navigationStyle = document.createElement('style');
      navigationStyle.textContent = `
          .bted-track-heading { display: inline-flex !important; position: relative !important; width: max-content; align-items: center; flex-wrap: wrap; max-width: min(100%, calc(100vw - 16px)); box-sizing: border-box; }
          .bted-track-heading > .MuiTypography-root { width: auto; min-width: 0; max-width: 100%; white-space: normal; overflow-wrap: anywhere; overflow: visible; text-overflow: clip; }
          .bted-track-count { flex-shrink: 1; margin: 0 7px; padding: 2px 7px; border: 1px solid #C8DAEA; border-radius: 4px; background: #fff; color: #334155; font: 600 12px/1.4 Arial,sans-serif; white-space: normal; }
          .bted-track-count[data-state="empty"] { color: #64748B; background: #F8FAFC; border-color: #E2E8F0; }
        /* Native JBrowse overview-to-window geometry, in both browser modes. */
        .css-11ojfo7 > svg > polygon { fill: #1E4E79; fill-opacity: .16; stroke: #1E4E79; stroke-opacity: 1; stroke-width: 1.5; vector-effect: non-scaling-stroke; }
      `;
      document.head.append(navigationStyle);
    }

    if (typeof window !== 'undefined' && window.parent && window.parent !== window &&
        typeof window.addEventListener === 'function') {
      const nonce = new URLSearchParams(window.location.search).get('bted_bridge');
      if (nonce) {
        // The genome page supplies the title and sharing controls. Advanced
        // session/view management belongs in the full browser; keep the
        // coordinate toolbar and track selector available in the embed.
        // Selectors below match the pinned JBrowse 4.3.0 header structure.
        const compactEmbed = document.createElement('style');
        compactEmbed.textContent = `
          html[data-bted-external-details] #root > [style*="grid-template-columns"] {
            grid-template-columns: [main] minmax(0, 1fr) !important;
          }
          html[data-bted-external-details] .MuiPaper-root:has([data-testid="widget-drawer-selects"]) {
            display: none !important;
          }
          header.MuiAppBar-root:has(> .MuiToolbar-root > [aria-label="Rename session"]),
          [data-testid^="view-container-"]:first-child:not(:has(~ [data-testid^="view-container-"])) > :first-child,
          [data-testid^="view-container-"] + .css-vycneo { display: none !important; }
          html, body, #root { background: #fff !important; }
          [data-testid^="view-container-"] {
            margin: 0 !important; padding: 0 !important; border-radius: 0 !important;
            background: #fff !important; box-shadow: none !important;
          }
          [data-testid^="view-container-"] > .MuiPaper-root { border-radius: 0 !important; }
          [data-testid^="view-container-"]:first-child:not(:has(~ [data-testid^="view-container-"])) .bted-browser-toolbar {
            top: 0 !important;
          }
          [data-testid^="view-container-"]:first-child:not(:has(~ [data-testid^="view-container-"])) [data-testid="rubberband_controls"] {
            transform: translateY(-28px);
          }
          [data-testid^="view-container-"] + [data-testid^="view-container-"] { border-top: 1px solid #E2E8F0; }
          [data-testid^="trackRenderingContainer-"] { border-bottom: 0; }
          [data-testid^="trackRenderingContainer-"] .MuiAlert-root { align-items: flex-start; }
          [data-testid^="trackRenderingContainer-"] .MuiAlert-message,
          [data-testid^="trackRenderingContainer-"] .MuiAlert-message > div {
            max-width: none; white-space: normal; overflow-wrap: anywhere; text-overflow: clip;
          }
          [data-testid^="trackRenderingContainer-"] .MuiAlert-action { flex-shrink: 0; }
          .bted-track-message-action { padding: 6px 8px; border: 1px solid currentColor; border-radius: 4px; background: transparent; color: inherit; font: inherit; white-space: nowrap; cursor: pointer; }
          /* Pinned JBrowse overview and coordinate toolbar; keep data colors unchanged. */
          .bted-browser-toolbar { background: #EEF4FA !important; border-bottom: 1px solid #C8DAEA; color: #334155; }
          .css-1y73v8g { background: #FFFFFF !important; }
          .css-8i8koh .MuiTypography-root { color: #334155 !important; }
          .css-8i8koh .css-pohvk8 { border-color: #C8DAEA !important; background-color: #FFFFFF; }
          .css-8i8koh .css-evrjnx { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 15 9'%3E%3Cpath d='M-.1 0L6 4.5L-.1 9' fill='none' stroke='%239FB9D1'/%3E%3C/svg%3E"); }
          /* Native narrow windows can be one pixel wide: keep their location visible. */
          .css-8i8koh .css-1nyqiym { min-width: 3px; background: rgba(30,78,121,.18) !important; border: 1px solid #1E4E79 !important; box-shadow: 0 0 0 1px rgba(255,255,255,.8); }
          .css-11ojfo7 { background: #FFFFFF; }
          .bted-browser-toolbar .MuiIconButton-root { color: #1E4E79; }
          .bted-browser-toolbar .MuiButton-outlined { border-color: #C8DAEA; color: #1E4E79; background: #fff; }
          .bted-browser-toolbar .MuiSlider-root { color: #1E4E79; }
          .bted-browser-toolbar .MuiSlider-rail { background-color: #9FB9D1; opacity: 1; }
          .bted-browser-toolbar .MuiSlider-thumb { border: 2px solid #fff; box-shadow: 0 0 0 1px #1E4E79; }
          [data-testid="autocomplete"] .MuiOutlinedInput-root { border-radius: 5px; background: #fff; }
          [data-testid="autocomplete"] .MuiOutlinedInput-notchedOutline { border-color: #C8DAEA; }
        `;
        document.head.append(compactEmbed);
      }
      const root = () => pluginManager.rootModel;
      const view = () => root()?.session?.views?.find((item) => item.type === 'LinearGenomeView');
      const viewReady = () => { try { return view()?.width > 0; } catch { return false; } };
      const allowed = () => new Set([
        ...(root()?.jbrowse?.tracks || []), ...(root()?.jbrowse?.assemblies || []).map(assembly => assembly.sequence),
      ].filter((track) => track && (track.type === 'ReferenceSequenceTrack' || metadataFor(track, readConfObject, getConf)))
        .map(configId).filter(Boolean));
      const trackCount = () => {
        const names = new Set(view().assemblyNames);
        const sequences = new Set((root().session.assemblies || []).filter(assembly =>
          names.has(readConfObject(assembly)?.name)).map(assembly => configId(assembly.sequence)));
        return Object.values(root().session.getTracksById()).filter(track =>
          sequences.has(configId(track)) || (readConfObject(track)?.assemblyNames || []).some(name => names.has(name))).length;
      };
      const reply = (type, id, details) => window.parent.postMessage(
        { channel: BRIDGE_CHANNEL, nonce, type, id, ...details }, window.location.origin);
      window.addEventListener('message', async (event) => {
        const message = event.data;
        if (event.origin !== window.location.origin || event.source !== window.parent ||
            message?.channel !== BRIDGE_CHANNEL || message.nonce !== nonce ||
            !['capture', 'restore', 'show-default', 'navigate', 'select-tracks', 'add-user-track'].includes(message.type)) return;
        try {
          const current = view();
          if (!current) throw new Error('The genome browser is still loading.');
          const available = allowed();
          if (message.type === 'select-tracks' || message.type === 'add-user-track') {
            if (message.type === 'select-tracks') current.activateTrackSelector();
            else {
              const session = root().session;
              const widget = session.addWidget('AddTrackWidget', 'addTrackWidget', { view: current.id });
              session.showWidget(widget);
            }
            reply('panel-opened', message.id, { trackCount: trackCount() });
          } else if (message.type === 'show-default') {
            const assemblyName = current.assemblyNames?.[0];
            const assembly = await root().session.assemblyManager.waitForAssembly(assemblyName);
            await showDefaultLocalReference(current, assembly, assemblyName);
            reply('default-shown', message.id, {});
          } else if (message.type === 'navigate') {
            if (typeof message.location !== 'string' || message.location.length > 255 ||
                /[\u0000-\u001f]/.test(message.location)) throw new Error('The reference location is invalid.');
            await current.navToLocString(message.location, current.assemblyNames?.[0]);
            reply('navigated', message.id, {});
          } else if (message.type === 'capture') {
            reply('captured', message.id, { state: sharedView(current, available),
              hasUserTracks: current.tracks.some(track => !available.has(configId(track))) });
          } else {
            const state = validateSharedState(message.state, available);
            const assemblyName = current.assemblyNames?.[0];
            const assembly = await root().session.assemblyManager.waitForAssembly(assemblyName);
            const reference = assembly?.regions?.find((item) => item.refName === state.ref);
            if (!reference || state.center > reference.end) throw new Error('The shared reference position is unavailable.');
            await current.navToLocString(`${state.ref}:${state.center}${state.reversed ? '[rev]' : ''}`, assemblyName);
            current.zoomTo(state.zoom, current.width / 2);
            const selected = new Set(state.tracks.map((track) => track.id));
            for (const track of [...current.tracks]) {
              const id = configId(track);
              if (available.has(id) && !selected.has(id)) current.hideTrack(id);
            }
            for (const track of state.tracks) {
              const opened = current.showTrack(track.id);
              opened.displays?.[0]?.setHeight?.(track.height);
            }
            for (const track of [...state.tracks].reverse()) {
              const opened = current.tracks.find((item) => configId(item) === track.id);
              if (opened) current.moveTrackToTop(opened.id);
            }
            reply('restored', message.id, {});
          }
        } catch (error) {
          reply('error', message.id, { message: error?.message || 'The browser view could not be shared.' });
        }
      });
      let attempts = 0;
      const ready = window.setInterval(() => {
        if (viewReady()) {
          window.clearInterval(ready);
          if (nonce) for (const current of root().session.views) {
            if (current.type === 'LinearGenomeView') current.setTrackLabels('overlapping');
          }
          const containers = [...document.querySelectorAll('[data-testid^="view-container-"]')];
          const frameHeight = () => Math.max(300, Math.min(10000, Math.ceil(containers.reduce(
            (bottom, node) => Math.max(bottom, node.getBoundingClientRect().bottom + window.scrollY), 0))));
          reply('ready', '', { trackCount: trackCount(), frameHeight: frameHeight() });
          const observer = new window.ResizeObserver(() => {
            if (nonce) fitTrackMessages(document, root().session.views);
            reply('resize', '', { frameHeight: frameHeight() });
          });
          containers.forEach(node => observer.observe(node));
          window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
        } else if (++attempts >= 80) {
          window.clearInterval(ready);
          reply('error', '', { message: 'The genome browser did not finish loading.' });
        }
      }, 250);
    }

    // JBrowse rendering workers provide a fake window/document, not a browser DOM.
    if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.defaultView === window) {
      const root = () => pluginManager.rootModel;
      const viewReady = () => {
        try { return root()?.session?.views?.some(current => current.type === 'LinearGenomeView' && current.width > 0); }
        catch { return false; }
      };
      let attempts = 0;
      const ready = window.setInterval(() => {
        if (viewReady()) {
          window.clearInterval(ready);
          // Keep the count with its own track; native coordinate/contig navigation remains available.
          const { reaction } = pluginManager.jbrequire('mobx');
          const endpointCounts = new Map();
          let missingCds = false;
          function syncMarkerLegend() {
            const missing = labels.some(label => label.missingCds);
            if (missing === missingCds) return;
            missingCds = missing;
            const nonce = new URLSearchParams(window.location.search).get('bted_bridge');
            if (nonce && window.parent !== window) window.parent.postMessage(
              { channel: BRIDGE_CHANNEL, nonce, type: 'cds-availability', missing }, window.location.origin);
          }
          async function fillEndpointCount(label) {
            const { query, summary } = label;
            const key = JSON.stringify(query);
            let pending = endpointCounts.get(key);
            if (!pending) {
              pending = root().session.rpcManager.call(query.sessionId, 'CoreGetFeatures', query).then(features => ({
                missingCds: features[0]?.get('bted_missing_cds') === true,
                total: features.length,
              }));
              endpointCounts.set(key, pending);
              pending.catch(() => endpointCounts.delete(key));
            }
            try {
              const { total, missingCds } = await pending;
              if (!labels.includes(label)) return;
              label.missingCds = missingCds || label.missingCds;
              syncMarkerLegend();
              summary.text = totalLabel(total);
              summary.status = total ? 'covered' : 'empty';
              summary.title = summary.title.replace('Count unavailable', 'Whole contig, both strands');
            } catch {
              summary.title += ' Count unavailable.';
            }
            updateCounts();
          }
          let labels = [];
          function updateCounts() {
            if (isBtedEmbed()) fitTrackMessages(document, root().session.views);
            // MUI changes the toolbar hash when its palette changes; mark the
            // pinned 4.3.0 toolbar from its stable coordinate-search control.
            for (const input of document.querySelectorAll('.MuiFormGroup-root > [data-testid="autocomplete"]')) {
              let toolbar = input;
              for (let depth = 0; depth < 5; depth++) toolbar = toolbar?.parentElement;
              toolbar?.classList.add('bted-browser-toolbar');
            }
            for (const { handle, summary } of labels) {
              const heading = [...document.querySelectorAll('[data-testid^="dragHandle-"]')]
                .find(element => element.dataset.testid === handle)?.parentElement;
              if (!heading) continue;
              heading.classList.add('bted-track-heading');
              if (!summary) continue;
              let badge = heading.querySelector('.bted-track-count');
              if (!badge) {
                badge = document.createElement('span');
                badge.className = 'bted-track-count';
                badge.setAttribute('role', 'status');
                badge.setAttribute('aria-live', 'polite');
                heading.append(badge);
              }
              const text = summary.text;
              if (badge.textContent !== text) badge.textContent = text;
              badge.title = summary.title;
              badge.dataset.state = summary.status;
              badge.dataset.kind = summary.kind;
            }
          }
          if (reaction) {
            const dispose = reaction(() => JSON.stringify(root().session.views.flatMap(current => {
              if (current.type !== 'LinearGenomeView' || !current.width) return [];
              const left = current.pxToBp(0), right = current.pxToBp(current.width);
              const center = current.pxToBp(current.width / 2);
              const ref = center.refName && (!left.refName || left.refName === center.refName) &&
                (!right.refName || right.refName === center.refName) ? center.refName : null;
              return current.tracks.flatMap(track => {
                const config = readConfObject(track.configuration);
                const about = config.metadata?.btedAbout;
                if (!about) return [];
                const filters = track.displays.flatMap(display => display.activeFilters?.() || []);
                const summary = window.parent === window && !['endpoint', 'prediction'].includes(about.kind) ? null : scientificTrackCount(config, ref, filters);
                if (summary && !ref) { summary.text = 'Multiple contigs'; summary.title = 'Navigate to one contig to see its track count.'; summary.status = 'unknown'; }
                const label = { handle: `dragHandle-${current.id}-${configId(track)}`, summary };
                if (summary?.filterLabel) label.missingCds = !config.adapter.annotationAdapter;
                if (ref && summary?.filterLabel) {
                  const assemblyName = center.assemblyName ?? current.assemblyNames[0];
                  const region = root().session.assemblyManager.get(assemblyName)?.regions?.find(r => r.refName === ref);
                  if (region) label.query = { sessionId: getRpcSessionId(track), adapterConfig: config.adapter,
                    regions: [{ assemblyName, refName: ref, start: region.start, end: region.end }] };
                }
                return [label];
              });
            })), state => {
              labels = JSON.parse(state);
              syncMarkerLegend();
              for (const label of labels) if (label.query) void fillEndpointCount(label);
              updateCounts();
            }, { fireImmediately: true });
            // Headers mount after the view becomes ready and can remount after track actions.
            const observer = new MutationObserver(updateCounts);
            observer.observe(document.getElementById('root'), { childList: true, subtree: true });
            window.addEventListener('pagehide', () => { dispose(); observer.disconnect(); }, { once: true });
          }
        } else if (++attempts >= 80) {
          window.clearInterval(ready);
        }
      }, 250);
    }

    if (typeof window !== 'undefined' && window.parent === window &&
        new URLSearchParams(window.location.search).get('bted_default') === '1') {
      let attempts = 0;
      const ready = window.setInterval(async () => {
        const root = pluginManager.rootModel;
        const current = root?.session?.views?.find((item) => item.type === 'LinearGenomeView');
        if (current?.initialized && current.width > 0) {
          window.clearInterval(ready);
          try {
            const assemblyName = current.assemblyNames?.[0];
            const assembly = await root.session.assemblyManager.waitForAssembly(assemblyName);
            await showDefaultLocalReference(current, assembly, assemblyName);
            const url = new URL(window.location.href);
            url.searchParams.delete('bted_default');
            window.history.replaceState(window.history.state, '', url);
          } catch { /* The full-length default session remains available. */ }
        } else if (++attempts >= 80) {
          window.clearInterval(ready);
        }
      }, 250);
    }

    function currentRegion(display) {
      try {
        const view = getContainingView(display);
        if (view.displayedRegions?.length !== 1 || !view.width) return null;
        const visible = view.roundedDynamicBlocks;
        if (visible.length !== 1 || visible[0].end <= visible[0].start) return null;
        const { refName, start, end } = visible[0];
        return { ref: refName, start: start + 1, end };
      } catch { return null; }
    }

    async function visibleSequence(display, region) {
      const track = getContainingTrack(display), sessionId = getRpcSessionId(track);
      const { assemblyName } = getContainingView(display).displayedRegions[0];
      const sequence = await getSession(display).rpcManager.call(sessionId, 'CoreGetSequence', {
        sessionId, adapterConfig: readConfObject(track.configuration).adapter,
        region: { assemblyName, refName: region.ref, start: region.start - 1, end: region.end },
      });
      if (sequence?.length !== region.end - region.start + 1) throw Error('The reference sequence is incomplete.');
      return new Blob([`>${region.ref}:${region.start}-${region.end}\n`, sequence, '\n'], { type: 'text/plain;charset=utf-8' });
    }

    async function combinedDownload(display, format, region) {
      const session = getSession(display), track = getContainingTrack(display);
      const config = readConfObject(track.configuration);
      const assemblyName = config.assemblyNames[0];
      const regions = session.assemblyManager.get(assemblyName)?.regions;
      if (!regions?.length) throw Error('Reference sequence is not ready.');
      const parts = [];
      for (const { refName, start, end } of regions) {
        if (region && refName !== region.ref) continue;
        const features = await session.rpcManager.call(getRpcSessionId(track), 'CoreGetFeatures', {
          sessionId: getRpcSessionId(track), adapterConfig: config.adapter,
          regions: [{ assemblyName, refName, start: region ? region.start - 1 : start, end: region ? region.end : end }],
        });
        const text = combinedText(features, format);
        parts.push(parts.length ? text.replace(/^##gff-version 3\n/, '') : text);
      }
      return new Blob(parts, { type: 'text/plain;charset=utf-8' });
    }

    function DownloadDialog({ handleClose, downloads, region, display }) {
      const [status, setStatus] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      async function download(item, scope) {
        const url = downloadUrl(item.url);
        if (!url && !item.combined) { setStatus('This track has no approved download address.'); return; }
        setBusy(true);
        setStatus('Preparing download…');
        let objectUrl;
        try {
          const isRegion = scope === 'visible';
          let blob;
          if (item.combined) blob = await combinedDownload(display, item.combined, isRegion ? region : null);
          else if (isRegion && item.kind === 'sequence') blob = await visibleSequence(display, region);
          else {
            const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
            if (response.status !== 200) throw new Error(`Download failed (${response.status}).`);
            blob = isRegion
              ? new Blob([visibleGff3(await fetchAndMaybeUnzipText({
                  readFile: async () => new Uint8Array(await response.arrayBuffer()),
                }), region)], { type: 'text/plain;charset=utf-8' })
              : await response.blob();
          }
          objectUrl = URL.createObjectURL(blob);
          const base = value(item.filename).replace(/[^A-Za-z0-9_.-]/g, '_') || 'BTED-track';
          const filename = isRegion
            ? `${base.replace(/\.(?:gff3|fa)(?:\.gz)?$/i, '')}.${region.ref.replace(/[^A-Za-z0-9_.-]/g, '_')}.${region.start}-${region.end}.${item.kind === 'sequence' ? 'fa' : 'gff3'}`
            : base;
          const anchor = document.createElement('a');
          anchor.href = objectUrl;
          anchor.download = filename;
          anchor.style.display = 'none';
          document.body.append(anchor);
          anchor.click();
          anchor.remove();
          window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
          handleClose();
        } catch (error) {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          setStatus(error?.message || 'Track data could not be downloaded.');
          setBusy(false);
        }
      }
      return h(Dialog, { open: true, onClose: handleClose, title: 'Download track data', maxWidth: 'sm', fullWidth: true },
        h('div', { className: 'bted-download-dialog' },
          h('style', null, '.bted-download-dialog{padding:0 22px 20px;color:#0F172A;font:13px/1.5 Arial,sans-serif}.bted-download-dialog p{margin:0 0 14px;color:#475569}.bted-download-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 0;border-top:1px solid #E2E8F0}.bted-download-row strong{font-size:13px}.bted-download-actions{display:flex;flex-wrap:wrap;gap:7px}.bted-download-actions button{min-height:34px;padding:6px 10px;border:1px solid #1E4E79;border-radius:6px;background:#1E4E79;color:white;font:700 12px Arial,sans-serif;cursor:pointer}.bted-download-actions button:hover:not(:disabled){background:#163C5E;border-color:#163C5E}.bted-download-actions button:disabled{opacity:.45;cursor:not-allowed}.bted-download-status{min-height:18px;color:#9b273f!important}@media(max-width:600px){.bted-download-dialog{padding:0 14px 16px}}'),
          downloads.map((item, index) => h('div', { className: 'bted-download-row', key: `${item.kind}-${index}` },
            h('strong', null, item.label),
            h('div', { className: 'bted-download-actions' },
              ['sequence', 'reference', 'endpoint'].includes(item.kind) ? h('button', { type: 'button', disabled: busy || !region,
                title: region ? `${region.ref}:${region.start}-${region.end}` : 'Available only when one reference sequence is visible',
                onClick: () => download(item, 'visible') }, 'Visible region') : null,
              h('button', { type: 'button', disabled: busy, onClick: () => download(item, 'whole') }, 'Full file')))),
          h('p', { className: 'bted-download-status', role: 'status' }, status)));
    }

    function withDownloadMenu(display, items) {
      let downloads;
      try {
        downloads = getConf(getContainingTrack(display), 'metadata')?.btedDownloads;
      } catch { return items; }
      if (!Array.isArray(downloads) || !downloads.length) return items;
      const approved = downloads.filter((item) => item && ['endpoint', 'prediction', 'augmentation', 'bigwig', 'reference', 'sequence', 'bed', 'provenance'].includes(item.kind) && value(item.label) && value(item.filename));
      if (!approved.length) return items;
      return [...items, { label: 'Download track data', priority: 50, onClick: () => {
        const session = getSession(display);
        const region = currentRegion(display);
        session.queueDialog((done) => [DownloadDialog, { handleClose: done, downloads: approved, region, display }]);
      } }];
    }
  }
}
