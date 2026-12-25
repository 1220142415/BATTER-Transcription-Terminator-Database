import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const code = readFileSync(new URL("../worker/src/worker.js", import.meta.url), "utf8");
const { default: worker, applyD1Descriptions, experimentalMetadataTsv } = await import(`data:text/javascript;base64,${Buffer.from(code + "\nexport { applyD1Descriptions, experimentalMetadataTsv };").toString("base64")}`);

test('public TSV limits fields while preserving source, sample and projection provenance', () => {
  const source = {source_id:'S1',publication_pmid:'123',assembly_accession:'GCF_123.1',assay_family:'Term-seq',record_count:0,
    evidence_class:'author_called_endpoint',release_status:'published_standardized',
    publication:{paper_title:'Title\twith\nwhitespace',doi:'10.example/paper',published_year:2026,citation:{authors:'A; B'}},
    metadata:{candidate_id:'internal-candidate',author_signal_review:'internal-review',source_tables_verified:['internal-file'],
      future_private_field:'internal-future',files:{gff3:'/private/file'},conditions:'37 C',replicate_label:'Two replicates',
      scientific_caveat:'Source-specific detection threshold',coordinate_review_status:'unverified',raw_accessions:['GSE123'],reused_data_accessions:['GSE456'],
      raw_data_links:[{accession:'GSE123',url:'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE123',role:'primary_3prime',review:'internal-review'}],
      samples:[{assay:'Term-seq',condition:'37 C',replicate:'1',run_accession:'SRR123',candidate_id:'internal-candidate',source_file:'/private/file',source_row_1based:4}]}};
  const projected={...source,source_id:'projection_S1',assembly_accession:'GCF_123.2',coordinate_projection:{method:'UCSC liftOver',source_assembly:'GCF_123.1'}};
  const data={assembly:{},sources:[source],projected_studies:[projected]},before=structuredClone(data);
  const tsv=experimentalMetadataTsv(data), [header,...lines]=tsv.trimEnd().split('\n'),keys=header.split('\t');
  const rows=lines.map(line=>Object.fromEntries(keys.map((key,i)=>[key,line.split('\t')[i] || ''])));
  assert.equal(keys.length,21); assert.doesNotMatch(header,/source_id|gtdb_r207_|taxonomy_version|taxonomy_retrieved_at|taxonomy_source_url/);
  assert(!keys.includes('evidence_class'));
  assert(!keys.includes('taxonomy_status'));
  assert.equal(rows.length,2);
  assert.equal(rows[0].record_count,'0');assert.equal(rows[0].conditions,'37 C');assert.equal(rows[0].genotype,'');
  assert.equal(rows[0].title,'Title with whitespace');assert.equal(rows[0].authors,'A; B');assert.equal(rows[0].doi,'10.example/paper');
  assert.doesNotMatch(tsv,/raw_data|reused_data|GSE123|GSE456|SRR123/);
  assert.equal(rows[0].scientific_caveat,'Source-specific detection threshold Independent verification of the original coordinate convention is not recorded.');
  assert.deepEqual(JSON.parse(rows[0].samples),[{assay:'Term-seq',condition:'37 C',replicate:'1'}]);
  assert.equal(rows[1].coordinate_processing,'UCSC liftOver');assert.equal(rows[1].original_reference,'GCF_123.1');
  assert.equal(rows[1].assembly,'GCF_123.2');
  assert.doesNotMatch(tsv,/internal-|\/private\/|candidate_id|source_row_1based|release_status|source_tables_verified/);
  assert.equal(experimentalMetadataTsv({assembly:{},sources:[]}).split('\n')[0],header);
  assert.deepEqual(data,before);
});

test("experimental assembly display helpers pass through D1 names without accession overrides", () => {
  const source = readFileSync(new URL("../site/assets/experimental-assemblies.js", import.meta.url), "utf8");
  const window = {};
  new Function("window", source)(window);
  const display = window.BTEDExperimentalAssemblies;
  assert.equal(display.displayName("GCF_000005845.1", "Fallback A"), "Fallback A");
  assert.equal(display.displayName("GCF_000005845.2", "Fallback B"), "Fallback B");
  assert.equal(display.strainName("GCF_000750555.1", "Strain C"), "Strain C");
  assert.equal(display.displayName("GCF_000195955.2", "Fallback D"), "Fallback D");
  assert.equal(display.strainName("GCF_000277735.2", "Strain E"), "Strain E");
});

function fixture(predictionCount=0) {
  const id = "GCF_000009765.2";
  const source = { source_id: "S1", release_version: "v0.4.0", assembly_accession: id, publication_pmid: "123", record_count: 2,
    release_status: "published_standardized", assay_family: "Term-seq", evidence_class: "author_called_endpoint",
    record_root: `genomes/${id}/studies/PMID_123/endpoints.gff3.gz`,
    metadata_json: JSON.stringify({ assay: "Term-seq", sample_strain: "Reviewed strain", raw_data_accessions: "GSE123" }) };
  const paper = { pmid: "123", paper_title: "D1 paper", published_year: 2026, doi: "10.123/example", citation_json: '{"authors":"A; B"}' };
  const assembly = { accession: id, organism_name: "D1 organism", strain: "D1 reference", prediction_count:predictionCount,prediction_run:'BATTER-TPE-20261014' };
  const assets=[{ asset_key:"registered-file", sha256:"a".repeat(64), logical_path:source.record_root, asset_kind:"gff3",byte_size:128,source_id:'S1' },
    ...['prediction.bed','prediction.gff3.gz'].map(name=>({asset_key:name,logical_path:`genomes/experimental-only/${id}/predictions/${assembly.prediction_run}/${name}`,is_public:1}))];
  const track = { source_id: "S1", is_public: 1, metadata_json: '{}' };
  const queries = [];
  const release = { release_version: "v0.4.0", is_current: 1 };
  const env = { ASSETS: { fetch() { throw new Error("Live metadata must never read a TSV or static manifest"); } }, BTED_DB: { prepare(sql) {
    queries.push(sql);
    return { bind(...params) { return {
      async first() {
        if (sql.includes('FROM bted_collections')) return { version:'2'.repeat(24),summary_json:'{}',taxonomy_system:'ncbi',taxonomy_version:'' };
        if (sql.includes("FROM release_versions")) return release;
        if (sql.includes("FROM assemblies")) return params[1] === id ? assembly : null;
        if (sql.includes("SELECT genome_id,predictions")) return {genome_id:id,predictions:predictionCount};
        if (sql.includes("SELECT d.*")) return { genome_id: id, phylum: "D1 phylum", source: "NCBI RefSeq",predictions:predictionCount };
        throw new Error(sql);
      },
      async all() {
        if (sql.includes('FROM bted_taxonomy_records')) return {results:[{version:'2'.repeat(24),genome_id:id,system:'ncbi',taxonomy_version:'',status:'verified',tax_id:227882,phylum:'D1 phylum',species:'NCBI species',source_url:'https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=227882',retrieved_at:'2026-10-22',evidence_json:'{}'}]};
        if (sql.includes("FROM source_accessions")) return { results: [{ source_id: "S1", external_url: "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE123" }] };
        if (sql.includes("FROM publications")) return { results: [paper] };
        if (sql.includes("FROM sources")) return { results: [source] };
        if (sql.includes("FROM tracks")) return { results: [track] };
        if (sql.includes("FROM contigs")) return { results: [{ contig_accession: "chr", length_bp: 100 }] };
        if (sql.includes("FROM assets")) return { results: assets };
        throw new Error(sql);
      },
    }; } };
  } } };
  return { id, env, source, paper, queries, assets };
}

test('registered predictions are separate from study records and ZIP, with D1 download links',async()=>{
 const f=fixture(9),request=new Request(`https://bted.test/api/assemblies/${f.id}/page-metadata`);
 const data=await (await worker.fetch(request,f.env)).json();
 assert.equal(data.record_count,2);assert.equal(data.predictions.count,9);
 assert.equal(data.predictions.reference_scope,'experimental');
 assert.deepEqual(data.predictions.downloads.map(r=>r.url),['/api/assets/prediction.bed','/api/assets/prediction.gff3.gz']);
 assert(data.downloads.every(r=>!r.url.includes('prediction')));
 f.assets.pop();
 assert.equal((await worker.fetch(request,f.env)).status,503);
});

test('experimental collection config retains predictions and signals without importing training tracks',async()=>{
 const f=fixture(9);
 const tracks=['reference','endpoint','signal','prediction','augmentation'].map(kind=>({trackId:kind,adapter:{uri:`fixed-${kind}`},metadata:{btedAbout:{kind}}}));
 const config={tracks,defaultSession:{views:[{tracks:tracks.map(t=>({type:'FeatureTrack',configuration:t.trackId}))}]},metadata:{}};
 f.env.ASSETS={fetch:async()=>Response.json(config)};
 const response=await worker.fetch(new Request(`https://bted.test/api/collections/experimental/${f.id}/config`),f.env);
 assert.equal(response.status,200);const data=await response.json();
 assert.deepEqual(data.tracks.map(t=>t.trackId),['reference','endpoint','signal','prediction']);
 assert.deepEqual(data.tracks.find(t=>t.trackId==='prediction').adapter.endpointAdapter,{uri:'fixed-prediction'});
 assert.equal(data.defaultSession.views[0].tracks.at(-1).configuration,'prediction');
});

test('experimental details and TSV agree on the published method name', async () => {
  const f = fixture();
  f.source.assay_family = 'RNA-oligo 3′-end-seq';
  const base = `https://bted.example/api/assemblies/${f.id}/`;
  const page = await (await worker.fetch(new Request(base + 'page-metadata'), f.env)).json();
  assert.equal(page.sources[0].assay_family, '3′ end-mapping');
  const tsv = await (await worker.fetch(new Request(base + 'metadata.tsv'), f.env)).text();
  assert.match(tsv, /\t3′ end-mapping\t/);
  assert.equal(f.source.assay_family, 'RNA-oligo 3′-end-seq');
});

test("study metadata and ZIP manifest query D1 without static files, including refreshed values", async () => {
  const f = fixture();
  const request = new Request(`https://bted.example/api/assemblies/${f.id}/page-metadata`);
  let response = await worker.fetch(request, f.env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-bted-metadata-source"), "d1");
  let data = await response.json();
  assert.equal(data.sources[0].assay_family, "Term-seq");
  assert.equal(data.sources[0].publication.paper_title, "D1 paper");
  assert.equal(data.record_count, 2);
  assert.equal(data.assembly.classifications.default_system,'ncbi');
  assert.equal(data.assembly.classifications.records[0].tax_id,227882);
  assert.deepEqual(data.downloads.map(({path,url})=>({path,url})), [
    { path: `${f.id}/metadata.tsv`, url: `/api/assemblies/${f.id}/metadata.tsv` },
    { path: `${f.id}/studies/PMID_123/endpoints.gff3.gz`, url: "/api/assets/registered-file?sha256=" + "a".repeat(64) },
  ]);
  assert.equal(data.downloads[1].bytes,128);
  assert.equal(data.downloads[1].pmid,'123');
  const initialTsv=await worker.fetch(new Request(`https://bted.example/api/assemblies/${f.id}/metadata.tsv`),f.env);
  assert.equal(data.downloads[0].bytes,(await initialTsv.arrayBuffer()).byteLength);
  f.source.assay_family = "D1 changed assay"; f.paper.paper_title = "D1 changed title";
  data = await (await worker.fetch(request, f.env)).json();
  assert.equal(data.sources[0].assay_family, "D1 changed assay");
  const tsv = await worker.fetch(new Request(`https://bted.example/api/assemblies/${f.id}/metadata.tsv`), f.env);
  assert.equal(tsv.headers.get("cache-control"), "no-store");
  const text = await tsv.text();
  assert.match(text, /D1 changed assay/); assert.match(text, /D1 changed title/); assert.doesNotMatch(text, /dRNA-seq|sample_strain|Reviewed strain/);
  assert.match(text,/taxonomy_system/); assert.match(text,/NCBI species/);
  assert(f.queries.some(sql => sql.includes('d.version=? AND d.genome_id=?')));
  assert(f.queries.every(sql => !sql.includes('ORDER BY r.rowid DESC')));
  assert(f.queries.every(sql => !/endpoints|hf_runtime_genomes/.test(sql)));
});

test("unknown assembly returns 404, failed D1 returns 503 instead of old metadata", async () => {
  const f = fixture();
  assert.equal((await worker.fetch(new Request("https://bted.example/api/assemblies/GCF_999.1/page-metadata"), f.env)).status, 404);
  const original = f.env.BTED_DB.prepare;
  f.env.BTED_DB.prepare = sql => { if (sql.includes("FROM assemblies")) throw new Error("offline"); return original(sql); };
  const response = await worker.fetch(new Request(`https://bted.example/api/assemblies/${f.id}/page-metadata`), f.env);
  assert.equal(response.status, 503); assert.equal(response.headers.get("cache-control"), "no-store");
});

test("JBrowse descriptions use current D1 while coordinates and data adapters stay intact", async () => {
  const f = fixture();
  const config = { tracks: [{ adapter: { type: "Gff3Adapter", gffLocation: { uri: "fixed-coordinate-file" } },
    metadata: { source_id: "S1", raw_data_links: "https://old.example", btedAbout: { kind: "endpoint", raw_data_url: "https://old.example", assay: "Term-seq / dRNA-seq", title: "old", record_count: 999 } } }] };
  const adapter = structuredClone(config.tracks[0].adapter);
  await applyD1Descriptions(config, f.env, f.id);
  const about = config.tracks[0].metadata.btedAbout;
  assert.equal(about.assay, "Term-seq"); assert.equal(about.title, "D1 paper"); assert.equal(about.record_count, 2);
  assert.equal(about.raw_data_url, "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE123");
  assert.equal(config.tracks[0].metadata.raw_data_links, about.raw_data_url);
  assert.deepEqual(config.tracks[0].adapter, adapter);
});

test("production D1-only mode never falls back to HF metadata when misconfigured", async () => {
  for (const path of ["/api/batter-catalogue", "/api/batter/GCF_000009765.2"]) {
    const response = await worker.fetch(new Request('https://bted.example' + path), { BTED_D1_ONLY: 'on' });
    assert.equal(response.status,503);
    assert.equal((await response.json()).error,'d1_metadata_not_configured');
  }
});


test('audit-only reference metadata retains its explicitly pinned D1 registration after collection exclusion', async () => {
  const f=fixture(9), original=f.env.BTED_DB.prepare;
  f.source.release_status='audit_only'; f.source.record_count=0;
  f.env.BTED_DB.prepare=sql=>({bind(...params){const statement=original(sql).bind(...params);
    if(sql.includes('FROM bted_collections'))return {...statement, async first(){return {...await statement.first(),version:'6'.repeat(24),summary_json:JSON.stringify({reference_registry_version:'5'.repeat(24)})};}};
    if(sql.includes('SELECT d.*'))return {...statement, async first(){return params[0]==='5'.repeat(24)?statement.first():null;}};
    return statement;
  }});
  const response=await worker.fetch(new Request(`https://bted.test/api/assemblies/${f.id}/page-metadata`),f.env);
  assert.equal(response.status,200);
  const data=await response.json();assert.equal(data.record_count,0);assert.equal(data.study_count,0);assert.equal(data.predictions.count,9);
  assert.equal(data.sources[0].release_status,'audit_only');assert.equal(data.assembly.classifications.records[0].species,'NCBI species');
});


test("D1 descriptions normalize raw accession aliases and merge registered source accessions", async () => {
  const cases = [
    { raw_data_accessions: "GSE123; SRR456, GSE123", interpretation_note: "Preferred", termination_interpretation_note: "Fallback" },
    { raw_data_accessions: ["GSE123", "SRR456", "GSE123"] },
    { raw_accessions: ["GSE123", "SRR456"] },
    { raw_accessions: "GSE123;SRR456" },
    { original_experiment_accessions: ["GSE123", "SRR456"] },
    { original_experiment_accessions: "GSE123, SRR456", termination_interpretation_note: "Fallback" },
    {},
  ];
  for (const metadata of cases) {
    const f = fixture();
    f.source.metadata_json = JSON.stringify(metadata);
    f.source.known_limitations = "Source limitation";
    const prepare = f.env.BTED_DB.prepare;
    f.env.BTED_DB.prepare = sql => sql.includes("FROM source_accessions") ? { bind() { return { async all() {
      return { results: [
        { source_id: "S1", accession: "PRJEB40918", external_url: "https://www.ebi.ac.uk/ena/browser/view/PRJEB40918" },
        { source_id: "S1", accession: "PRJEB40918", external_url: "https://www.ebi.ac.uk/ena/browser/view/PRJEB40918" },
        { source_id: "S1", accession: "", external_url: "" },
        { source_id: "S2", accession: "GSE999", external_url: "https://example.test/GSE999" },
      ] };
    } }; } } : prepare(sql);
    const adapter = { type: "Gff3Adapter", gffLocation: { uri: "fixed-coordinate-file" } };
    const config = { tracks: ["endpoint", "signal"].map(kind => ({ adapter: structuredClone(adapter),
      metadata: { source_id: "S1", btedAbout: { kind } } })) };
    await applyD1Descriptions(config, f.env, f.id);
    const expected = Object.keys(metadata).some(key => /accessions$/.test(key)) ? "GSE123, SRR456, PRJEB40918" : "PRJEB40918";
    for (const track of config.tracks) {
      assert.equal(track.metadata.raw_data_accessions, expected);
      assert.equal(track.metadata.btedAbout.raw_data_accessions, expected);
      assert.equal(track.metadata.raw_data_links, "https://www.ebi.ac.uk/ena/browser/view/PRJEB40918");
      assert.equal(track.metadata.btedAbout.raw_data_url, track.metadata.raw_data_links);
      assert.equal(track.metadata.btedAbout.limitations, metadata.interpretation_note || metadata.termination_interpretation_note || "Source limitation");
      assert.deepEqual(track.adapter, adapter);
    }
  }
});

test("D1 descriptions merge grouped source accessions without changing sample-specific signal metadata", async () => {
  const f = fixture(), prepare = f.env.BTED_DB.prepare;
  const second = { ...f.source, source_id: "S2", record_count: 3,
    metadata_json: JSON.stringify({ raw_accessions: ["SRR456", "GSE123"] }) };
  f.env.BTED_DB.prepare = sql => sql.includes("FROM sources") && !sql.includes("FROM source_accessions") ? { bind() { return {
    async all() { return { results: [f.source, second] }; },
  }; } } : sql.includes("FROM tracks") ? { bind() { return { async all() { return { results: [{
    metadata_json: JSON.stringify({ signal_sample: { sample_id: "GSM123", assay: "Term-seq", conditions: "C1", coverage: "C2" } }),
  }] }; } }; } } : prepare(sql);
  const config = { tracks: [
    { metadata: { source_ids: ["S1", "S2"], btedAbout: { kind: "endpoint" } } },
    { metadata: { source_id: "S1", btedAbout: { kind: "signal", sample_id: "GSM123" } } },
  ] };
  await applyD1Descriptions(config, f.env, f.id);
  assert.equal(config.tracks[0].metadata.raw_data_accessions, "GSE123, SRR456");
  assert.equal(config.tracks[0].metadata.btedAbout.record_count, 5);
  assert.equal(config.tracks[1].metadata.btedAbout.raw_data_accessions, "GSM123");
  assert.equal(config.tracks[1].metadata.btedAbout.raw_data_url, "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM123");
});

test("the experimental TSV uses the current conditions directly from D1", async () => {
  const rows = ['Reviewed conditions', 'Later revision'].map((conditions, i) =>
    ({assembly: 'GCF_000009725.1', pmid: String(i+1), conditions}));
  const payload = JSON.stringify(rows);
  const env = {BTED_CURATED_METADATA:'on',
    BTED_DB:{prepare:()=>({bind:()=>({first:async()=>({payload})})})}};
  const response = await worker.fetch(new Request('https://bted.example/assets/experimental-metadata.tsv'),env);
  assert.deepEqual((await response.text()).trim().split('\n').slice(1).map(r=>r.split('\t')[2]),
    rows.map(r=>r.conditions));
});

test("unified genome TSVs partition the curated bulk table and track archives exclude related projects", async () => {
  const {curatePage, curateTracks, experimentalMetadataTsv} = await import('data:text/javascript;base64,' +
    Buffer.from(code + '\nexport {curatePage, curateTracks, experimentalMetadataTsv};').toString('base64'));
  const bulk = readFileSync(new URL('../data/registry/experimental-metadata.tsv', import.meta.url),'utf8');
  const roles = readFileSync(new URL('../site/assets/archive-roles.json', import.meta.url),'utf8');
  const counts = JSON.parse(readFileSync(new URL('../worker/wrangler.jsonc', import.meta.url),'utf8')).vars.BTED_STUDY_COUNTS;
  const env = {BTED_STUDY_COUNTS:counts, BTED_CURATED_METADATA:'on', BTED_DB:{prepare:()=>({bind:name=>({first:async()=>({
    payload:name.endsWith('.json') ? roles : JSON.stringify(lines.map(line=>{
      const values=line.split('\t');
      return Object.fromEntries(header.split('\t').map((key,i)=>[key,values[i]]));
    }))
  })})})}};
  const [header,...lines] = bulk.replace(/\r?\n$/, "").split(/\r?\n/);
  const fields = header.split('\t');
  const publicRow = line => line.split('\t').filter((_,i)=>!['raw_data_accessions','sample_strain'].includes(fields[i])).join('\t');
  const download = await worker.fetch(new Request('https://bted.example/assets/experimental-metadata.tsv'),env);
  assert.equal(download.status,200);
  assert((await download.text()) === [header,...lines].map(publicRow).join('\n')+'\n');
  const groups = Map.groupBy(lines, line=>line.split('\t')[6]);
  for (const [accession, expected] of groups) {
    const reference_status={status:'unified'};
    const sources=expected.map(line=>({publication_pmid:line.split('\t')[0],record_count:counts[accession+':'+line.split('\t')[0]]?.raw ?? Number(line.split('\t')[9]),
      release_status:'published_standardized',metadata:{raw_data_accessions:'old',conditions:'pooled samples'}}));
    const page=await curatePage({assembly:{accession},reference_status,sources,projected_studies:[]},env);
    const published = [header,...expected].map(line=>{
      const fields=line.split('\t'), entry=counts[accession+':'+fields[0]];
      if(entry) {
        assert.equal(Number(fields[9]),entry.unique);
        assert.equal(page.publication_counts[fields[0]],entry.unique);
      }
      return publicRow(line);
    }).join('\n')+'\n';
    assert(experimentalMetadataTsv(page)===published, accession);
    const tracks=sources.map(s=>({metadata:{btedAbout:{kind:'endpoint',pmid:s.publication_pmid}}}));
    const signal={kind:'signal',pmid:sources[0].publication_pmid,conditions:'Signal sample only'};
    tracks.push({metadata:{btedAbout:signal}});
    await curateTracks({tracks,metadata:{reference_status}},env,accession);
    assert.equal(signal.conditions,'Signal sample only');
    for (const [i,s] of sources.entries()) {
      const conditions=expected[i].split('\t')[fields.indexOf('conditions')];
      assert(conditions.trim(),accession+':'+s.publication_pmid);
      assert.doesNotMatch(conditions, /\bpool(?:ed|ing)\b|TTSs not separated/i);
      assert.equal(s.metadata.conditions,conditions);
      assert.equal(tracks[i].metadata.btedAbout.conditions,conditions);
      if (!s.metadata.related_archives) continue;
      const raw=expected[i].split('\t')[12], about=tracks[i].metadata.btedAbout;
      assert.equal(s.metadata.raw_data_accessions,raw);
      assert.equal(about.raw_data_accessions,raw);
      for (const link of about.related_archives) assert(!raw.split(';').includes(link.accession));
      if (about.pmid==='40586304') assert.equal(about.sequencing_origin,'reused');
    }
  }
});
