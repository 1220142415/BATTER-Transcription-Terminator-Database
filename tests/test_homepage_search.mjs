import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../site/assets/homepage.js', import.meta.url), 'utf8');
function element(text = '') {
  return {get textContent() {return this.children.length ? this.children.map(child=>child.textContent).join(' ') : text;},
    set textContent(value) {text=String(value);this.children=[];}, value:'', hidden:false, dataset:{}, children:[], events:{},
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute() {}, focus() {}, querySelector() { return element(); },
    addEventListener(type, handler) { this.events[type] = handler; }};
}
function setup(fetch) {
  const nodes = new Map();
  const $ = selector => { if (!nodes.has(selector)) nodes.set(selector, element()); return nodes.get(selector); };
  const collections = ['experimental','gtdb','gem'].map(collection => ({collection,version:'a'.repeat(24),phylum_counts:{P_TEST:2}}));
  const scope = {$, collections, searchCollections:collections, searchAbort:null, fetch, URLSearchParams, AbortController,
    input:$('#home-query'), searchPanel:$('#home-search-results'), matches:$('[data-home-matches]'),
    labels:{experimental:'Experimental',gtdb:'GTDB',gem:'GEM'}, format:n=>String(n),
    node:(_, text)=>element(text), link:text=>element(text), button:text=>element(text),
    genomeHref:(key,id)=>`${key}/${encodeURIComponent(id)}`, displayId:(key,{batter})=>key==='gem'&&batter[2]?batter[2]:batter[0], inspect() {},
    document:{querySelectorAll:()=>[]}};
  const json = source.slice(source.indexOf('  async function readJson('), source.indexOf('  let collections'));
  const search = source.slice(source.indexOf('  function clearSearch('), source.indexOf('  let inspected;'));
  runInNewContext(json + search, scope);
  return {scope, $};
}

test('typing does not query; submit uses three small rows-only requests and reuses versions', async () => {
  const requests = [];
  const {scope, $} = setup(async url => {
    requests.push(new URL(url, 'https://test/'));
    return Response.json({rows:[], total:0});
  });
  scope.input.value = 'GCF_TEST';
  scope.input.events.input();
  assert.equal(requests.length, 0);
  await scope.search();
  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.equal(request.searchParams.get('q'), 'GCF_TEST');
    assert.equal(request.searchParams.get('page_size'), '3');
    assert.equal(request.searchParams.get('facets'), '0');
    assert.equal(request.searchParams.get('reference_status'), request.pathname.includes('/experimental/') ? 'unified' : null);
  }
  await scope.search();
  assert.equal(requests.length, 6);
  assert(requests.every(url => url.pathname.endsWith('/directory')));
  scope.input.value = 'P_TEST'; await scope.search();
  assert(requests.slice(-3).every(url => url.searchParams.get('phylum') === 'P_TEST' && !url.searchParams.has('q')));
  assert.equal($('[data-home-search-retry]').hidden, true);
});

test('three stale versions share one metadata refresh, then retry once with current versions', async () => {
  let refreshes = 0, attempts = 0;
  const {scope} = setup(async url => {
    const request = new URL(url, 'https://test/');
    if (request.pathname === '/api/collections') {
      refreshes++;
      return Response.json({collections:['experimental','gtdb','gem'].map(collection => ({collection,version:'b'.repeat(24)}))});
    }
    attempts++;
    return request.searchParams.get('v') === 'a'.repeat(24)
      ? Response.json({error:'directory_version_changed'}, {status:409}) : Response.json({rows:[], total:0});
  });
  scope.input.value = 'GCF_TEST'; await scope.search();
  assert.equal(refreshes, 1); assert.equal(attempts, 6);
  await scope.search();
  assert.equal(refreshes, 1); assert.equal(attempts, 9);
});

test('unavailable collections show retry without refreshing metadata or looping', async () => {
  let attempts = 0;
  const {scope, $} = setup(async () => { attempts++; return Response.json({}, {status:503}); });
  scope.input.value = 'GCF_TEST'; await scope.search();
  assert.equal(attempts, 3);
  assert.equal($('[data-home-search-retry]').hidden, false);
  assert.match($('[data-home-search-status]').textContent, /3 collections unavailable/);
});

test('a single search result uses the singular match label', async () => {
  const {scope, $} = setup(async url => Response.json({rows:[], total:url.includes('/experimental/') ? 1 : 0}));
  scope.input.value = 'GCF_TEST'; await scope.search();
  assert.equal($('[data-home-search-status]').textContent, '1 match across collections');
});

test('each search opens only its first matching collection, preserving counts and links', async () => {
  const scenarios = [[3,3,3],[0,2,1],[0,0,1],[0,0,0]];
  for (const totals of scenarios) {
    let requests=0;
    const {scope}=setup(async url=>{
      requests++;
      const key=['experimental','gtdb','gem'].findIndex(key=>url.includes(`/${key}/`));
      return Response.json({total:totals[key],rows:Array.from({length:Math.min(3,totals[key])},(_,i)=>({batter:[`GCF_TEST_${key}_${i}`],dataset:{sortEndpoints:'1',sortPredictions:'2'}}))});
    });
    scope.input.value='GCF_TEST';await scope.search();
    const groups=scope.matches.children,first=totals.findIndex(n=>n>0);
    if (first >= 0) assert.match(groups[first].textContent, /Not assigned/);
    assert.deepEqual(groups.map(group=>group.open),totals.map((_,i)=>i===first));
    assert(groups.every((group,i)=>group.children[0].textContent.includes(String(totals[i]))));
    assert.equal(requests,3);
    groups.forEach(group=>{group.open=!group.open;});
    assert.equal(requests,3,'local disclosure does not fetch');
    await scope.search();
    assert.deepEqual(scope.matches.children.map(group=>group.open),totals.map((_,i)=>i===first));
  }
});

test('track preview distinguishes sequence length, registered file bytes and CDS annotation', () => {
  const list = element();
  const scope = {inspected:{key:'gtdb',row:{batter:['GCF_TEST','','','','','','','','','matched'],dataset:{sortPredictions:'12'},referenceSize:[2000000,2]}},
    $:()=>list,node:(_,text)=>element(text),format:n=>Number(n).toLocaleString('en-US'),validCount:n=>Number.isSafeInteger(n)&&n>=0};
  const fn = source.slice(source.indexOf('  function renderInspectTracks('),source.indexOf('  function inspect('));
  runInNewContext(fn+';globalThis.render=renderInspectTracks;',scope);
  scope.render({reference:{bases:2000000,contigs:2},annotation:{status:'matched',display_name:'CDS predictions (GTDB R207)',source_label:'GTDB R207',cds_count:100}},
    [{path:'reference.fa.gz',bytes:500000},{path:'genes.gff3.gz',bytes:2345}]);
  assert.match(list.textContent,/2,000,000 bp · 2 contigs/);
  assert.match(list.textContent,/FASTA.gz · 500 KB/);
  assert.match(list.textContent,/100 CDS/);
  assert.match(list.textContent,/GFF3.gz · 2.35 KB/);
  assert(!list.textContent.includes('KO'));
  scope.inspected.row.batter[9] = 'unavailable';
  scope.inspected.row.recoveredAnnotation = {coverage:'partial'};
  scope.render();
  assert.match(list.textContent,/Gene annotations/);
  assert(!list.textContent.includes('0 CDS'));
});

test('local uncached responses are identified rather than labelled as a database failure', async () => {
  const {scope, $} = setup(async()=>Response.json({error:'local_preview_not_cached'},{status:503}));
  scope.input.value='GCF_TEST'; await scope.search();
  assert(scope.matches.children.every(child=>child.textContent.includes('local preview')));
});

test('phylum columns use raw metrics and keep missing values last in either direction', () => {
  const phyla = [
    {phylum:'B', genomes:8, endpoints:3, density:{median:2.34}, assembly_length:{median_bp:1000001}},
    {phylum:'A', genomes:8, endpoints:7, density:{median:2.33}, assembly_length:{median_bp:1000002}},
    {phylum:'C', genomes:1, endpoints:0, density:null, assembly_length:{median_bp:null}}
  ];
  const scope = {phyla, active:'experimental', sortButtons:[], phylumLabel:name=>name};
  runInNewContext(source.slice(source.indexOf('  function sortPhyla('), source.indexOf('  sortButtons.forEach(control => control.addEventListener')), scope);
  const order = (field, desc) => {
    scope.sortPhyla(field, desc);
    return phyla.map(row => row.phylum).join('');
  };
  assert.equal(order('genomes', true), 'ABC');
  assert.equal(order('phylum', true), 'CBA');
  assert.equal(order('metric', false), 'CBA');
  scope.active = 'gtdb';
  assert.equal(order('metric', false), 'ABC');
  assert.equal(order('metric', true), 'BAC');
  assert.equal(order('length', false), 'BAC');
  assert.equal(order('length', true), 'ABC');
});
