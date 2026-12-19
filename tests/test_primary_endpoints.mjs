import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const load = async path => import(`data:text/javascript;base64,${Buffer.from(readFileSync(new URL(path, import.meta.url), 'utf8')).toString('base64')}`);
const { totalLabel, isBtedScientificFeature, combineEnds, combinedText, cdsBoundaryIndex, classifyPrimaryEndpoint, compactFeatureMenu, scientificFeatureDetails, scientificTrackCount, PRIMARY_FILTER, primaryEndpointAdapterType } = await load('../jbrowse-plugin/src/plugin.js');
const { applyPrimaryEndpointClassification, primaryCdsAdapter } = await load('../worker/src/worker.js');
const cds = (start, end, strand, extra = {}) => ({ refName: 'ref1', type: 'CDS', start: start - 1, end, strand, ...extra });
const endpoint = (position, strand, refName = 'ref1') => ({ refName, start: position - 1, end: position, strand, type: 'RNA_3prime_end' });

test('prediction arrows use their strand-specific terminal base and keep the interval intact', () => {
  for (const [strand, gene, stop] of [[1, cds(20,100,1),100], [-1,cds(300,400,-1),300]]) {
    for (const distance of [0,1,128,129]) {
      const pos = stop + distance * strand;
      const feature = { type:'predicted_terminator_region', strand, refName:'ref1',
        start: strand === 1 ? pos - 30 : pos - 1, end: strand === 1 ? pos : pos + 29 };
      assert.equal(classifyPrimaryEndpoint(feature, cdsBoundaryIndex([gene])).bted_primary_class,
        [1,128].includes(distance) ? 'primary' : 'non-primary');
      assert.equal(classifyPrimaryEndpoint(feature).bted_primary_class, 'unclassified');
      assert.equal(feature.end - feature.start,30);
    }
  }
  assert.equal(totalLabel(10),'Total 10');
  assert.equal(totalLabel(null),'Total —');
});

test('same-strand downstream distance includes 1 and 128, excludes 0, 129 and upstream on both strands', () => {
  for (const [strand, feature, stop] of [[1, cds(20, 100, 1), 100], [-1, cds(300, 400, -1), 300]]) {
    const index = cdsBoundaryIndex([feature]);
    for (const distance of [-1, 0, 1, 127, 128, 129]) {
      const result = classifyPrimaryEndpoint(endpoint(stop + strand * distance, strand), index);
      assert.equal(result.bted_primary_class, distance >= 1 && distance <= 128 ? 'primary' : 'non-primary', `${strand}:${distance}`);
      if (result.bted_primary_class === 'primary') assert.equal(result.bted_cds_distance, distance);
    }
    assert.equal(classifyPrimaryEndpoint(endpoint(stop + strand, -strand), index).bted_primary_class, 'non-primary');
    assert.equal(classifyPrimaryEndpoint(endpoint(stop + strand, strand, 'ref2'), index).bted_primary_class, 'unclassified');
  }
});

test('nested and multipart CDSs have one terminal boundary; gene, mRNA and RNA annotations do not substitute for CDS', () => {
  const index = cdsBoundaryIndex([{ refName: 'ref1', type: 'gene', start: 0, end: 900,
    subfeatures: [{ refName: 'ref1', type: 'mRNA', subfeatures: [cds(10, 40, 1, { id: 'cds1' }), cds(80, 100, 1, { id: 'cds1' })] }] },
    { ...cds(1, 500, 1), type: 'tRNA' }, { ...cds(600, 900, 1), type: 'gene' }]);
  assert.equal(classifyPrimaryEndpoint(endpoint(41, 1), index).bted_primary_class, 'non-primary');
  assert.equal(classifyPrimaryEndpoint(endpoint(101, '+'), index).bted_primary_class, 'primary');
  assert.equal(classifyPrimaryEndpoint(endpoint(501, 1), index).bted_primary_class, 'non-primary');
  assert.equal(classifyPrimaryEndpoint(endpoint(901, 1), index).bted_primary_class, 'non-primary');
});

test('explicit circular reference annotations support both strands across the origin', () => {
  const region = { refName: 'ref1', type: 'region', start: 0, end: 1000, is_circular: 'true' };
  const index = cdsBoundaryIndex([region, cds(800, 980, 1), cds(21, 100, -1)]);
  assert.equal(classifyPrimaryEndpoint(endpoint(1, 1), index).bted_cds_distance, 21);
  assert.equal(classifyPrimaryEndpoint(endpoint(108, 1), index).bted_cds_distance, 128);
  assert.equal(classifyPrimaryEndpoint(endpoint(109, 1), index).bted_primary_class, 'non-primary');
  assert.equal(classifyPrimaryEndpoint(endpoint(1000, -1), index).bted_cds_distance, 21);
  assert.equal(classifyPrimaryEndpoint(endpoint(893, -1), index).bted_cds_distance, 128);
  assert.equal(classifyPrimaryEndpoint(endpoint(892, -1), index).bted_primary_class, 'non-primary');
  assert.equal(classifyPrimaryEndpoint(endpoint(1, 1), cdsBoundaryIndex([cds(800, 980, 1)])).bted_primary_class, 'non-primary');
});

test('unavailable annotations, unknown strand and interval records remain explicitly unclassified', () => {
  const index = cdsBoundaryIndex([cds(20, 100, 1)]);
  for (const result of [classifyPrimaryEndpoint(endpoint(101, 1)), classifyPrimaryEndpoint(endpoint(101, '.'), index),
    classifyPrimaryEndpoint({ ...endpoint(101, 1), end: 105 }, index)]) assert.equal(result.bted_primary_class, 'unclassified');
});

test('one configuration path uses matching reference adapters for arbitrary assembly IDs and leaves other track kinds intact', () => {
  for (const id of ['GCF_000000001.1', 'GCA_999999999.2', 'custom_reference']) {
    const reference = { trackId: 'genes', assemblyNames: [id], adapter: { type: 'Gff3TabixAdapter', gffGzLocation: { uri: 'genes.gff3.gz' } }, metadata: { btedAbout: { kind: 'reference' } } };
    const ends = { trackId: 'ends', assemblyNames: [id], adapter: { type: 'Gff3Adapter', gffLocation: { uri: 'ends.gff3' } }, name: 'Existing endpoint track', displays: [{ type: 'LinearBasicDisplay', height: 140, renderer: { type: 'SvgFeatureRenderer', color1: '#0f766e', showLabels: false } }], metadata: { btedAbout: { kind: 'endpoint' } } };
    const prediction = { trackId: 'prediction', metadata: { btedAbout: { kind: 'prediction' } } };
    const sequence = { type: 'IndexedFastaAdapter' };
    const config = { assemblies: [{ name: id, sequence: { adapter: sequence } }], tracks: [reference, ends, prediction] };
    const original = structuredClone(config);
    applyPrimaryEndpointClassification(config);
    const expected = structuredClone(original);
    expected.tracks[1].adapter = ends.adapter;
    assert.deepEqual(config, expected, 'only the endpoint adapter may change');
    assert.equal(ends.adapter.annotationAdapter, reference.adapter);
    assert.equal(ends.adapter.sequenceAdapter, sequence);
    assert.equal(ends.adapter.endpointAdapter.type, 'Gff3Adapter');
    assert.deepEqual(ends.displays[0].jexlFilters ?? [], []);
    assert.equal(config.tracks[2], prediction);
    applyPrimaryEndpointClassification(config);
    assert.equal(ends.adapter.endpointAdapter.type, 'Gff3Adapter');
    assert.deepEqual(ends.displays[0].jexlFilters ?? [], []);
  }
});

test('non-primary is visible by default; toggling preserves filters and details keep distance without repeated definitions', () => {
  const strand = "jexl:get(feature,'strand')==1 || get(feature,'strand')=='+'";
  let filters = [strand];
  const display = { activeFilters: () => filters, setJexlFilters: next => { filters = next; } };
  const checkbox = () => compactFeatureMenu([{ label: 'Filter by...', subMenu: [] }], display, 'endpoint')[0].subMenu.find(item => item.label === 'Show non-primary sites');
  assert.equal(checkbox().checked, true);
  checkbox().onClick(); assert(filters.includes('jexl:' + PRIMARY_FILTER)); assert(filters.includes(strand));
  assert.equal(checkbox().checked, false);
  checkbox().onClick(); assert.deepEqual(filters, [strand]); assert.equal(checkbox().checked, true);
  const details = scientificFeatureDetails({ ...endpoint(101, 1), bted_primary_class: 'primary', bted_cds_distance: 1 }, 'endpoint');
  assert.equal(details.Classification, undefined);
  assert.equal(details['Primary definition'], undefined);
  assert.equal(details['Distance downstream of CDS (nt)'], 1);
});

// Exercise the adapter contract independently of the JBrowse UI, including annotation errors.
const feature = data => ({ id: () => data.id || 'feature', get: key => data[key], toJSON: () => ({ ...data }) });
const observable = run => ({ subscribe(handlers) {
  const observer = { closed: false, add() {}, ...handlers };
  Promise.resolve().then(() => run(observer)).catch(error => observer.error(error));
  return { unsubscribe() { observer.closed = true; } };
} });
const drain = stream => new Promise((resolve, reject) => { const output = []; stream.subscribe({ next: f => output.push(f), error: reject, complete: () => resolve(output) }); });

test('combined flags are optional, assembly-specific and retain paper provenance', () => {
  const source = (id, pmid, assembly = 'A') => ({ trackId: id, assemblyNames: [assembly], adapter: { type: 'Gff3Adapter' },
    metadata: { source_id: id, btedAbout: { kind: 'endpoint', pmid, assay: 'Term-seq' } } });
  const config = { tracks: [source('a','12345678'), source('b','12345678'), source('c','23456789','B')],
    defaultSession: { views: [{ tracks: [{ configuration: 'a' }] }] } };
  applyPrimaryEndpointClassification(config);
  assert.equal(config.tracks.length, 3);
  const projected = source('d','23456789');
  projected.metadata.original_assembly = 'B';
  projected.metadata.btedAbout.assay = 'RNA-oligo 3′-end-seq';
  config.tracks.push(projected);
  applyPrimaryEndpointClassification(config);
  applyPrimaryEndpointClassification(config);
  assert.deepEqual(config.defaultSession.views[0].tracks, [{ configuration: 'a' }]);
  assert.equal(config.tracks.length, 5);
  const track = config.tracks.at(-1);
  assert.equal(track.name, 'Combined transcript 3′ ends');
  assert.deepEqual(track.displays[0].jexlFilters ?? [], []);
  const inputs = track.adapter.endpointAdapter.inputs;
  assert.equal(inputs.length, 3);
  const sites = combineEnds(inputs.map(input => ({ input, features: [endpoint(101,1),endpoint(101,-1),endpoint(102,1)] })));
  assert.equal(sites.length, 3);
  assert(sites.every(site => isBtedScientificFeature(feature(site))));
  assert.equal(sites[0].support.length, 2);
  assert.equal(sites[0].support[0].records.length, 2);
  assert.equal(sites[0].support[1].records[0].assembly, 'B');
  assert.equal(scientificFeatureDetails(sites[0], 'endpoint')['Sequencing methods'], 'Term-seq, 3′ end-mapping');
  assert.match(combinedText(sites.map(feature), 'bed'), /^ref1\t100\t101\t/);
  assert.match(combinedText(sites.map(feature), 'gff3'), /supporting_studies=2;provenance=/);
});

test('adapter indexes the full reference once, preserves source features, and surfaces annotation read errors', async () => {
  const queries = [];
  const original = feature(endpoint(228, 1));
  const endpoints = { getRefNames: async () => ['ref1'], getFeatures: () => observable(o => { o.next(original); o.complete(); }) };
  const annotation = { getRefNames: async () => ['ref1'], getFeatures: region => observable(o => {
    queries.push(region);
    if (region.start < 100) o.next(feature(cds(20, 100, 1)));
    o.complete();
  }) };
  class Base { constructor(config, getSubAdapter) { this.config = config; this.getSubAdapter = getSubAdapter; } getConf(key) { return this.config[key]; } }
  const pm = { jbrequire(name) {
    if (name.endsWith('pluggableElementTypes')) return { AdapterType: class { constructor(config) { Object.assign(this, config); } } };
    if (name.endsWith('configuration')) return { ConfigurationSchema: () => ({}) };
    if (name.endsWith('BaseAdapter')) return { BaseFeatureDataAdapter: Base };
    if (name.endsWith('rxjs')) return { ObservableCreate: observable };
    throw Error(name);
  } };
  const Adapter = primaryEndpointAdapterType(pm).AdapterClass;
  const sequence = { getRegions: async () => [{ refName: 'ref1', start: 0, end: 1000 }] };
  const adapter = new Adapter({ endpointAdapter: 'ends', annotationAdapter: 'genes', sequenceAdapter: 'sequence' },
    async config => ({ dataAdapter: config === 'ends' ? endpoints : config === 'genes' ? annotation : sequence }));
  const [result] = await drain(adapter.getFeatures({ refName: 'ref1', start: 227, end: 228 }));
  assert.equal(queries[0].start, 0); assert.equal(queries[0].end, 1000); assert.equal(result.get('bted_primary_class'), 'primary');
  assert.equal(result.toJSON().bted_cds_distance, 128); assert.equal(original.get('bted_primary_class'), undefined);
  assert.equal(result.id(), original.id());
  await drain(adapter.getFeatures({ refName: 'ref1', start: 899, end: 900 }));
  assert.equal(queries.length, 1);
  const source = feature(endpoint(228, 1, 'other'));
  const alias = new Adapter({ endpointAdapter: 'ends', annotationAdapter: 'genes', sequenceAdapter: 'sequence', referenceMap: {ref1:'other'} },
    async config => ({dataAdapter: config === 'ends' ? {getRefNames:async()=>['other'], getFeatures:region=>observable(o=>{
      assert.equal(region.refName,'other'); o.next(source); o.complete();
    })} : config === 'genes' ? annotation : sequence}));
  assert.deepEqual(await alias.getRefNames(), ['ref1']);
  const [mapped] = await drain(alias.getFeatures({refName:'ref1', start:227, end:228}));
  assert.equal(mapped.toJSON().refName, 'ref1');
  assert.equal(mapped.get('bted_primary_class'), 'primary');
  assert.equal(source.get('refName'), 'other');
  const unique = new Adapter({endpointAdapter:'ends',deduplicateSites:true},
    async () => ({dataAdapter:{getFeatures:()=>observable(o=>{
      o.next(original); o.next(original); o.next(feature(endpoint(228,-1))); o.complete();
    })}}));
  assert.equal((await drain(unique.getFeatures({refName:'ref1',start:227,end:228}))).length,2);
  adapter.indexes.clear();
  annotation.getFeatures = () => observable(() => { throw Error('annotation offline'); });
  await assert.rejects(drain(adapter.getFeatures({ refName: 'ref1', start: 227, end: 228 })), /annotation offline/);
  annotation.getRefNames = async () => ['other'];
  const [unknown] = await drain(adapter.getFeatures({ refName: 'ref1', start: 227, end: 228 }));
  assert.equal(unknown.get('bted_primary_class'), 'unclassified');
  assert.equal(unknown.get('bted_missing_cds'), true);
});

// A legacy gene-only file provides no coding boundary, even if a gene is nearby.
test('gene-only annotations are unclassified; CDS-free windows in a CDS-annotated contig are non-primary', () => {
  const genesOnly = cdsBoundaryIndex([{ ...cds(20, 100, 1), type: 'gene' }]);
  assert.equal(classifyPrimaryEndpoint(endpoint(101, 1), genesOnly).bted_primary_class, 'unclassified');
  assert.equal(classifyPrimaryEndpoint(endpoint(101, 1), genesOnly).bted_missing_cds, true);
  const coding = cdsBoundaryIndex([cds(20, 100, 1)]);
  assert.equal(classifyPrimaryEndpoint(endpoint(101, 0), coding).bted_missing_cds, undefined);
  assert.equal(classifyPrimaryEndpoint(endpoint(900, 1), coding).bted_primary_class, 'non-primary');
});

test('registered CDS supplements use the same adapter for both registries without changing visible tracks', () => {
  const request = new Request('https://bted.test/');
  const path = 'genomes/experimental-only/TEST_REFERENCE/annotations/primary-cds.gff3.gz';
  for (const legacy of [false, true]) {
    const files = [path, path + '.tbi'].map((logical_path, i) => ({ logical_path, ...(legacy ? { asset_key: 'asset'+i } : {}) }));
    const cdsAdapter = primaryCdsAdapter(request, files, 'TEST_REFERENCE');
    assert.equal(cdsAdapter.type, 'Gff3TabixAdapter');
    assert.equal(new URL(cdsAdapter.gffGzLocation.uri).pathname, legacy ? '/api/assets/asset0' : '/api/experimental-v05/files');
    const reference = { assemblyNames:['TEST_REFERENCE'], metadata:{btedAbout:{kind:'reference'}}, adapter:{type:'Gff3Adapter'} };
    const config = {tracks:[reference, {assemblyNames:['TEST_REFERENCE'], metadata:{btedAbout:{kind:'endpoint'}}, adapter:{type:'Gff3Adapter'}, displays:[{type:'LinearBasicDisplay'}]}]};
    const original = structuredClone(reference);
    applyPrimaryEndpointClassification(config, cdsAdapter);
    assert.equal(config.tracks[1].adapter.annotationAdapter, cdsAdapter);
    assert.deepEqual(reference, original);
    assert.throws(() => primaryCdsAdapter(request, files.slice(0,1), 'TEST_REFERENCE'), /primary_cds_index_missing/);
  }
  assert.equal(primaryCdsAdapter(request, [], 'TEST_REFERENCE'), null);
});

test('endpoint header follows the live primary filter and labels whole-contig totals', () => {
  const config = { assemblyNames:['test_reference'], adapter:{type:'BTEDPrimaryEndpointAdapter'},
    metadata:{btedAbout:{kind:'endpoint'}, btedContigCounts:{ref1:1540}},
    displays:[{jexlFilters:[PRIMARY_FILTER]}] };
  const initial = scientificTrackCount(config, 'ref1');
  const prediction = {...config, metadata:{...config.metadata,btedAbout:{kind:'prediction'}}};
  const badge = scientificTrackCount(prediction, 'ref1');
  assert.match(badge.title,/predicted 3′ boundary/);
  assert.equal(badge.text,initial.text);
  assert.equal(initial.filterLabel, 'Primary');
  assert.equal(initial.text, 'Total 1,540');
  assert.match(initial.title, /Total includes hidden records/);
  assert.match(initial.title, /unclassified records remain visible/);
  let filters = ['jexl:' + PRIMARY_FILTER];
  const display = {activeFilters:()=>filters,setJexlFilters:next=>{filters=next;}};
  const toggle = () => compactFeatureMenu([{label:'Filter by...',subMenu:[]}],display,'endpoint')[0].subMenu
    .find(item=>item.label==='Show non-primary sites').onClick();
  const showPredictions = compactFeatureMenu([{label:'Filter by...',subMenu:[]}],display,'prediction')[0].subMenu
    .find(item=>item.label==='Show non-primary predictions');
  showPredictions.onClick();
  assert.equal(scientificTrackCount(prediction,'ref1',filters).filterLabel,'All predictions');
  filters = ['jexl:' + PRIMARY_FILTER];
  toggle();
  assert.equal(scientificTrackCount(config,'ref1',filters).filterLabel,'All transcript 3′ ends');
  assert.equal(scientificTrackCount(config,'ref1',filters).text,'Total 1,540');
  toggle();
  assert.equal(scientificTrackCount(config,'ref1',filters).filterLabel,'Primary');
  assert.equal(scientificTrackCount(config,'absent',filters).text,'Total 0');
  assert.equal(scientificTrackCount({...config,adapter:{type:'Gff3Adapter'}},'ref1',[]).filterLabel,undefined);
});

test('pseudogene CDS annotations are excluded while real partial CDSs remain valid primary anchors', () => {
  const realPlus = cds(20, 100, 1, { id: 'cds-real', partial: 'true' });
  const nestedPseudo = { refName: 'ref1', type: 'pseudogene', id: 'gene-nested', start: 200, end: 400, strand: -1,
    subfeatures: [cds(201, 400, -1, { id: 'cds-nested' })] };
  const flatPseudoStr = cds(501, 700, -1, { id: 'cds-pseudo-str', pseudo: 'true' });
  const flatPseudoBool = cds(801, 1000, -1, { id: 'cds-pseudo-bool', pseudo: true });
  const flatPseudoAttr = cds(1101, 1300, -1, { id: 'cds-pseudo-attr', attributes: { pseudo: ['true'] } });
  const flatPseudoParentRef = { refName: 'ref1', type: 'pseudogene', id: 'gene-flat-parent', start: 1400, end: 1600, strand: -1 };
  const flatPseudoChild = cds(1401, 1600, -1, { id: 'cds-flat-child', parent: 'gene-flat-parent' });
  const flatPseudoChildAttr = cds(1701, 1900, -1, { id: 'cds-flat-child-attr', attributes: { Parent: ['gene-flat-parent'] } });
  const index = cdsBoundaryIndex([realPlus, nestedPseudo, flatPseudoStr, flatPseudoBool, flatPseudoAttr, flatPseudoParentRef, flatPseudoChild, flatPseudoChildAttr]);

  assert.equal(classifyPrimaryEndpoint(endpoint(120, 1), index).bted_primary_class, 'primary');
  for (const pos of [180, 480, 780, 1080, 1380, 1680]) {
    assert.equal(classifyPrimaryEndpoint(endpoint(pos, -1), index).bted_primary_class, 'non-primary', `endpoint at ${pos}`);
    const pred = { type: 'predicted_terminator_region', strand: -1, refName: 'ref1', start: pos - 1, end: pos + 29 };
    assert.equal(classifyPrimaryEndpoint(pred, index).bted_primary_class, 'non-primary', `prediction at ${pos}`);
  }
});
