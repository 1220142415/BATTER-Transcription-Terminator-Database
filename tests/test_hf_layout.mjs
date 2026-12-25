import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const worker = read('worker/src/worker.js') + '\nexport {bindGemStorage, gtdbMetadata, fixedDataReleaseManifest, fileProxy, referenceFiles, publishedMetadata, PUBLIC_ENDPOINT_COLUMNS};';
const {bindGemStorage, gtdbMetadata, fixedDataReleaseManifest, fileProxy, referenceFiles, publishedMetadata, PUBLIC_ENDPOINT_COLUMNS} =
  await import('data:text/javascript;base64,' + Buffer.from(worker).toString('base64'));
const registry = JSON.parse(read('data/registry/experimental-storage.json'));
const layout = JSON.parse(read('worker/wrangler.jsonc')).vars.BTED_HF_LAYOUT;
const base = 'https://huggingface.co/datasets/liurulong/BTED/resolve/' + layout.revision + '/';
const pin = 'a'.repeat(40), digest = 'b'.repeat(64);
const request = new Request('https://bted.test/assets/data-release.json');
const env = () => ({BTED_HF_LAYOUT:layout, BTED_D1_ONLY:'on', ASSETS:{fetch:async () => Response.json(registry)}});

test('storage aliases only move matching registered objects; source releases stay pinned', async () => {
  assert.equal(registry.revision, layout.revision);
  assert.equal(Object.values(registry.files).filter(entry => 'revision' in entry).length, 0);
  const rows = Object.entries(registry.files).map(([logical_path, entry]) => ({
    logical_path, byte_size:entry.byte_size, sha256:entry.sha256, asset_key:'test',
    origin_url:'https://huggingface.co/datasets/liurulong/terminator/resolve/' + pin + '/v0.5.0/' + logical_path
  }));
  const e = env();
  const {assets} = await fixedDataReleaseManifest(e, request, rows);
  for (const {logical_path:key} of rows) {
    const entry = registry.files[key];
    assert.equal(assets[key].url, base + entry.path);
    assert.equal(assets[key].revision, pin);
  }
  const directRows = Object.entries(registry.files).slice(0, 5).map(([logical_path, entry]) => ({
    logical_path, byte_size:entry.byte_size, sha256:entry.sha256, asset_key:'direct',
    origin_url:base + entry.path
  }));
  const directManifest = await fixedDataReleaseManifest(e, request, directRows);
  for (const {logical_path:key} of directRows) {
    const entry = registry.files[key];
    assert.equal(directManifest.assets[key].url, base + entry.path);
    assert.equal(directManifest.assets[key].revision, layout.revision);
  }
  const overrideRev = 'c'.repeat(40);
  const aliasPair = Object.entries(registry.files).find(([logical_path, entry]) => logical_path !== entry.path);
  assert.ok(aliasPair);
  const [aliasKey, aliasEntry] = aliasPair;
  const overrideRegistry = { ...registry, files: { ...registry.files, [aliasKey]: { ...aliasEntry, revision: overrideRev } } };
  const overrideEnv = { BTED_HF_LAYOUT: layout, BTED_D1_ONLY: 'on', ASSETS: { fetch: async () => Response.json(overrideRegistry) } };
  const changed = {
    logical_path: aliasKey, byte_size: aliasEntry.byte_size, sha256: aliasEntry.sha256, asset_key: 'test',
    origin_url: base.replace(layout.revision, overrideRev) + aliasEntry.path
  };
  const overrideManifest = await fixedDataReleaseManifest(overrideEnv, request, [changed]);
  assert.equal(overrideManifest.assets[aliasKey].url, changed.origin_url);
  assert.equal(overrideManifest.assets[aliasKey].revision, overrideRev);
  for (const url of [changed.origin_url.replace(overrideRev, layout.revision),
    changed.origin_url + '.tbi', changed.origin_url.replace(overrideRev, 'main')]) {
    await assert.rejects(fixedDataReleaseManifest(overrideEnv, request, [{ ...changed, origin_url: url }]));
  }
  await assert.rejects(fixedDataReleaseManifest(overrideEnv, request, [{ ...changed, hf_revision: pin }]));
  const row = rows[0];
  for (const change of [{byte_size:row.byte_size+1},{sha256:digest}]) {
    await assert.rejects(fixedDataReleaseManifest(e,request,[{...row,...change}]));
  }
  await assert.rejects(fixedDataReleaseManifest(e,request,[{...row,origin_url:row.origin_url.replace(pin,'main')}]));
  await assert.rejects(fixedDataReleaseManifest({...env(),BTED_HF_LAYOUT:{revision:pin}},request,rows));
});

test('current registrations require the pinned origin, matching companion files and verified sequence identity',async()=>{
  const e=env();
  const references=Object.entries(registry.referenceSequences);
  assert.equal(references.length,19);
  for(const [id,pair] of references){
    const rows=Object.entries(registry.files).filter(([,entry])=>entry.path.includes('/'+id+'/reference/reference.fa.gz'))
      .map(([logical_path,entry])=>({...entry,logical_path,is_public:1,assembly_accession:id,
        origin_url:logical_path===entry.path?base+logical_path:'https://huggingface.co/datasets/liurulong/terminator/resolve/'+pin+'/v0.5.0/'+logical_path}));
    const {ready,fasta,gzi}=referenceFiles(rows);
    assert.ok(ready);
    assert.equal(fasta.sha256,pair.bgzip);
    assert.notEqual(pair.input,pair.bgzip);
    assert.equal(referenceFiles(rows.filter(r=>r!==gzi)).ready,false);
    const manifest=await fixedDataReleaseManifest(e,request,rows);
    assert.equal(manifest.assets[fasta.logical_path].url,base+fasta.path);
    assert.equal(manifest.referenceSequences[id].input,pair.input);
    await assert.rejects(fixedDataReleaseManifest(e,request,[{...fasta,origin_url:base.replace(layout.revision,'main')+fasta.path}]));
  }
  const stale={logical_path:'tracks/old/endpoints.gff3',assembly_accession:'GCF_000012525.1',sha256:digest,byte_size:42,
    origin_url:'https://huggingface.co/datasets/liurulong/terminator/resolve/'+pin+'/v0.4.0/tracks/old/endpoints.gff3'};
  await assert.rejects(fixedDataReleaseManifest(e,request,[stale]));
  const metadata=publishedMetadata({files:{'metadata.json':{},'source_records.tsv':{},'samples.tsv':{}},signal_provenance_url:stale.origin_url,
    signal_conditions:[{signals:[{asset_key:'v0.4.0--'+digest,url:stale.origin_url}]}]},true);
  assert.deepEqual(Object.keys(metadata.files),['samples.tsv']);
  assert.equal(metadata.signal_provenance_url,undefined);
  assert.equal(metadata.signal_conditions[0].signals[0].url,'/api/assets/v0.4.0--'+digest);
});

test('the existing file API streams a mapped study by its registered path and preserves Range', async () => {
  const key = Object.keys(registry.files).find(k=>k.includes('/projections/') && k.endsWith('/endpoints.gff3.gz'));
  const entry=registry.files[key];
  const file={logical_path:key,sha256:entry.sha256,byte_size:entry.byte_size,hf_revision:entry.revision || pin};
  const e={...env(),BTED_DB:{prepare:()=>({bind:path=>({first:async()=>path===key?file:null})})}};
  const url=new URL('/api/experimental-v05/files',request.url);
  url.searchParams.set('path',key);
  const old=globalThis.fetch;
  try {
    globalThis.fetch=async (origin,options)=>{
      assert.equal(origin,base.replace(layout.revision,entry.revision || layout.revision)+entry.path);
      assert.equal(options.headers.range,'bytes=0-7');
      return new Response(new Uint8Array(8),{status:206,headers:{'content-range':'bytes 0-7/'+entry.byte_size}});
    };
    const response=await fileProxy(new Request(url,{headers:{range:'bytes=0-7'}}),e,url);
    assert.equal(response.status,206);
    assert.equal(response.headers.get('x-bted-revision'),file.hf_revision);
    assert.equal(response.headers.get('x-bted-sha256'),entry.sha256);
  } finally { globalThis.fetch=old; }
});

test('GTDB storage keeps the separate shared prediction pin and compatibility BED endpoint',async()=>{
  const id='GCF_000009045.1';
  const row={asset_group:'0001', asset_revision:pin,annotation:'Available',contigs:1,predictions:11};
  const e={...env(),BTED_DB:{prepare:()=>({bind:()=>({first:async()=>row})})}};
  const bundle={run:'BATTER-TPE-20261104',revision:'c'.repeat(40),count:11,contigs:['ref'],other:[]};
  for(const shared of [false,true]){
    const summary_json=JSON.stringify({gtdb_prediction_sets:shared?{[id]:bundle}:{}});
    const m=await gtdbMetadata(e,{version:layout.gtdbDirectory,summary_json},id);
    const files=m.browser_files,folder=base+'gtdb/GCF_0000/'+id+'/';
    assert.equal(files['genes.gff3.gz'].url,folder+'annotations/genes.gff3.gz');
    assert.equal(files['reference.fa.gz.fai'].url,folder+'reference/reference.fa.gz.fai');
    assert.equal(files['prediction.gff3.gz'].url,(shared?base+'experimental/'+id+'/':folder)+'predictions/prediction.gff3.gz');
    assert.equal(files['prediction.bed.gz'].url,shared?'/api/collections/gtdb/'+id+'/files/prediction.bed.gz?asset_revision='+bundle.revision:folder+'predictions/prediction.bed.gz');
    assert.equal(files['prediction.gff3.gz'].revision,shared?bundle.revision:pin);
  }
});

test('GEM uses the OTU bucket and retains missing indexes and independent annotations',()=>{
  for(const [otu,bucket] of [['OTU-3','00000-00999'],['OTU-1000','01000-01999'],['OTU-45599','45000-45999']]){
    const files={'augmentation.gff3.gz':{},'prediction.gff3.gz':{},'genes.gff3':{url:'previous'}};
    const metadata={otu_id:otu,revision:layout.gemReference,annotation:{annotation_revision:pin},browser_files:files};
    bindGemStorage(metadata,layout);
    const root=base+'gem/'+bucket+'/'+otu+'/';
    assert.equal(files['augmentation.gff3.gz'].url,root+'putative-terminators/putative.gff3.gz');
    assert.equal(files['prediction.gff3.gz'].url,root+'predictions/prediction.gff3.gz');
    assert.equal(files['augmentation.gff3.gz.tbi'],undefined);
    assert.equal(files['genes.gff3'].url,'previous');
    metadata.annotation.annotation_revision=layout.gemAnnotation;
    bindGemStorage(metadata,layout);
    assert.equal(files['genes.gff3'].url,root+'annotations/genes.gff3');
  }
});

test('new HF links use direct reads, then the matching registered fallback with Range',async()=>{
  const src=read('jbrowse-plugin/src/plugin.js');
  const snippet=src.slice(src.indexOf('const nativeFetch ='),src.indexOf('// Version-pinned data'));
  const origin='https://bted.test';
  for (const gem of [false,true]){
    const file=gem?'gem/00000-00999/OTU-3/putative-terminators/putative.gff3.gz':'experimental/GCF_000009045.1/studies/PMID_33900014/endpoints.gff3.gz';
    const fallback_url=gem?'/api/batter/source/files/augmentation.gff3.gz?revision='+pin:'/api/assets/v0.4.0--'+digest;
    const asset={url:base+file,sha256:digest,fallback_url};
    const calls=[];
    const fetch=async(input,init)=>{
      const url=input instanceof Request?input.url:String(input);
      calls.push(url);
      if(url.startsWith(base)){assert.equal(init.credentials,'omit');return new Response(null,{status:403});}
      if(url===origin+'/api/collections/gem/OTU-3')return Response.json({otu_id:'OTU-3',genome_id:'source',revision:pin,browser_files:{'augmentation.gff3.gz':asset}});
      if(url===origin+'/assets/data-release.json')return Response.json({releaseVersion:'v0.4.0',assets:{old:asset}});
      assert.equal(url,origin+fallback_url);
      assert.equal(input.headers.get('range'),'bytes=0-7');
      return new Response(new Uint8Array(8),{status:206,headers:{'x-bted-sha256':digest,'x-bted-revision':pin}});
    };
    const fetchFile=new Function('globalThis','Request','Response',snippet+'\nreturn fetchRegisteredBtedAsset;')({location:{origin},fetch},Request,Response);
    assert.equal((await fetchFile(base+file,{headers:{range:'bytes=0-7'}})).status,206);
    assert.equal(calls.length,3);
    await assert.rejects(fetchFile(base+file+'.tbi'),/403/);
  }
});

test('the public endpoint projection excludes source scores but retains coordinates and evidence',()=>{
  const fields = PUBLIC_ENDPOINT_COLUMNS.split(',').map(k=>k.trim());
  for (const k of ['end_id','source_id','pmid','biological_coordinate_1based','strand','evidence_class']) {
    assert.ok(fields.includes(k));
  }
  assert.ok(!fields.includes('signal_or_score') && !fields.includes('*'));
  assert.equal(worker.split('SELECT ${PUBLIC_ENDPOINT_COLUMNS} FROM endpoints').length-1,2);
});

test('configurable BTED_HF_LAYOUT.repo switches all three collections without leftover old repo URLs', async () => {
  const advisorRepo = 'advisor-lab/BTED';
  const advisorLayout = { ...layout, repo: advisorRepo };
  const advisorBase = `https://huggingface.co/datasets/${advisorRepo}/resolve/${advisorLayout.revision}/`;
  const advisorEnv = () => ({ BTED_HF_LAYOUT: advisorLayout, BTED_D1_ONLY: 'on', ASSETS: { fetch: async () => Response.json(registry) } });

  // fixedDataReleaseManifest
  const rows = Object.entries(registry.files).map(([logical_path, entry]) => ({
    logical_path, byte_size: entry.byte_size, sha256: entry.sha256, asset_key: 'test',
    origin_url: entry.revision
      ? `https://huggingface.co/datasets/${advisorRepo}/resolve/${entry.revision}/${entry.path}`
      : 'https://huggingface.co/datasets/liurulong/terminator/resolve/' + pin + '/v0.5.0/' + logical_path
  }));
  const { assets } = await fixedDataReleaseManifest(advisorEnv(), request, rows);
  for (const [key, entry] of Object.entries(registry.files)) {
    const expected = `https://huggingface.co/datasets/${advisorRepo}/resolve/${entry.revision || advisorLayout.revision}/${entry.path}`;
    assert.equal(assets[key].url, expected);
    assert.ok(!assets[key].url.includes('liurulong/BTED') && !assets[key].url.includes('liurulong/terminator'));
  }

  // fileProxy
  const mappedKey = Object.keys(registry.files).find(k => k.includes('/projections/') && k.endsWith('/endpoints.gff3.gz'));
  const mappedEntry = registry.files[mappedKey];
  const file = { logical_path: mappedKey, sha256: mappedEntry.sha256, byte_size: mappedEntry.byte_size, hf_revision: mappedEntry.revision || pin };
  const proxyEnv = { ...advisorEnv(), BTED_DB: { prepare: () => ({ bind: path => ({ first: async () => path === mappedKey ? file : null }) }) } };
  const proxyUrl = new URL('/api/experimental-v05/files', request.url);
  proxyUrl.searchParams.set('path', mappedKey);
  const oldFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (origin) => {
      const expected = `https://huggingface.co/datasets/${advisorRepo}/resolve/${mappedEntry.revision || advisorLayout.revision}/${mappedEntry.path}`;
      assert.equal(origin, expected);
      assert.ok(!origin.includes('liurulong/BTED') && !origin.includes('liurulong/terminator'));
      return new Response(new Uint8Array(8), { status: 206, headers: { 'content-range': 'bytes 0-7/' + mappedEntry.byte_size } });
    };
    const resp = await fileProxy(new Request(proxyUrl, { headers: { range: 'bytes=0-7' } }), proxyEnv, proxyUrl);
    assert.equal(resp.status, 206);
  } finally { globalThis.fetch = oldFetch; }

  // gtdbMetadata (normal & shared prediction)
  const gtdbId = 'GCF_000009045.1';
  const gtdbRow = { asset_group: '0001', asset_revision: pin, annotation: 'Available', contigs: 1, predictions: 11 };
  const gtdbEnv = { ...advisorEnv(), BTED_DB: { prepare: () => ({ bind: () => ({ first: async () => gtdbRow }) }) } };
  const bundle = { run: 'BATTER-TPE-20261104', revision: 'c'.repeat(40), count: 11, contigs: ['ref'], other: [] };
  for (const shared of [false, true]) {
    const summary_json = JSON.stringify({ gtdb_prediction_sets: shared ? { [gtdbId]: bundle } : {} });
    const m = await gtdbMetadata(gtdbEnv, { version: advisorLayout.gtdbDirectory, summary_json }, gtdbId);
    for (const [name, asset] of Object.entries(m.browser_files)) {
      if (shared && name === 'prediction.bed.gz') continue;
      assert.ok(asset.url.startsWith(advisorBase), `${name}: ${asset.url}`);
      assert.ok(!asset.url.includes('liurulong/BTED') && !asset.url.includes('liurulong/terminator'));
    }
  }

  // bindGemStorage
  const gemFiles = { 'augmentation.gff3.gz': {}, 'prediction.gff3.gz': {}, 'genes.gff3': {} };
  const gemMeta = { otu_id: 'OTU-3', revision: advisorLayout.gemReference, annotation: { annotation_revision: advisorLayout.gemAnnotation }, browser_files: gemFiles };
  bindGemStorage(gemMeta, advisorLayout);
  for (const [name, asset] of Object.entries(gemFiles)) {
    assert.ok(asset.url.startsWith(advisorBase + 'gem/00000-00999/OTU-3/'), `${name}: ${asset.url}`);
    assert.ok(!asset.url.includes('liurulong/BTED') && !asset.url.includes('liurulong/terminator'));
  }
});

test('invalid BTED_HF_LAYOUT.repo fails with data_release_manifest_invalid', async () => {
  const rows = Object.entries(registry.files).slice(0, 1).map(([logical_path, entry]) => ({
    logical_path, byte_size: entry.byte_size, sha256: entry.sha256, asset_key: 'test',
    origin_url: 'https://huggingface.co/datasets/liurulong/terminator/resolve/' + pin + '/v0.5.0/' + logical_path
  }));
  for (const badRepo of ['', '../bad', 'noslash']) {
    const e = { BTED_HF_LAYOUT: { ...layout, repo: badRepo }, BTED_D1_ONLY: 'on', ASSETS: { fetch: async () => Response.json(registry) } };
    await assert.rejects(
      () => fixedDataReleaseManifest(e, request, rows),
      err => err && err.code === 'data_release_manifest_invalid'
    );
  }
});

test('unified single-commit Stage 2 layout resolves both legacy and old BTED D1 rows with zero D1 writes', async () => {
  const newRepo = 'advisor-lab/BTED';
  const newRev = 'd'.repeat(40);
  const newLayout = { ...layout, repo: newRepo, revision: newRev };
  const unifiedFiles = Object.fromEntries(Object.entries(registry.files).map(([k, v]) => {
    const { revision: _r, ...rest } = v;
    return [k, rest];
  }));
  const unifiedRegistry = { ...registry, revision: newRev, files: unifiedFiles };
  const e = { BTED_HF_LAYOUT: newLayout, BTED_D1_ONLY: 'on', ASSETS: { fetch: async () => Response.json(unifiedRegistry) } };

  const legacyPair = Object.entries(registry.files).find(([k, entry]) => k !== entry.path);
  const btedPair = Object.entries(registry.files).find(([k, entry]) => k === entry.path);
  assert.ok(legacyPair && btedPair);

  const [legacyKey, legacyEntry] = legacyPair;
  const [btedKey, btedEntry] = btedPair;
  const legacyRow = {
    logical_path: legacyKey, byte_size: legacyEntry.byte_size, sha256: legacyEntry.sha256, asset_key: 'legacy',
    origin_url: 'https://huggingface.co/datasets/liurulong/terminator/resolve/' + pin + '/v0.5.0/' + legacyKey
  };
  const btedRow = {
    logical_path: btedKey, byte_size: btedEntry.byte_size, sha256: btedEntry.sha256, asset_key: 'bted47',
    origin_url: 'https://huggingface.co/datasets/liurulong/BTED/resolve/47fd824802985aa52a69d56a9ad224004854fe17/' + btedEntry.path
  };
  const { assets } = await fixedDataReleaseManifest(e, request, [legacyRow, btedRow]);
  assert.equal(assets[legacyKey].url, `https://huggingface.co/datasets/${newRepo}/resolve/${newRev}/${legacyEntry.path}`);
  assert.equal(assets[btedKey].url, `https://huggingface.co/datasets/${newRepo}/resolve/${newRev}/${btedEntry.path}`);
  assert.equal(assets[btedKey].revision, newRev);

  // Security checks still reject main, mismatched path, wrong sha256, and wrong byte_size.
  await assert.rejects(() => fixedDataReleaseManifest(e, request, [{ ...btedRow, origin_url: btedRow.origin_url.replace('47fd824802985aa52a69d56a9ad224004854fe17', 'main') }]));
  await assert.rejects(() => fixedDataReleaseManifest(e, request, [{ ...btedRow, origin_url: btedRow.origin_url.replace(btedEntry.path, legacyEntry.path) }]));
  await assert.rejects(() => fixedDataReleaseManifest(e, request, [{ ...btedRow, sha256: digest }]));
  await assert.rejects(() => fixedDataReleaseManifest(e, request, [{ ...btedRow, byte_size: btedEntry.byte_size + 1 }]));
});

test('plugin fallback and downloadUrl accept relocated repo across Experimental, GTDB, and GEM 40-hex URLs', async () => {
  const src = read('jbrowse-plugin/src/plugin.js');
  const snippet = src.slice(src.indexOf('const nativeFetch ='), src.indexOf('// Version-pinned data'));
  const pluginMod = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
  const origin = 'https://bted.test';
  const advisorBase = 'https://huggingface.co/datasets/advisor-lab/BTED/resolve/' + 'e'.repeat(40) + '/';
  const expFile = 'experimental/GCF_000009045.1/studies/PMID_33900014/endpoints.gff3.gz';
  const gtdbFile = 'gtdb/GCF_0000/GCF_000009045.1/predictions/prediction.gff3.gz';
  const gemFile = 'gem/00000-00999/OTU-3/putative-terminators/putative.gff3.gz';

  globalThis.window = { location: { origin, href: origin + '/jbrowse/index.html', search: '' } };
  try {
    for (const file of [expFile, gtdbFile, gemFile]) {
      assert.equal(pluginMod.downloadUrl(advisorBase + file), advisorBase + file);
      assert.equal(pluginMod.downloadUrl((advisorBase + file).replace('e'.repeat(40), 'main')), '');
      assert.equal(pluginMod.downloadUrl((advisorBase + file).replace('huggingface.co', 'evil.example')), '');
    }
  } finally { delete globalThis.window; }

  for (const mode of ['exp', 'gem']) {
    const file = mode === 'gem' ? gemFile : expFile;
    const fallback_url = mode === 'gem' ? '/api/batter/source/files/augmentation.gff3.gz?revision=' + pin : '/api/assets/v0.4.0--' + digest;
    const asset = { url: advisorBase + file, sha256: digest, fallback_url };
    const calls = [];
    const fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      calls.push(url);
      if (url.startsWith(advisorBase)) { assert.equal(init.credentials, 'omit'); return new Response(null, { status: 403 }); }
      if (url === origin + '/api/collections/gem/OTU-3') return Response.json({ otu_id: 'OTU-3', genome_id: 'source', revision: pin, browser_files: { 'augmentation.gff3.gz': asset } });
      if (url === origin + '/assets/data-release.json') return Response.json({ releaseVersion: 'v0.4.0', assets: { old: asset } });
      assert.equal(url, origin + fallback_url);
      assert.equal(input.headers.get('range'), 'bytes=0-7');
      return new Response(new Uint8Array(8), { status: 206, headers: { 'x-bted-sha256': digest, 'x-bted-revision': pin } });
    };
    const fetchFile = new Function('globalThis', 'Request', 'Response', snippet + '\nreturn fetchRegisteredBtedAsset;')({ location: { origin }, fetch }, Request, Response);
    assert.equal((await fetchFile(advisorBase + file, { headers: { range: 'bytes=0-7' } })).status, 206);
    assert.equal(calls.length, 3);
  }

  // GTDB pass-through applies omit/no-referrer without claiming a legacy fallback.
  const gtdbCalls = [];
  const gtdbFetch = async (input, init) => {
    gtdbCalls.push({ url: String(input), init });
    return new Response(new Uint8Array(4), { status: 200 });
  };
  const fetchGtdb = new Function('globalThis', 'Request', 'Response', snippet + '\nreturn fetchRegisteredBtedAsset;')({ location: { origin }, fetch: gtdbFetch }, Request, Response);
  assert.equal((await fetchGtdb(advisorBase + gtdbFile)).status, 200);
  assert.equal(gtdbCalls.length, 1);
  assert.equal(gtdbCalls[0].init.credentials, 'omit');
  assert.equal(gtdbCalls[0].init.referrerPolicy, 'no-referrer');
});
