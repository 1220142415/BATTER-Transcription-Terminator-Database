import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const code = readFileSync(new URL('../worker/src/worker.js',import.meta.url),'utf8');
const { directoryConditions,directoryOrder,directoryPageRows,legacyEndpointSummary,cachedPublicApi } = await import('data:text/javascript;base64,' + Buffer.from(code + '\nexport {directoryConditions,directoryOrder,directoryPageRows,legacyEndpointSummary,cachedPublicApi};').toString('base64'));
function cache() {
  const entries = new Map();
  return { async match(key) { return entries.get(key.url)?.clone(); }, async put(key,value) { entries.set(key.url,value.clone()); } };
}

test('FTS lookup and keyset pages preserve filters, ties, null sizes, both directions and arbitrary page links', async () => {
  const db = new DatabaseSync(':memory:'), priorCache=globalThis.caches;
  db.exec(readFileSync(new URL('../database/migrations/0005_genome_directory.sql',import.meta.url),'utf8'));
  db.exec("INSERT INTO hf_directory_releases VALUES('v','r','a','{}','ready')");
  const insert=db.prepare(`INSERT INTO hf_directory_genomes(version,genome_id,accession_key,organism_key,organism,source,genome_type,annotation,endpoints,predictions,training,size,phylum,class,"order",family,genus,species,search_text)
    VALUES('v',?,?,?,'fixture','source','MAG','Available',?,?,0,?,'P','','','','','',?)`);
  for(let n=0;n<153;n++)insert.run('ID_'+String(n).padStart(3,'0'),'key'+String(n>>1).padStart(3,'0'),'label'+(n%7),n%3,n%11,n%5===0?null:n%13,'id_'+String(n).padStart(3,'0')+' group'+(n%2));
  db.exec("INSERT INTO hf_directory_search(hf_directory_search) VALUES('rebuild')");
  const statements=[];
  const env={BTED_DB:{prepare:sql=>({bind:(...args)=>({all:async()=>{statements.push({sql,args});return{results:db.prepare(sql).all(...args)};}})})}};
  const request=new Request('https://bted.test/api/collections/gem/directory');
  try {
    for(const collection of ['gtdb','gem']) for(const sort of ['accession','size','predictions','endpoints','organism']) for(const direction of sort==='predictions'?['desc']:['asc','desc']) {
      for(const criteria of [{},{q:'group1'},{q:'id_037'}]) {
        globalThis.caches={default:cache()};
        const query={sort,direction,page_size:25}, {from,condition,binds}=directoryConditions('v',criteria,false,collection);
        const expected=db.prepare(`SELECT hf_directory_genomes.* FROM ${from} WHERE ${condition} ORDER BY ${directoryOrder(query,false,collection)}`).all(...binds);
        const last=Math.max(1,Math.ceil(expected.length/25));
        for(const page of [last,1,2,3,2,last].filter(p=>p<=last)) {
          const rows=await directoryPageRows(request,env,query,collection,collection+sort+direction,criteria,expected.length,page,from,condition,binds);
          assert.deepEqual(rows.map(r=>r.genome_id),expected.slice((page-1)*25,page*25).map(r=>r.genome_id),JSON.stringify({collection,sort,direction,criteria,page}));
          assert.equal(statements.at(-1).args.at(-1),0,'sequential pages and the last page should not walk an OFFSET');
        }
      }
    }
    const {from,condition,binds}=directoryConditions('v',{q:'id_037'},false,'gem');
    const plan=db.prepare(`EXPLAIN QUERY PLAN SELECT hf_directory_genomes.* FROM ${from} WHERE ${condition} ORDER BY genome_id LIMIT 3`).all(...binds);
    assert(plan.some(r=>r.detail.includes('hf_directory_search') && r.detail.includes('VIRTUAL TABLE INDEX 0:M1')));
    assert(plan.some(r=>r.detail.includes('hf_directory_genomes') && r.detail.includes('INTEGER PRIMARY KEY')));
    const scoped=directoryConditions('v',{q:'group1'},false,'gem');
    const scopedPlan=db.prepare(`EXPLAIN QUERY PLAN SELECT hf_directory_genomes.* FROM ${scoped.from} WHERE ${scoped.condition} ORDER BY genome_id LIMIT 3`).all(...scoped.binds);
    assert(scopedPlan.some(r=>r.detail.includes('hf_directory_search') && r.detail.includes('VIRTUAL TABLE INDEX 0:M1')));
    assert(scopedPlan.some(r=>r.detail.includes('hf_directory_genomes') && r.detail.includes('INTEGER PRIMARY KEY')));
    const phylumScoped=directoryConditions('v',{q:'group1',phylum:'P'},false,'gem');
    const phylumScopedPlan=db.prepare(`EXPLAIN QUERY PLAN SELECT hf_directory_genomes.* FROM ${phylumScoped.from} WHERE ${phylumScoped.condition} ORDER BY genome_id LIMIT 3`).all(...phylumScoped.binds);
    assert(phylumScopedPlan.some(r=>r.detail.includes('directory_taxonomy (version=? AND phylum=?)')));
    assert(phylumScopedPlan.some(r=>r.detail.includes('VIRTUAL TABLE INDEX 0:=M1')));
    const exactAcc=directoryConditions('v',{q:'gca_000007325.1',phylum:'P'},false,'gtdb');
    assert.equal(exactAcc.from,'hf_directory_genomes');
    assert(exactAcc.condition.includes('genome_id = ?'));
    assert(exactAcc.binds.includes('GCA_000007325.1'));
    assert(!exactAcc.condition.includes(' MATCH '));
    insert.run('GEM_OTU_3','otu3','otu3',0,1,10,'id_otu_3 otu-3');
    insert.run('GEM_OTU_30','otu30','otu30',0,1,10,'id_otu_30 otu-30');
    db.exec("INSERT INTO hf_directory_search(hf_directory_search) VALUES('rebuild')");
    const otu3=directoryConditions('v',{q:'otu-3'},false,'gem');
    const otu3Rows=db.prepare(`SELECT genome_id FROM ${otu3.from} WHERE ${otu3.condition} ORDER BY genome_id`).all(...otu3.binds);
    assert.deepEqual(otu3Rows.map(r=>r.genome_id),['GEM_OTU_3']);
    const experimental=directoryConditions('v',{q:'group1'},false,'experimental');
    assert.equal(experimental.from,'hf_directory_genomes');
    assert(!experimental.condition.includes(' MATCH '));
    const experimentalRows=db.prepare(`SELECT genome_id FROM ${experimental.from} WHERE ${experimental.condition} ORDER BY genome_id`).all(...experimental.binds);
    const expectedExperimental=db.prepare(`SELECT genome_id FROM hf_directory_genomes WHERE version=? AND instr(search_text,?)>0 ORDER BY genome_id`).all('v','group1');
    assert.deepEqual(experimentalRows,expectedExperimental);
    const phylum=directoryConditions('v',{phylum:'P'});
    const phylumPlan=db.prepare(`EXPLAIN QUERY PLAN SELECT hf_directory_genomes.* FROM ${phylum.from} WHERE ${phylum.condition} ORDER BY predictions DESC LIMIT 3`).all(...phylum.binds);
    assert(phylumPlan.some(r=>r.detail.includes('directory_taxonomy (version=? AND phylum=?)')));
    globalThis.caches=undefined;
    const rows=await directoryPageRows(request,env,{sort:'accession',direction:'asc',page_size:25},'gtdb','v',{},153,6,'hf_directory_genomes','version=?',['v']);
    assert.equal(rows.length,25);assert.equal(rows[0].genome_id,'ID_125');assert.equal(statements.at(-1).args.at(-1),3);
  } finally {globalThis.caches=priorCache;db.close();}
});

test('GEM annotation groups keep pagination, ties and filters consistent across group boundaries', async () => {
  const db = new DatabaseSync(':memory:'), previous = globalThis.caches;
  db.exec(readFileSync(new URL('../database/migrations/0005_genome_directory.sql',import.meta.url),'utf8'));
  db.exec("INSERT INTO hf_directory_releases VALUES('v','r','a','{}','ready')");
  const insert = db.prepare(`INSERT INTO hf_directory_genomes(version,genome_id,accession_key,organism_key,organism,source,genome_type,annotation,endpoints,predictions,training,phylum,class,"order",family,genus,species,search_text)
    VALUES('v',?,?,'fixture','fixture','GEM','MAG',?,0,1,0,'P','','','','','',?)`);
  for(let n=0;n<73;n++) insert.run('ID_'+String(n).padStart(3,'0'),'key'+String(n>>1).padStart(3,'0'),n%3?'Available':'Missing','id_'+String(n).padStart(3,'0')+' group'+(n%2));
  db.exec("INSERT INTO hf_directory_search(hf_directory_search) VALUES('rebuild')");
  const statements=[];
  const env={BTED_DB:{prepare:sql=>({bind:(...args)=>({
    first:async()=>{statements.push({sql,args});return db.prepare(sql).get(...args);},
    all:async()=>{statements.push({sql,args});return{results:db.prepare(sql).all(...args)};},
  })})}};
  try {
    for(const direction of ['asc','desc'])for(const criteria of [{},{q:'group1'},{annotation:'Missing'},{q:'id_050'}]){
      globalThis.caches={default:cache()};
      const {from,condition,binds}=directoryConditions('v',criteria,false,'gem');
      const expected=db.prepare(`SELECT hf_directory_genomes.* FROM ${from} WHERE ${condition} ORDER BY annotation ${direction},accession_key ASC,genome_id ASC`).all(...binds);
      const last=Math.max(1,Math.ceil(expected.length/10));
      for(const page of [1,2,5,6,last,1,2].filter(n=>n<=last)){
        const actual=await directoryPageRows(new Request('https://test/api/collections/gem/directory'),env,{sort:'annotation',direction,page_size:10},'gem','v',criteria,expected.length,page,from,condition,binds,{Available:48,Missing:25});
        assert.deepEqual(actual.map(r=>r.genome_id),expected.slice((page-1)*10,page*10).map(r=>r.genome_id),JSON.stringify({direction,criteria,page}));
      }
    }
    const pageRead=statements.find(s=>s.sql.includes('INDEXED BY directory_accession')&&s.sql.includes('LIMIT 10'));
    const plan=db.prepare('EXPLAIN QUERY PLAN '+pageRead.sql).all(...pageRead.args);
    assert(plan.some(r=>r.detail.includes('directory_accession')));
    assert(!plan.some(r=>r.detail==='USE TEMP B-TREE FOR ORDER BY'));
  } finally {globalThis.caches=previous;db.close();}
});

test('legacy summary uses matching static counts, reads only changed sources, and preserves evidence/assembly totals', async () => {
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE sources(release_version TEXT,source_id TEXT,assembly_accession TEXT,record_root TEXT,record_count INTEGER,evidence_class TEXT);
    CREATE TABLE endpoints(release_version TEXT,source_id TEXT,reference_assembly TEXT,evidence_class TEXT);
    CREATE INDEX endpoint_sources ON endpoints(release_version,source_id);
    INSERT INTO sources VALUES('v0.4.0','A','REF1','a.gff3',3,'called_endpoint'),('v0.4.0','B','REF2','b.gff3',2,'curated_record');
    INSERT INTO endpoints VALUES('v0.4.0','A','REF1','called_endpoint'),('v0.4.0','A','REF1','called_endpoint'),('v0.4.0','A','REF1','called_endpoint'),('v0.4.0','B','REF2','curated_record'),('v0.4.0','B','REF2','curated_record')`);
  const entry={assembly:'REF1',logical_path:'a.gff3',byte_size:10,sha256:'a'.repeat(64),record_count:3,evidence_class:'called_endpoint',contig_counts:{c1:2,c2:1}};
  const queries=[];
  const env={ASSETS:{fetch:async()=>Response.json({schema_version:1,release_version:'v0.4.0',sources:{A:entry}})},BTED_DB:{prepare:sql=>({bind:(...args)=>({all:async()=>{
    queries.push({sql,args});
    return {results:sql.includes('FROM assets')?[{...entry,is_public:1}]:db.prepare(sql).all(...args)};
  }})})}};
  const request=new Request('https://bted.test/api/stats'),release={release_version:'v0.4.0'};
  try {
    const result=await legacyEndpointSummary(request,env,release);
    assert.deepEqual(result,{total:5,byAssembly:{REF1:3,REF2:2},byEvidence:{called_endpoint:3,curated_record:2}});
    assert.deepEqual(queries.filter(q=>q.sql.includes('FROM endpoints')).map(q=>q.args),[['v0.4.0','B']]);
    const n=queries.length;await legacyEndpointSummary(request,env,release);assert.equal(queries.length,n);
    entry.sha256='b'.repeat(64);
    const changed={...env,BTED_DB:{...env.BTED_DB}};
    // A changed record total must trigger the source-specific query, not reuse its snapshot.
    db.exec("UPDATE sources SET record_count=4 WHERE source_id='A';INSERT INTO endpoints VALUES('v0.4.0','A','REF1','called_endpoint')");
    assert.equal((await legacyEndpointSummary(request,changed,release)).total,6);
    assert(queries.slice(n).filter(q=>q.sql.includes('FROM endpoints')).some(q=>q.args[1]==='A'));
  } finally {db.close();}
});

test('public metadata caches ignore unrelated parameters and keep source, version and invalid inputs distinct', async () => {
  const original=globalThis.caches;globalThis.caches={default:cache()};
  const env={BTED_COLLECTION_REVISION:'test'};
  try {
    for(const route of ['/api/collections','/api/usage','/api/assemblies/GCF_1.1/page-metadata','/api/collections/gtdb/GCA_1.1/config','/api/experimental-v05/assemblies/GCF_1.1/config']) {
      let n=0;const load=async()=>{n++;return Response.json({n});};
      for(const suffix of ['', '?unused=1','?v=59&unused=2'])await cachedPublicApi(new Request('https://bted.test'+route+suffix),null,load,env);
      assert.equal(n,1,route);
    }
    let n=0;const load=async()=>{n++;return Response.json({n});},base='https://bted.test/api/assemblies/GCF_1.1/jbrowse-config';
    for(const query of ['', '?source_id=A','?source_id=B','?release_version=v0.2.0'])await cachedPublicApi(new Request(base+query),null,load,env);
    assert.equal(n,4);
    const bad=await cachedPublicApi(new Request('https://bted.test/api/usage?days=bad'),null,async()=>Response.json({error:'invalid_usage_range'},{status:400}),env);
    assert.equal(bad.status,400);
  } finally {globalThis.caches=original;}
});
