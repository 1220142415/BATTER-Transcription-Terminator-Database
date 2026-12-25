import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../worker/src/worker.js', import.meta.url), 'utf8');
const {default: worker} = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

function element(text = '') {
  return {children: [], dataset: {}, attributes: {}, style: {}, value: '', hidden: false,
    get textContent() {return this.children.length ? this.children.map(child => child.textContent).join('') : text;},
    set textContent(value) {text = String(value); this.children = [];},
    replaceChildren(...children) {this.children = children; text = '';},
    append(...children) {this.children.push(...children);},
    setAttribute(name, value) {this.attributes[name] = value;},
    addEventListener(name, handler) {this[name] = handler;}
  };
}

test('homepage statistics consume embedded snapshot without a network request', async () => {
  const home=element(),events=[];
  home.dispatchEvent=event=>events.push(event);
  const data={metadata_source:'snapshot',collections:[{collection:'gtdb',total:62291,feature_totals:{predictions:182507486}}]};
  const document={querySelector:s=>s==='.collection-home'?home:s==='#home-statistics'?{textContent:JSON.stringify(data)}:null};
  class CustomEvent {constructor(type,options){this.type=type;this.detail=options.detail;}}
  runInNewContext(readFileSync(new URL('../site/assets/collections.js',import.meta.url),'utf8'),{
    document,CustomEvent,fetch:()=>assert.fail('Static statistics must not fetch D1')
  });
  assert.equal(home.dataset.loadState,'ready');
  assert.equal(events.at(-1).type,'bted:collections');
  assert.equal(events.at(-1).detail[0].total,62291);
});

test('experimental summary reuses the browsable directory count in either response order', async () => {
  for (const first of [true,false]) {
    const summary=element(),form=element();form.dataset.genomePrefix='experimental';
    form.dispatchEvent=()=>{};
    summary.querySelector=()=>summary.children.find(c=>c.className==='collection-metric');
    let resolve;const pending=new Promise(r=>{resolve=r;});
    const document={querySelector:s=>s==='.collection-meta [data-live-collection]'?summary:s.includes('[data-genome')?form:s==='[data-live-collection="experimental"]'?summary:null,
      createElement:()=>element(),createTextNode:t=>element(t)};
    runInNewContext(readFileSync(new URL('../site/assets/collections.js',import.meta.url),'utf8'),{document,CustomEvent:class{},fetch:()=>pending});
    if(first){form.dataset.browseTotal='27';form['bted:directory-total']({detail:{total:27}});}
    resolve({ok:true,json:async()=>({metadata_source:'d1',collections:[{collection:'experimental',version:'a'.repeat(24),total:30,browse_total:27,feature_totals:{endpoints:49837,predictions:409488}}]})});
    await new Promise(r=>setImmediate(r));
    assert.equal(summary.children[0].textContent,'27 genomes');
    if(!first){form.dataset.browseTotal='27';form['bted:directory-total']({detail:{total:27}});}
    assert.equal(summary.children[0].textContent,'27 genomes');
  }
});

test('directory version follows D1 collection metadata without rebuilding HTML', async () => {
  let reload, version='a'.repeat(24);const events=[];
  const directory={dispatchEvent:event=>events.push(event)};
  const document={querySelector(selector){
    if(selector==='[data-collections-retry]')return {addEventListener:(_,handler)=>{reload=handler;}};
    return selector==='[data-genome-search-form][data-genome-prefix="experimental"]'?directory:null;
  }};
  class CustomEvent {constructor(type,options){this.type=type;this.detail=options.detail;}}
  runInNewContext(readFileSync(new URL('../site/assets/collections.js',import.meta.url),'utf8'),{document,CustomEvent,
    fetch:async()=>({ok:true,json:async()=>({metadata_source:'d1',collections:[{collection:'experimental',version,total:29,feature_totals:{endpoints:39896,predictions:124740}}]})})});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(events.at(-1).detail.version,version);
  version='b'.repeat(24);await reload();assert.equal(events.at(-1).detail.version,version);
  assert.equal(events.at(-1).type,'bted:collection-version');
});

test('directory summaries expose unique endpoints and GEM augmentation without taxonomy labels', async () => {
  const summaries = new Map(['experimental', 'gtdb', 'gem'].map(key => [key, element()]));
  let reload, unique = 45703, augmented = 2538172;
  const document = {createElement: () => element(), createTextNode: text => element(text), querySelector(selector) {
    if (selector === '[data-collections-retry]') return {addEventListener: (_, callback) => {reload = callback;}};
    const match = /^\[data-live-collection="(\w+)"\]$/.exec(selector);
    return match ? summaries.get(match[1]) : null;
  }};
  runInNewContext(readFileSync(new URL('../site/assets/collections.js', import.meta.url), 'utf8'), {document,
    fetch: async () => ({ok:true,json:async () => ({metadata_source:'d1',collections:[
      {collection:'experimental',total:30,coverage:{publication_count:26,species_count:27},feature_totals:{endpoints:49837,unique_endpoints:unique,predictions:409488}},
      {collection:'gtdb',total:62291,feature_totals:{predictions:182507486}},
      {collection:'gem',total:42904,feature_totals:{predictions:122039507,training:augmented}}
    ]})})});
  await new Promise(resolve => setImmediate(resolve));
  assert.match(summaries.get('experimental').textContent, /30 genomes/);
  assert.match(summaries.get('gtdb').textContent, /62,291 assemblies/);
  assert.match(summaries.get('gem').textContent, /42,904 assemblies/);
  assert.match(summaries.get('experimental').textContent, /45,703 unique transcript 3′-end records/);
  assert.match(summaries.get('experimental').textContent, /49,837 transcript 3′-end records/);
  assert.match(summaries.get('experimental').textContent, /26 publications/);
  assert.match(summaries.get('experimental').textContent, /27 species/);
  assert.match(summaries.get('gem').textContent, /2,538,172 putative terminators/);
  for (const summary of summaries.values()) {
    assert.doesNotMatch(summary.textContent, /Taxonomy/);
    assert.equal(summary.attributes['aria-busy'], 'false');
  }
  unique = 0; augmented = 0; await reload();
  assert.match(summaries.get('experimental').textContent, /0 unique transcript 3′-end records/);
  assert.match(summaries.get('gem').textContent, /0 putative terminators/);
});

test('retired aggregate directory and summary never access D1, assets or old cache entries', async () => {
  const prior = globalThis.caches;
  const untouched = () => assert.fail('retired entry point accessed a backing service');
  globalThis.caches = {default:{match:untouched,put:untouched}};
  const env = {BTED_DB:{prepare:untouched},ASSETS:{fetch:untouched}};
  try {
    for (const path of ['/api/genome-directory?v=old', '/api/site-summary']) {
      const r = await worker.fetch(new Request('https://bted.test'+path),env);
      assert.equal(r.status,410);
      assert.equal(r.headers.get('cache-control'),'no-store');
      assert.equal((await r.json()).collections,'/api/collections');
    }
    for (const path of ['/genomes','/genomes/','/genomes.html','/methodology','/methodology.html','/experimental.html','/gtdb.html','/gem.html','/usage.html','/data-notes.html','/experimental/genome','/gtdb/genome','/gem/genome','/about.html','/sources.html','/catalog.html','/browser.html']) {
      const r = await worker.fetch(new Request('https://bted.test'+path+'?q=ecoli&sort=accession'),env);
      assert.equal(r.status,404,path);
    }
    for (const path of ['/assets/genome-directory.json','/assets/home.js']) {
      assert.equal((await worker.fetch(new Request('https://bted.test'+path),env)).status,410);
    }
  } finally {globalThis.caches=prior;}
});
const dir = mkdtempSync(join(tmpdir(), 'bted-collections-'));
const db = join(dir, 'test.sqlite');
const bridge = fileURLToPath(new URL('genome_directory_sqlite.py', import.meta.url));
const python = process.platform === 'win32' ? 'py' : 'python3';
const flags = process.platform === 'win32' ? ['-3.13', '-X', 'utf8'] : [];
execFileSync(python, [...flags, bridge, db, 'init']);
execFileSync(python, [...flags, '-c', `
import sqlite3,json,sys
d=sqlite3.connect(sys.argv[1])
d.executescript(open(sys.argv[2],encoding='utf-8').read())
d.executescript(open(sys.argv[3],encoding='utf-8').read())
d.executescript(open(sys.argv[4],encoding='utf-8').read())
for i,key in enumerate(['gtdb','experimental','gem'],1):
 v=str(i)*24
 summary=dict(total=1,sources=[key],phyla=['P1'],counts=dict(source={key:1},genome_type={'environmental':1},annotation={'Available':1},phylum={'P1':1},dataset={'prediction':int(i!=2),'experimental':int(i==2)}),feature_totals=dict(predictions=3 if i!=2 else 0,endpoints=5 if i==2 else 0,training=0))
 if key=='experimental':summary['coverage']=dict(publication_count=1,species_count=1,species_taxonomy='NCBI')
 d.execute('INSERT INTO hf_directory_releases VALUES(?,?,?,?,?)',(v,'a'*40,'b'*40,json.dumps(summary),'ready'))
 system=['gtdb','ncbi','gem_original'][i-1]
 taxversion='R207.0' if i==1 else ''
 d.execute('INSERT INTO bted_collections VALUES(?,?,?,?,?,?,?,?,?)',(key,v,key,'GTDB R207.0' if i==1 else 'Original','description',2 if i==1 else 1,int(i==1),system,taxversion))
 columns=[r[1] for r in d.execute('PRAGMA table_info(hf_directory_genomes)') if r[1]!='id']
 row=dict(zip(columns,d.execute('SELECT '+','.join('"'+c+'"' for c in columns)+' FROM hf_directory_genomes LIMIT 1').fetchone()))
 row.update(version=v,genome_id='GCA_000007325.1',source=key,genome_type='environmental',size=10000,contigs=1,predictions=3 if i!=2 else 0,training=0,endpoints=5 if i==2 else 0)
 d.execute('INSERT INTO hf_directory_genomes('+','.join('"'+c+'"' for c in columns)+') VALUES('+','.join('?' for _ in columns)+')',list(row.values()))
 d.execute('INSERT INTO gtdb_genome_assets VALUES(?,?,?,?)',(v,'GCA_000007325.1','0000','c'*40))
 d.execute('INSERT INTO bted_taxonomy_records(version,genome_id,system,taxonomy_version,status,match_method,phylum,species,source_url,retrieved_at,evidence_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
  (v,'GCA_000007325.1',system,taxversion,'verified','exact_assembly','P1','NCBI species' if i==2 else 'GTDB species','https://official.test/'+key,'2026-10-22','{}'))
 if i==2:
  d.execute('INSERT INTO bted_taxonomy_records(version,genome_id,system,taxonomy_version,status,match_method,phylum,species,source_url,retrieved_at,evidence_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
   (v,'GCA_000007325.1','gtdb','R207.0','verified','exact_assembly','GTDB phylum','Different GTDB species','https://official.test/gtdb','2026-10-22','{}'))
d.execute("INSERT INTO hf_directory_search(hf_directory_search) VALUES('rebuild')")
d.execute('INSERT INTO tracks VALUES(?,?,?,?)', ('GCA_000007325.1', 'v0.4.0', 1, json.dumps({'signal_sample': {'sample_id': 'GSM1'}})))
d.executemany('INSERT INTO sources VALUES(?,?,?,?,?)', [
 ('GCA_000007325.1','v0.4.0','published_standardized',3,'Term-seq'),
 ('GCA_000007325.1','v0.4.0','published_standardized',2,'Rend-seq'),
 ('GCA_000007325.1','v0.4.0','published_standardized',1,'Term-seq'),
 ('GCA_000007325.1','v0.4.0','published_standardized',1,'RNA-oligo 3′-end-seq'),
 ('GCA_000007325.1','v0.4.0','audit_only',0,'dRNA-seq'),
 ('GCA_000007325.1','v0.4.0','published_standardized',0,'SEnd-seq'),
 ('GCA_000007325.1','v0.3.0','published_standardized',2,'Old-seq')])
d.commit()
`, db, fileURLToPath(new URL('../database/migrations/0009_collections.sql', import.meta.url)), fileURLToPath(new URL('../database/migrations/0010_taxonomy_records.sql', import.meta.url)), fileURLToPath(new URL('../database/migrations/0015_gtdb_annotation_sources.sql', import.meta.url))]);
const queries = [];
const env = {BTED_METADATA_REVISION: 'a'.repeat(40), BTED_ANNOTATION_REVISION: 'b'.repeat(40), BTED_D1_ONLY: 'on',
  BTED_DB: {prepare: sql => ({bind: (...binds) => {
    const execute = () => {
      queries.push({sql, binds});
      return JSON.parse(execFileSync(python, [...flags, bridge, db, 'query'], {input: JSON.stringify({sql, binds}), encoding:'utf8'}));
    };
    return {first: async () => execute()[0], all: async () => ({results: execute()})};
  }})}, ASSETS: {fetch: async request => {
    const pathname = new URL(request.url).pathname;
    if (/^\/assets\/gem-otus\/\d+\.json$/.test(pathname)) return Response.json({'OTU-1':'GCA_000007325.1'});
    throw new Error('Collection metadata must not use static snapshots: ' + pathname);
  }}};
const req = (path, init) => new Request('https://bted.test' + path, init);

test('three collections expose separate D1 counts and independent paged scopes', async () => {
  const response = await worker.fetch(req('/api/collections'), env);
  assert.equal(response.headers.get('x-bted-metadata-source'), 'd1');
  const summary = await response.json();
  assert.equal(summary.collections.length, 3);
  const experimentalCopy = summary.collections.find(row => row.collection === 'experimental');
  assert.equal(experimentalCopy.label, 'Experimental transcript 3′ ends');
  assert.equal(experimentalCopy.description, 'Published transcript 3′-end records with predictions and available signal tracks.');
  assert.deepEqual(summary.collections.find(row=>row.collection==='experimental').coverage,{publication_count:1,species_count:1,species_taxonomy:'NCBI'});
  assert.equal(summary.collections.find(row=>row.collection==='gtdb').coverage,undefined);
  assert.equal(summary.collections[0].partial, true);
  assert.deepEqual(summary.collections[0].phylum_counts, {P1: 1});
  for (const [i, key] of ['gtdb','experimental'].entries()) {
    const result = await worker.fetch(req(`/api/collections/${key}/directory?v=${String(i+1).repeat(24)}`), env);
    assert.equal(result.status, 200);
    const data = await result.json();
    assert.equal(data.total, 1);
    assert.deepEqual(data.sources, [key]);
    assert.equal(data.rows[0].dataset.sortEndpoints, i === 0 ? '0' : '5');
    assert.equal(data.rows[0].dataset.sortPredictions, i === 0 ? '3' : '0');
    if (key === 'experimental') assert.equal(data.rows[0].dataset.taxonomyStatus,'verified');
    if (key === 'experimental') {
      assert.equal(data.rows[0].dataset.signalTracks,'1');
      assert.deepEqual(data.rows[0].sequencingTechnologies,['3′ end-mapping','Rend-seq','Term-seq']);
      assert.deepEqual(data.rows[0].filterData.assay,data.rows[0].sequencingTechnologies);
      assert.deepEqual(data.facets.assay,['3′ end-mapping','Rend-seq','Term-seq']);
    }
    assert.ok(queries.some(q => /LIMIT (?:1|25) OFFSET \?/.test(q.sql) && q.binds[0] === String(i+1).repeat(24)));
  }
  assert.equal((await worker.fetch(req(`/api/collections/gtdb/directory?v=${'2'.repeat(24)}`), env)).status, 409);
  assert.equal((await worker.fetch(req(`/api/collections/gtdb/directory?v=${'1'.repeat(24)}&genome_type=environmental`), env)).status, 200);
});

test('sequencing methods filters retain legacy labels and linked facets without changing counts', async () => {
  const path = `/api/collections/experimental/directory?v=${'2'.repeat(24)}`;
  const initial=await worker.fetch(req(path),env).then(r=>r.json());
  const client=readFileSync(new URL('../site/assets/genome-index.js',import.meta.url),'utf8');
  const fn=client.slice(client.indexOf('function filterExperimental('),client.indexOf('    function restoreMenu('));
  const legacyAssay=encodeURIComponent('3′ RNA-seq (modified from Term-seq)');
  const legacy=await worker.fetch(req(path+'&assay='+legacyAssay),env).then(r=>r.json());
  const term=await worker.fetch(req(path+'&assay='+encodeURIComponent('Term-seq')),env).then(r=>r.json());
  assert.equal(legacy.total,1);
  assert.equal(term.total,1);
  assert.deepEqual(legacy.rows,term.rows);
  assert.deepEqual(legacy.facets.assay,['3′ end-mapping','Rend-seq','Term-seq']);
  for (const params of ['', 'assay=3′ end-mapping', 'assay=RNA-oligo 3′-end-seq', 'assay=Term-seq', 'assay=Rend-seq', 'assay=dRNA-seq', 'assay=Term-seq&annotation=Missing', 'assay=Rend-seq&phylum=P1', 'assay=Term-seq&q=Species']) {
    const scope={taxonomy:['phylum','class','order','family','genus','species'].map(rank=>({dataset:{taxonomyRank:rank}})),sortField:'accession',direction:'asc',pageSize:25};
    runInNewContext(fn+';globalThis.filter=filterExperimental;',scope);
    const local=JSON.parse(JSON.stringify(scope.filter(initial,new URL('https://bted.test/?'+params))));
    const remote=await worker.fetch(req(path+'&'+params),env).then(r=>r.json());
    assert.deepEqual(local.rows,remote.rows,params);
    assert.deepEqual(local.facets,remote.facets,params);assert.equal(local.total,remote.total,params);
  }
  for (const assay of ['Term-seq','Rend-seq']) {
    const r = await worker.fetch(req(path+'&assay='+encodeURIComponent(assay)),env);
    assert.equal(r.status,200);
    const data=await r.json();
    assert.equal(data.total,1);
    assert.equal(data.rows[0].dataset.sortEndpoints,'5');
    assert.deepEqual(data.rows[0].sequencingTechnologies,['3′ end-mapping','Rend-seq','Term-seq']);
    assert.deepEqual(data.facets.assay,['3′ end-mapping','Rend-seq','Term-seq']);
  }
  for (const params of ['assay=dRNA-seq','assay=SEnd-seq','assay=Old-seq','assay=Term-seq&annotation=Missing',"assay=%27%20OR%201%3D1--"]) {
    const r=await worker.fetch(req(path+'&'+params),env);
    assert.equal(r.status,200);
    const data=await r.json();assert.equal(data.total,0);assert.deepEqual(data.rows,[]);
  }
  const scoped=await worker.fetch(req(path+'&assay=Term-seq&annotation=Missing'),env).then(r=>r.json());
  assert.deepEqual(scoped.facets.assay,[]);
  assert.deepEqual(scoped.facets.annotation,['Available']);
  assert.equal((await worker.fetch(req(`/api/collections/gtdb/directory?v=${'1'.repeat(24)}&assay=Term-seq`),env)).status,400);
});

test('classification records retain conflicting systems within each collection and expose the named default', async () => {
  const path='/api/collections/experimental/GCA_000007325.1/taxonomy';
  const r=await worker.fetch(req(path),env);
  assert.equal(r.status,200);
  const data=await r.json();
  assert.equal(data.default_system,'ncbi'); assert.equal(data.default_version,'');
  assert.equal(data.records.length,2);
  assert.equal(data.records.find(r=>r.system==='ncbi').species,'NCBI species');
  assert.equal(data.records.find(r=>r.system==='gtdb').species,'Different GTDB species');
  assert(data.records.every(r=>r.version==='2'.repeat(24)));
  const gem = await worker.fetch(req('/api/collections/gem/OTU-1/taxonomy'),env).then(r=>r.json());
  assert.equal(gem.records.length,1);
  assert.equal(gem.genome_id,'GCA_000007325.1');
  assert.equal(gem.records[0].label,'GTDB R89 (GEM)');
  assert.equal(gem.records[0].taxonomy_version,'');
  assert.equal((await worker.fetch(req('/api/collections/gem/GCA_000007325.1/taxonomy'),env)).status,404);
  assert.equal((await worker.fetch(req(path.replace('GCA_000007325.1','GCA_999999999.1')),env)).status,404);
  assert.equal((await worker.fetch(req(path+'?revision='+'f'.repeat(40)),env)).status,409);
});

test('GTDB scientific URLs retain per-genome revision and config uses the exact reference', async () => {
  const path = '/api/collections/gtdb/GCA_000007325.1';
  const data = await (await worker.fetch(req(path), env)).json();
  assert.match(data.browser_files['reference.fa.gz'].url, new RegExp(`/resolve/${'c'.repeat(40)}/v0.5.0/GTDB-TES-predictions/genomes/0000/`));
  assert.equal(data.revision, 'a'.repeat(40));
  assert.equal(data.taxonomy_label, 'GTDB R207.0');
  const original = globalThis.fetch;
  globalThis.fetch = async url => { assert.match(String(url), /reference.fa.gz.fai$/); return new Response('chr\t10000\t0\t60\t61\n'); };
  try {
    const response = await worker.fetch(req(path + '/config'), env);
    assert.equal(response.status, 200);
    const config = await response.json();
    assert.equal(config.metadata.collection, 'gtdb');
    assert.deepEqual(config.tracks.map(t => t.metadata.btedAbout.kind), ['reference','prediction']);
    const allTracks = [config.assemblies[0].sequence, ...config.tracks];
    assert.equal(new Set(allTracks.map(t => t.trackId)).size, allTracks.length, 'Reference sequence and feature track identifiers must be distinct');
    assert.equal(config.defaultSession.views[0].displayedRegions[0].end, 10000);
    assert.deepEqual(config.tracks.find(t => t.metadata.btedAbout.kind === 'prediction').metadata.btedContigCounts, {chr:3});
    const [fasta] = config.assemblies[0].sequence.metadata.btedDownloads;
    assert.equal(fasta.url, config.assemblies[0].sequence.adapter.fastaLocation.uri);
    assert.equal(fasta.kind, 'sequence');
    assert.equal(config.assemblies[0].sequence.metadata.btedDownloads.length, 1);
    const genes = config.tracks.find(t=>t.trackId==='gtdb_genes');
    assert.equal(genes.metadata.btedDownloads[0].url, genes.adapter.gffGzLocation.uri);
    const downloads=config.tracks.find(t=>t.trackId==='gtdb_prediction').metadata.btedDownloads;
    assert.equal(downloads.length,2);
    assert(downloads.every(file=>file.kind==='prediction'&&file.url.includes('/api/collections/gtdb/')&&file.filename.startsWith('GCA_000007325.1.')));
    assert.ok(config.tracks.every(t => (t.adapter.endpointAdapter || t.adapter).gffGzLocation.uri.includes('/api/collections/gtdb/')));
    globalThis.fetch = async () => new Response('chr\t9999\t0\t60\t61\n');
    assert.equal((await worker.fetch(req(path + '/config'), env)).status, 503);
  } finally { globalThis.fetch = original; }
});

test('GTDB reuses verified Experimental predictions independently of its reference pin', async () => {
  const id = 'GCA_000007325.1', path = '/api/collections/gtdb/' + id;
  const set = {run:'BATTER-TPE-20261014', revision:'e'.repeat(40), count:3, contigs:['alt'], aliases:{chr:'alt'}, other:[]};
  const db = {prepare: sql => ({bind: (...args) => {
    const stmt = env.BTED_DB.prepare(sql).bind(...args);
    return {...stmt, first: async () => {
      const row = await stmt.first();
      if (row?.summary_json) row.summary_json = JSON.stringify({...JSON.parse(row.summary_json),gtdb_prediction_sets:{[id]:set}});
      return row;
    }};
  }})};
  const local = {...env, BTED_DB:db};
  const original = globalThis.fetch;
  const bed = 'alt\t0\t10\n';
  globalThis.fetch = async url => new Response(String(url).endsWith('.bed') ? bed : 'chr\t10000\t0\t60\t61\n');
  try {
    const meta = await worker.fetch(req(path),local).then(r=>r.json());
    assert.equal(meta.browser_files['reference.fa.gz'].revision,'c'.repeat(40));
    assert.equal(meta.browser_files['prediction.gff3.gz'].revision,set.revision);
    const config = await worker.fetch(req(path+'/config'),local).then(r=>r.json());
    const track = config.tracks.find(t=>t.trackId==='gtdb_prediction');
    assert.deepEqual(track.adapter.referenceMap,set.aliases);
    assert.ok(track.adapter.endpointAdapter.index.location.uri.includes(set.revision));
    const url = meta.browser_files['prediction.bed.gz'].url;
    const {gunzipSync} = await import('node:zlib');
    const zipped = await worker.fetch(req(url),local);
    assert.equal(gunzipSync(await zipped.arrayBuffer()).toString(),bed);
    const range = await worker.fetch(new Request(req(url),{headers:{Range:'bytes=0-1'}}),local);
    assert.equal(range.status,206);
    assert.deepEqual([...new Uint8Array(await range.arrayBuffer())],[31,139]);
    assert.equal((await worker.fetch(req(url.replace(set.revision,'c'.repeat(40))),local)).status,409);
  } finally { globalThis.fetch=original; }
});

test('GTDB published R207 CDS uses its independent annotation revision and source label', async () => {
  execFileSync(python, [...flags, '-c', `
import json,sqlite3,sys
d=sqlite3.connect(sys.argv[1]);d.row_factory=sqlite3.Row
source=d.execute("SELECT * FROM hf_directory_genomes WHERE version=? AND genome_id=?",('1'*24,'GCA_000007325.1')).fetchone()
cols=[r[1] for r in d.execute('PRAGMA table_info(hf_directory_genomes)') if r[1]!='id']
row=dict(source);row.update(genome_id='GCF_000007326.1',annotation='Available')
d.execute('INSERT INTO hf_directory_genomes('+','.join('"'+c+'"' for c in cols)+') VALUES('+','.join('?' for _ in cols)+')',[row[c] for c in cols])
d.execute('INSERT INTO gtdb_genome_assets VALUES(?,?,?,?)',('1'*24,'GCF_000007326.1','0000','c'*40))
d.execute("INSERT INTO bted_taxonomy_records(version,genome_id,system,taxonomy_version,status,match_method,phylum,species,source_url,retrieved_at,evidence_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)",('1'*24,'GCF_000007326.1','gtdb','R207.0','verified','exact_assembly','P1','GTDB species','https://official.test/gtdb','2026-10-22','{}'))
d.execute("INSERT INTO gtdb_genome_annotations VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",('1'*24,'GCF_000007326.1','GTDB R207 published gene prediction','d'*40,'annotations/gtdb-r207/genes.gff3.gz','annotations/gtdb-r207/genes.gff3.gz.tbi',3,1200,150,'exact_sequence',json.dumps({'reference_sha256':'a'*64}),'verified'))
d.commit()
`, db]);
  const path='/api/collections/gtdb/GCF_000007326.1';
  const metadata=await worker.fetch(req(path),env).then(r=>r.json());
  assert.equal(metadata.annotation.source,'GTDB R207');
  assert.equal(metadata.annotation.cds_count,3);
  assert.equal(metadata.reference.bases,10000);
  assert.equal(metadata.reference.contigs,1);
  assert.match(metadata.browser_files['genes.gff3.gz'].url,/\/resolve\/d{40}\/.*annotations\/gtdb-r207\/genes\.gff3\.gz$/);
  const original=globalThis.fetch;
  globalThis.fetch=async url=>{
    if(String(url).endsWith('reference.fa.gz.fai'))return new Response(['chr',10000,0,60,61].join(String.fromCharCode(9))+String.fromCharCode(10));
    if(String(url).includes('/annotations/gtdb-r207/genes.gff3.gz'))return new Response('gff',{status:200,headers:{'content-length':'3'}});
    throw new Error('unexpected upstream '+url);
  };
  try{
    const configResponse=await worker.fetch(req(path+'/config'),env);
    assert.equal(configResponse.status,200,await configResponse.clone().text());
    const config=await configResponse.json();
    const annotation=config.tracks.find(t=>t.trackId==='gtdb_genes');
    assert.equal(annotation.name,'CDS predictions (GTDB)');
    assert.equal(annotation.metadata.btedAbout.evidence,'GTDB published gene prediction');
    assert.equal(annotation.metadata.btedAbout.record_count,3);
    assert.equal(annotation.metadata.btedAbout.annotation_source,'GTDB');
    assert.equal(annotation.metadata.btedAbout.count_unit,'CDS');
    assert.equal(config.assemblies[0].sequence.metadata.btedAbout.kind,'sequence');
    assert.equal(config.assemblies[0].sequence.metadata.btedAbout.bases,10000);
    assert.match(annotation.adapter.gffGzLocation.uri,/\/files\/genes\.gff3\.gz\?/);
    assert.equal(new URL(annotation.adapter.gffGzLocation.uri).searchParams.get('asset_revision'),'d'.repeat(40));
    assert.equal(new URL(config.assemblies[0].sequence.adapter.fastaLocation.uri).searchParams.get('asset_revision'),'c'.repeat(40));
    assert.equal((await worker.fetch(req(path+'/files/genes.gff3.gz?revision='+'a'.repeat(40)+'&asset_revision='+'c'.repeat(40)),env)).status,409);
    const file=await worker.fetch(req(path+'/files/genes.gff3.gz?revision='+'a'.repeat(40)),env);
    assert.equal(file.status,200);
    assert.equal(file.headers.get('x-bted-revision'),'d'.repeat(40));
  }finally{globalThis.fetch=original;}
});

test('GTDB documented ambiguity masking stays explicit without changing reference pins', async () => {
  execFileSync(python,[...flags,'-c',`
import sqlite3,sys
d=sqlite3.connect(sys.argv[1])
d.execute("UPDATE gtdb_genome_annotations SET reference_validation='prodigal_ambiguity_masked' WHERE version=? AND genome_id=?",('1'*24,'GCF_000007326.1'))
d.commit()
`,db]);
  const fresh={...env,BTED_DB:{prepare:env.BTED_DB.prepare}};
  const response=await worker.fetch(req('/api/collections/gtdb/GCF_000007326.1'),fresh);
  assert.equal(response.status,200);
  const data=await response.json();
  assert.equal(data.annotation.reference_validation,'prodigal_ambiguity_masked');
  assert.match(data.annotation.explanation,/IUPAC ambiguity as N/);
  assert.match(data.browser_files['reference.fa.gz'].url,/\/resolve\/c{40}\//);
  assert.match(data.browser_files['genes.gff3.gz'].url,/\/resolve\/d{40}\//);
  execFileSync(python,[...flags,'-c',`
import sqlite3,sys
d=sqlite3.connect(sys.argv[1])
d.execute("UPDATE hf_directory_genomes SET annotation='Missing' WHERE version=? AND genome_id=?",('1'*24,'GCF_000007326.1'))
d.commit()
`,db]);
  const staged=await worker.fetch(req('/api/collections/gtdb/GCF_000007326.1'),{...env,BTED_DB:{prepare:env.BTED_DB.prepare}}).then(r=>r.json());
  assert.equal(staged.annotation.status,'unavailable');
  assert.equal(staged.browser_files['genes.gff3.gz'],undefined);
});

test('recovered R207 references and mixed prediction callers retain their real sources', async () => {
  execFileSync(python,[...flags,'-c',`
import sqlite3,json,sys
d=sqlite3.connect(sys.argv[1])
d.execute('UPDATE gtdb_genome_annotations SET evidence_json=? WHERE version=? AND genome_id=?',
 (json.dumps({'reference_source':'GTDB R207.0 official reference','prediction_methods':{'batter':2,'RNIE,batter':1}}),'1'*24,'GCF_000007326.1'))
d.commit()
`,db]);
  const fresh={...env,BTED_DB:{prepare:env.BTED_DB.prepare}};
  const data=await worker.fetch(req('/api/collections/gtdb/GCF_000007326.1'),fresh).then(r=>r.json());
  assert.equal(data.reference.source,'GTDB R207.0 official reference');
  assert.equal(data.prediction_method,'BATTER-TPE, RNIE');
  assert.match(data.browser_files['reference.fa.gz'].url,/\/resolve\/c{40}\//);
  const original=await worker.fetch(req('/api/collections/gtdb/GCA_000007325.1'),fresh).then(r=>r.json());
  assert.equal(original.reference.source,'NCBI exact assembly version');
  assert.equal(original.prediction_method,'BATTER-TPE');
  const upstream=globalThis.fetch;
  globalThis.fetch=async url=>{
    assert(String(url).endsWith('reference.fa.gz.fai'));
    return new Response(['chr',10000,0,60,61].join('\t')+'\n');
  };
  try{
    const config=await worker.fetch(req('/api/collections/gtdb/GCF_000007326.1/config'),fresh).then(r=>r.json());
    const about=config.tracks.find(t=>t.trackId==='gtdb_prediction').metadata.btedAbout;
    assert.equal(about.assay,'BATTER-TPE, RNIE');
    assert.match(about.explanation,/arrowhead marks the 3′ boundary/);
  }finally{globalThis.fetch=upstream;}
});

test('unregistered IDs, files, query URLs and stale scientific revisions fail closed', async () => {
  const base = '/api/collections/gtdb/GCA_000007325.1';
  for (const [path, status] of [[base+'?revision='+'f'.repeat(40),409], [base+'?url=https://evil.test/',409], [base+'/files/secrets.txt',404], [base+'/files/prediction.gff3.gz',416], ['/api/collections/gtdb/GCA_999999999.1',404]]) {
    const result = await worker.fetch(req(path, {headers: {range:'bytes=invalid'}}), env);
    assert.equal(result.status, status, path);
  }
});

test('warm collection page and pointer need no D1 reads in another isolate',async()=>{
 const prior=globalThis.caches,entries=new Map();
 globalThis.caches={default:{match:async k=>entries.get(k.url)?.clone(),put:async(k,r)=>entries.set(k.url,r.clone())}};
 try{
  const path='/api/collections/gtdb/directory?v='+'1'.repeat(24);
  const first=await worker.fetch(req(path),env);assert.equal(first.status,200);
  assert.equal(first.headers.get('x-bted-cache'),'MISS');
  const coldIsolate={...env,BTED_DB:{prepare(){throw new Error('Warm edge entry must not query D1');}}};
  const hit=await worker.fetch(req(path),coldIsolate);
  assert.equal(hit.status,200);assert.equal(hit.headers.get('x-bted-cache'),'HIT');
  assert.equal((await worker.fetch(req(path.replace('1'.repeat(24),'f'.repeat(24))),coldIsolate)).status,409);
  const pointer=[...entries].find(([key])=>key.includes('collection-pointer-v1'));
  const pin=await pointer[1].clone().json();
  const summary=JSON.parse(pin.summary_json);
  summary.annotation_recovery={revision:'a'.repeat(40),registered:20};
  pin.summary_json=JSON.stringify(summary);
  entries.set(pointer[0],Response.json(pin));
  const recovered=await worker.fetch(req(path),env);
  assert.equal(recovered.headers.get('x-bted-cache'),'MISS','A CDS batch invalidates rows cached under the same logical version');
  assert.equal((await worker.fetch(req(path),coldIsolate)).headers.get('x-bted-cache'),'HIT');
  assert.match(pointer[1].headers.get('cache-control'),/s-maxage=60(?:$|,)/);
  summary.total=2;
  pin.summary_json=JSON.stringify(summary);
  entries.set(pointer[0],Response.json(pin));
  assert.equal((await worker.fetch(req(path),env)).headers.get('x-bted-cache'),'MISS',
    'A membership addition invalidates directory pages under the same logical version');
  summary.feature_totals.predictions=2;
  pin.summary_json=JSON.stringify(summary);
  entries.set(pointer[0],Response.json(pin));
  assert.equal((await worker.fetch(req(path),env)).headers.get('x-bted-cache'),'MISS',
    'A prediction count correction invalidates directory pages under the same logical version');
 }finally{globalThis.caches=prior;}
});

test.after(() => rmSync(dir, {recursive:true, force:true}));


test('retired experimental .html and unregistered IDs return 404 without redirecting',async()=>{
 const database={prepare(sql){return {bind(...params){return {async first(){
  if(sql.includes('FROM bted_collections'))return {version:'6'.repeat(24),summary_json:JSON.stringify({reference_registry_version:'5'.repeat(24)})};
  if(sql.includes('SELECT genome_id FROM hf_directory_genomes'))return params[0]==='5'.repeat(24)&&params[1]==='GCF_000005845.2'?{genome_id:params[1]}:null;
  throw new Error(sql);
 }}}}}};
 const env={BTED_DB:database};
 assert.equal((await worker.fetch(new Request('https://bted.test/experimental/GCF_000005845.2.html?loc=NC_000913.3%3A1..2000'),env)).status,404);
 assert.equal((await worker.fetch(new Request('https://bted.test/experimental/GCF_000005845.2'),env)).status,404);
 assert.equal((await worker.fetch(new Request('https://bted.test/experimental/GCF_999.1'),env)).status,404);
});


test('GTDB snapshot releases share directory storage without changing file or taxonomy pins', async () => {
  const storage = '1'.repeat(24), logical = 'e'.repeat(24), queries = [];
  const shared = {...env, BTED_DB: {prepare(sql) {
    const prepared = env.BTED_DB.prepare(sql);
    return {bind(...binds) {
      queries.push({sql, binds});
      const statement = prepared.bind(...binds);
      return {all: () => statement.all(), first: async () => {
        const row = await statement.first();
        if (row && sql.includes('SELECT c.*,r.reference_revision')) {
          return {...row, version: logical, reference_revision: 'd'.repeat(40),
            summary_json: JSON.stringify({...JSON.parse(row.summary_json), storage_version: storage})};
        }
        return row;
      }};
    }};
  }}};
  const path = '/api/collections/gtdb/GCA_000007325.1';
  const metadata = await worker.fetch(req(path), shared);
  assert.equal(metadata.status, 200);
  const data = await metadata.json();
  assert.equal(data.revision, 'd'.repeat(40));
  assert.equal(data.asset_revision, 'c'.repeat(40));
  assert.match(data.browser_files['reference.fa.gz'].url, new RegExp(`/resolve/${'c'.repeat(40)}/`));
  const taxonomy = await worker.fetch(req(path + '/taxonomy'), shared).then(r => r.json());
  assert.equal(taxonomy.version, logical);
  assert.equal(taxonomy.records[0].version, storage);
  assert.equal(taxonomy.default_version, 'R207.0');
  assert(queries.some(q => q.sql.includes('JOIN gtdb_genome_assets') && q.binds[0] === storage));
});
