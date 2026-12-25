import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const code = readFileSync(new URL('../worker/src/worker.js', import.meta.url), 'utf8');
const { default: worker } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const version = 'a'.repeat(24), storage = 'b'.repeat(24), revision = 'c'.repeat(40);
const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../database/migrations/0005_genome_directory.sql', import.meta.url), 'utf8'));
db.exec(readFileSync(new URL('../database/migrations/0009_collections.sql', import.meta.url), 'utf8'));
db.exec('CREATE TABLE hf_genome_metadata(revision TEXT,genome_id TEXT,catalogue_row_json TEXT)');
const entries = [
  ['IMG', 'MAG', 'Available', 'Z9', 'C1', 'O1', 'Alpha', 0, 5, 1],
  ['IMG', 'SAG', 'Missing', 'P2', 'C2', 'O2', 'Beta', 0, 5, 0],
  ['NCBI RefSeq', 'isolate', 'Available', 'Z9', 'C1', 'O1', 'Alpha', 7, 0, 0],
  ['GEM', 'MAG', 'Missing', 'P3', 'C3', 'O3', 'Gamma', 0, 5, 0],
  ['NCBI RefSeq', 'isolate', 'Missing', 'P2', 'C2', 'O2', 'Beta', 2, 5, 0],
  ['IMG', 'MAG', 'Missing', 'Z9', 'C1', 'OX', 'Alpha auxiliary', 0, 0, 1],
];
const summary = { total: 6, sources: ['GEM', 'IMG', 'NCBI RefSeq'], phyla: ['P2', 'P3', 'Z9'],
  storage_version: storage, counts: { source: { GEM: 1, IMG: 3, 'NCBI RefSeq': 2 },
    genome_type: { MAG: 3, SAG: 1, isolate: 2 }, annotation: { Available: 2, Missing: 4 },
    phylum: { Z9: 3, P2: 2, P3: 1 }, dataset: { experimental: 2, prediction: 4, augmentation: 2 } } };
db.prepare('INSERT INTO hf_directory_releases VALUES(?,?,?,?,?)').run(storage, revision, 'original', '{}', 'loading');
db.prepare('INSERT INTO hf_directory_releases VALUES(?,?,?,?,?)').run(version, revision, 'original', JSON.stringify(summary), 'ready');
db.prepare('INSERT INTO bted_collections VALUES(?,?,?,?,?,?,?)').run('gem', version, 'GEM', 'GTDB R89 (GEM)', '', 6, 0);
for (const [index, [source, type, annotation, phylum, cl, order, name, endpoints, predictions, training]] of entries.entries()) {
  const id = `GCF_TEST${index}.1`;
  const lineage = `p__${phylum};c__${cl};o__${order};f__F${order};g__G${order};s__Species ${order}`;
  const record = [id, '000', `OTU-${index}`, name, type, training, 0, 0, 0, annotation === 'Available' ? 'matched' : 'unavailable', predictions, lineage, source];
  db.prepare('INSERT INTO hf_directory_genomes(version,genome_id,accession_key,organism_key,organism,source,genome_type,annotation,endpoints,predictions,training,phylum,class,"order",family,genus,species,search_text) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(storage, id, id, name, name, source, type, annotation, endpoints, predictions, training, phylum, cl, order, `F${order}`, `G${order}`, `Species ${order}`, `${id} ${name}`.toLowerCase());
  db.prepare('INSERT INTO hf_genome_metadata VALUES(?,?,?)').run(revision, id, JSON.stringify(record));
}
db.exec("INSERT INTO hf_directory_search(hf_directory_search) VALUES('rebuild')");
const queries = [];
const env = { BTED_METADATA_REVISION: revision,
  ASSETS: { fetch: async () => Response.json({ version, reference_revision: revision, annotation_revision: 'original' }) },
  BTED_DB: { prepare: sql => ({ bind: (...binds) => ({
    first: async () => { queries.push({ sql, binds }); return db.prepare(sql).get(...binds); },
    all: async () => { queries.push({ sql, binds }); return { results: db.prepare(sql).all(...binds) }; },
  }) }) } };
async function query(params) {
  const response = await worker.fetch(new Request('https://bted.example/api/collections/gem/directory?' + new URLSearchParams({ v: version, ...params })), env);
  assert.equal(response.status, 200);
  return response.json();
}

test('source, dataset, annotation and taxonomy constrain each other using indexed scoped facets', async () => {
  const all = await query({});
  assert.deepEqual(all.facets.source, summary.sources);
  assert.deepEqual(all.facets.phylum, ['Z9', 'P2', 'P3'], 'initial phyla use counts rather than names');
  assert.equal(queries.filter(q => q.sql.includes('json_group_array')).length, 0, 'initial menus reuse the published summary');
  const img = await query({ source: 'IMG' });
  assert.equal(img.total, 3);
  assert.deepEqual(img.facets.phylum, ['Z9', 'P2']);
  assert.deepEqual(img.facets.genome_type, ['MAG', 'SAG']);
  assert.deepEqual(img.facets.annotation, ['Available', 'Missing']);
  assert.deepEqual(img.facets.dataset, ['prediction', 'augmentation']);
  assert.deepEqual(img.facets.source, summary.sources, 'source alternatives ignore only their own selection');
  const aggregates = queries.filter(q => q.sql.includes('json_group_array'));
  assert.equal(aggregates.length, 1, 'menus with the same scope share one aggregate scan');
  assert.deepEqual(aggregates[0].binds, [storage, 'IMG']);
  const plan = db.prepare('EXPLAIN QUERY PLAN ' + aggregates[0].sql).all(...aggregates[0].binds);
  assert(plan.some(row => row.detail.includes('directory_source')));
  assert.equal(queries.filter(q => q.sql.includes('GROUP BY +phylum')).length, 1);
  await query({ source: 'IMG', sort: 'organism', direction: 'asc', page: '2' });
  assert.equal(queries.filter(q => q.sql.includes('json_group_array')).length, 1, 'sorting and pagination reuse facets');
  assert.equal(queries.filter(q => q.sql.includes('GROUP BY +phylum')).length, 1, 'pagination reuses phylum counts');
  const experimental = await query({ dataset: 'experimental' });
  assert.deepEqual(experimental.facets.source, ['NCBI RefSeq']);
  assert.deepEqual(experimental.facets.genome_type, ['isolate']);
  assert.deepEqual(experimental.facets.phylum, ['P2', 'Z9'], 'equal counts use name order');
  const annotated = await query({ source: 'IMG', annotation: 'Available' });
  assert.deepEqual(annotated.facets.source, ['IMG', 'NCBI RefSeq']);
  assert.deepEqual(annotated.facets.phylum, ['Z9']);
  assert.deepEqual(annotated.facets.genome_type, ['MAG']);
  assert.deepEqual(annotated.facets.annotation, ['Available', 'Missing']);
});

test('taxonomy menus follow parents and other filters without trapping parent choices', async () => {
  const data = await query({ source: 'IMG', phylum: 'Z9', class: 'C1', order: 'O1' });
  assert.equal(data.total, 1);
  assert.deepEqual(data.facets.phylum, ['Z9', 'P2']);
  assert.deepEqual(data.facets.class, ['C1']);
  assert.deepEqual(data.facets.order, ['O1', 'OX']);
  assert.deepEqual(data.facets.family, ['FO1']);
  assert.deepEqual(data.facets.source, ['IMG', 'NCBI RefSeq']);
  assert.deepEqual(data.facets.genome_type, ['MAG']);
  assert(!Object.hasOwn(data.facets, 'genus'), 'child menus remain locked until their parents are selected');
  const species = await query({ phylum: 'Z9', class: 'C1', order: 'O1', family: 'FO1', genus: 'GO1' });
  assert.deepEqual(species.facets.species, ['Species O1']);
});

test('annotation-first GEM sorting spans pages without hiding unannotated rows', async () => {
  const ids = data => data.rows.map(row => row.batter[0]);
  const first = await query({ sort: 'annotation', page_size: '3' });
  const second = await query({ sort: 'annotation', page_size: '3', page: '2' });
  assert.equal(first.total, 6);
  assert.deepEqual([...ids(first), ...ids(second)], [0,2,1,3,4,5].map(n => `GCF_TEST${n}.1`));
  const reversed = await query({ sort: 'annotation', direction: 'desc' });
  assert.deepEqual(ids(reversed), [1,3,4,5,0,2].map(n => `GCF_TEST${n}.1`));
  assert.deepEqual(ids(await query({ sort: 'annotation', source: 'IMG' })), [0,1,5].map(n => `GCF_TEST${n}.1`));
  assert.deepEqual(ids(await query({ sort: 'annotation', annotation: 'Missing' })), [1,3,4,5].map(n => `GCF_TEST${n}.1`));
  assert.deepEqual(ids(await query({ sort: 'accession' })), [0,1,2,3,4,5].map(n => `GCF_TEST${n}.1`));
  const reads = queries.filter(q => q.sql.includes('INDEXED BY directory_accession'));
  assert(reads.length > 0);
  assert(reads.every(q => q.sql.includes('annotation=?') && /LIMIT \d+ OFFSET \?/.test(q.sql)));
});

test('search constrains menu values and impossible combinations report zero consistently', async () => {
  assert.equal((await query({ q: '!!!' })).total, 6);
  const beta = await query({ q: 'beta' });
  assert.equal(beta.total, 2);
  assert.deepEqual(beta.facets.source, ['IMG', 'NCBI RefSeq']);
  assert.deepEqual(beta.facets.genome_type, ['SAG', 'isolate']);
  assert.deepEqual(beta.facets.phylum, ['P2']);
  assert.deepEqual(beta.facets.dataset, ['experimental', 'prediction']);
  const empty = await query({ source: 'GEM', dataset: 'experimental' });
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.facets.source, ['NCBI RefSeq']);
  assert.deepEqual(empty.facets.dataset, ['prediction']);
  assert.deepEqual(empty.facets.phylum, []);
});

test('phylum order follows counts within the current filter scope', async () => {
  const prediction = await query({ dataset: 'prediction' });
  assert.deepEqual(prediction.facets.phylum, ['P2', 'P3', 'Z9']);
  const selected = await query({ dataset: 'prediction', phylum: 'Z9', class: 'C1' });
  assert.deepEqual(selected.facets.phylum, prediction.facets.phylum, 'phylum alternatives ignore their own selection and descendants');
});

test('complete small D1 pages filter locally with the same linked facets, search and ordering', async () => {
  const client=readFileSync(new URL('../site/assets/genome-index.js',import.meta.url),'utf8');
  const fn=client.slice(client.indexOf('function filterExperimental('),client.indexOf('    function restoreMenu('));
  const ranks=['phylum','class','order','family','genus','species'];
  const initial=await query({});
  for(const row of initial.rows) row.filterData=db.prepare('SELECT * FROM hf_directory_genomes WHERE version=? AND genome_id=?').get(storage,row.batter[0]);
  for(const params of [{},{q:'beta'},{q:'!!!'},{source:'IMG'},{source:'GEM',dataset:'experimental'},
    {phylum:'Z9',class:'C1'},{source:'IMG',annotation:'Available'},{sort:'organism',direction:'asc'},
    {q:'alpha',sort:'predictions',direction:'desc'},{dataset:'prediction',phylum:'Z9'}]){
    const scope={taxonomy:ranks.map(rank=>({dataset:{taxonomyRank:rank}})),sortField:params.sort||'accession',direction:params.direction||'asc',pageSize:25};
    runInNewContext(fn+';globalThis.filter=filterExperimental;',scope);
    const actual=JSON.parse(JSON.stringify(scope.filter(initial,new URL('https://test/?'+new URLSearchParams(params)))));
    const expected=await query(params);
    assert.deepEqual(actual.rows.map(r=>r.batter[0]),expected.rows.map(r=>r.batter[0]),JSON.stringify(params));
    assert.deepEqual(actual.facets,expected.facets,JSON.stringify(params));assert.equal(actual.total,expected.total);
  }
});

test('rows-only search and pagination skip menu aggregates and share the scoped count', async () => {
  const before = queries.length;
  const preview = await query({q: 'auxiliary', page_size: '3', facets: '0'});
  assert.equal(preview.total, 1); assert.equal(preview.rows.length, 1);
  assert.deepEqual(preview.facets, {});
  const fresh = queries.slice(before);
  assert.equal(fresh.filter(q => /COUNT\(\*\)/.test(q.sql)).length, 1);
  assert(!fresh.some(q => /json_group_array|GROUP BY \+phylum/.test(q.sql)));
  const after = queries.length;
  await query({q: 'auxiliary', facets: '0', sort: 'size', direction: 'desc'});
  assert(!queries.slice(after).some(q => /COUNT\(\*\)|json_group_array|GROUP BY \+phylum/.test(q.sql)));
  const full = await query({q: 'GCF_TEST', source: 'IMG'});
  const countBefore = queries.filter(q => /COUNT\(\*\)/.test(q.sql)).length;
  const rows = await query({q: 'GCF_TEST', source: 'IMG', facets: '0'});
  assert.equal(rows.total, full.total);
  assert.equal(queries.filter(q => /COUNT\(\*\)/.test(q.sql)).length, countBefore);
});

test('retired-index upgrade preserves directory rows, search and indexed accession/prediction plans', () => {
  const schema = readFileSync(new URL('../database/migrations/0005_genome_directory.sql', import.meta.url), 'utf8');
  const apply = readFileSync(new URL('../database/migrations/0011_retire_directory_sorts.sql', import.meta.url), 'utf8');
  const retired = ['directory_predictions_asc', 'directory_training', 'directory_training_asc'];
  const names = () => db.prepare("SELECT name FROM sqlite_schema WHERE type='index'").all().map(r => r.name);
  const rows = () => db.prepare('SELECT * FROM hf_directory_genomes ORDER BY id').all();
  const before = rows();
  assert(retired.every(name => !names().includes(name)), 'fresh bootstrap omits retired indexes');
  db.exec(`CREATE INDEX directory_predictions_asc ON hf_directory_genomes(version,predictions,accession_key);
    CREATE INDEX directory_training ON hf_directory_genomes(version,training DESC,accession_key);
    CREATE INDEX directory_training_asc ON hf_directory_genomes(version,training,accession_key);`);
  assert(retired.every(name => names().includes(name)), 'simulate an existing database');
  db.exec(apply);
  db.exec(apply);
  db.exec(schema);
  assert(retired.every(name => !names().includes(name)), 'upgrade is repeatable and bootstrap cannot reintroduce indexes');
  assert.deepEqual(rows(), before);
  assert(db.prepare("SELECT rowid FROM hf_directory_search WHERE hf_directory_search MATCH '\"alp\"'").all().length > 0);
  const plan = db.prepare('EXPLAIN QUERY PLAN SELECT * FROM hf_directory_genomes WHERE version=? ORDER BY predictions DESC,accession_key ASC LIMIT 25').all(storage);
  assert(plan.some(row => row.detail.includes('directory_predictions')));
  assert(!plan.some(row => row.detail.includes('TEMP B-TREE')));
  const accessionPlan=db.prepare('EXPLAIN QUERY PLAN SELECT * FROM hf_directory_genomes WHERE version=? ORDER BY accession_key ASC LIMIT 25').all(storage);
  assert(accessionPlan.some(row=>row.detail.includes('directory_accession')));
  assert(!accessionPlan.some(row=>row.detail.includes('TEMP B-TREE')));
  const idPlan=db.prepare('EXPLAIN QUERY PLAN SELECT * FROM hf_directory_genomes WHERE version=? ORDER BY genome_id ASC LIMIT 25').all(storage);
  assert(idPlan.some(row=>row.detail.includes('sqlite_autoindex_hf_directory_genomes')));
  assert(!idPlan.some(row=>row.detail.includes('TEMP B-TREE')));
});

test('sequencing filters paginate without duplicate genomes when several sources share a method', async () => {
  const fixture = new DatabaseSync(':memory:');
  try {
    for (const migration of ['0005_genome_directory.sql', '0009_collections.sql', '0010_taxonomy_records.sql'])
      fixture.exec(readFileSync(new URL('../database/migrations/' + migration, import.meta.url), 'utf8'));
    fixture.exec(`CREATE TABLE sources(assembly_accession TEXT,release_version TEXT,release_status TEXT,record_count INTEGER,assay_family TEXT);
      CREATE TABLE tracks(assembly_accession TEXT,release_version TEXT,is_public INTEGER,metadata_json TEXT)`);
    const summary = { total: 31, sources: ['NCBI RefSeq'], phyla: ['P1'], counts: {
      source: {'NCBI RefSeq':31}, genome_type:{isolate:31}, annotation:{Available:31}, phylum:{P1:31}, dataset:{experimental:31} } };
    fixture.prepare('INSERT INTO hf_directory_releases VALUES(?,?,?,?,?)').run(version, revision, 'original', JSON.stringify(summary), 'ready');
    fixture.prepare('INSERT INTO bted_collections VALUES(?,?,?,?,?,?,?,?,?)').run('experimental', version, 'Experimental', 'NCBI Taxonomy', '', 31, 0, 'ncbi', '');
    const ids = Array.from({length:31}, (_, i) => `GCF_TEST${String(i).padStart(2,'0')}.1`);
    for (const id of ids) {
      fixture.prepare(`INSERT INTO hf_directory_genomes(version,genome_id,accession_key,organism_key,organism,source,genome_type,annotation,endpoints,predictions,training,phylum,class,"order",family,genus,species,search_text)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(version,id,id,id,id,'NCBI RefSeq','isolate','Available',1,0,0,'P1','','','','','',id);
      fixture.prepare(`INSERT INTO bted_taxonomy_records(version,genome_id,system,taxonomy_version,status,match_method,source_url,retrieved_at,evidence_json)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(version,id,'ncbi','','verified','exact_assembly','https://example.test','2026-10-29','{}');
      fixture.prepare('INSERT INTO sources VALUES(?,?,?,?,?)').run(id,'v0.4.0','published_standardized',1,'Term-seq');
    }
    for (const assay of ['Term-seq', 'Rend-seq']) fixture.prepare('INSERT INTO sources VALUES(?,?,?,?,?)').run(ids[0],'v0.4.0','published_standardized',1,assay);
    const env = {BTED_DB:{prepare:sql=>({bind:(...binds)=>({
      first:async()=>fixture.prepare(sql).get(...binds),all:async()=>({results:fixture.prepare(sql).all(...binds)})
    })})}};
    const get = async (page, assay='Term-seq') => {
      const r = await worker.fetch(new Request(`https://bted.test/api/collections/experimental/directory?v=${version}&page=${page}&assay=${assay}`),env);
      assert.equal(r.status,200);return r.json();
    };
    const first=await get(1), second=await get(2);
    assert.equal(first.total,31);assert.equal(second.total,31);
    assert.equal(first.rows.length,25);assert.equal(second.rows.length,6);
    assert.deepEqual([...first.rows,...second.rows].map(r=>r.batter[0]),ids);
    assert.deepEqual(first.rows[0].sequencingTechnologies,['Rend-seq','Term-seq']);
    const rend=await get(2,'Rend-seq');assert.equal(rend.page,1);assert.equal(rend.total,1);
    assert.deepEqual(rend.rows.map(r=>r.batter[0]),[ids[0]]);
    const response = await worker.fetch(new Request(`https://bted.test/api/collections/experimental/directory?v=${version}&page_size=100`), env);
    assert.equal(response.status, 200);
    const complete = await response.json();
    assert.equal(complete.rows.length, 31); assert.equal(complete.page_size, 100);
    const client = readFileSync(new URL('../site/assets/genome-index.js', import.meta.url), 'utf8');
    const fn = client.slice(client.indexOf('function filterExperimental('), client.indexOf('    function restoreMenu('));
    const context = {taxonomy:['phylum','class','order','family','genus','species'].map(rank=>({dataset:{taxonomyRank:rank}})),sortField:'accession',direction:'asc',pageSize:25};
    runInNewContext(fn+';globalThis.filter=filterExperimental;', context);
    for (const page of [1,2,2492]) {
      const actual = JSON.parse(JSON.stringify(context.filter(complete, new URL(`https://test/?page=${page}&assay=Term-seq`))));
      const expected = await get(page);
      assert.deepEqual(actual.rows.map(r=>r.batter[0]), expected.rows.map(r=>r.batter[0]));
      assert.equal(actual.total, expected.total); assert.equal(actual.page, expected.page);
      assert.deepEqual(actual.facets, expected.facets);
    }
  } finally {fixture.close();}
});

test('experimental views include only active mapped records before filtering, sorting and paging', async () => {
  const fixture = new DatabaseSync(':memory:');
  try {
    for (const name of ['0005_genome_directory', '0009_collections', '0010_taxonomy_records', '0016_reference_projections']) {
      fixture.exec(readFileSync(new URL(`../database/migrations/${name}.sql`, import.meta.url), 'utf8'));
    }
    fixture.exec(`CREATE TABLE sources(assembly_accession TEXT,release_version TEXT,release_status TEXT,record_count INTEGER,assay_family TEXT);
      CREATE TABLE tracks(assembly_accession TEXT,release_version TEXT,is_public INTEGER,metadata_json TEXT);
      CREATE TABLE bted_experimental_v05_sources(assembly_accession TEXT,assay TEXT,pmid TEXT,record_count INTEGER)`);
    const totals = {total:6,sources:['S'],phyla:['P'],counts:{phylum:{P:6},dataset:{experimental:5}}};
    fixture.prepare('INSERT INTO hf_directory_releases VALUES(?,?,?,?,?)').run(version,revision,'original',JSON.stringify(totals),'ready');
    fixture.prepare('INSERT INTO bted_collections VALUES(?,?,?,?,?,?,?,?,?)').run('experimental',version,'Experimental','NCBI','','6',0,'ncbi','');
    for (const [id,n] of Object.entries({A:0,B:6,C:3,D:1,E:6,F:5})) {
      fixture.prepare(`INSERT INTO hf_directory_genomes(version,genome_id,accession_key,organism_key,organism,source,genome_type,annotation,endpoints,predictions,training,phylum,class,"order",family,genus,species,search_text)
        VALUES(?,?,?,?,?,'S','isolate','Available',?,0,0,'P','','','','','',?)`).run(version,id,id,id,id,n,id);
      fixture.prepare(`INSERT INTO bted_taxonomy_records(version,genome_id,system,taxonomy_version,status,match_method,source_url,retrieved_at,evidence_json)
        VALUES(?,?,'ncbi','','verified','exact_assembly','','','{}')`).run(version,id);
      if (n) fixture.prepare("INSERT INTO sources VALUES(?,'v0.4.0','published_standardized',?,'Term-seq')").run(id,n);
    }
    fixture.exec(`ALTER TABLE sources ADD COLUMN publication_pmid TEXT;
      UPDATE sources SET publication_pmid='22554433' WHERE assembly_accession='B';
      INSERT INTO bted_experimental_v05_sources VALUES('C','Term-seq','33775544',1)`);
    const project = (src, dst, groups, active = 1) => fixture.prepare('INSERT INTO bted_reference_projections VALUES(?,?,?,?)')
      .run(src,dst,JSON.stringify({groups}),active);
    project('E','A',[{record_count:4,unique_count:3,assay:'SEnd-seq',pmid:'12345678'}]);
    project('F','A',[{record_count:2,assay:'SEnd-seq',pmid:'98765432'}, {record_count:1,assay:'Rend-seq',pmid:'99999999'}]);
    project('D','B',[{record_count:1,assay:'Unused',pmid:'11111111'}],0);
    const env = {BTED_REFERENCE_PROJECTIONS:'on',BTED_EXPERIMENTAL_V05:'on',BTED_DB:{prepare:sql=>({bind:(...args)=>({
      first:async()=>fixture.prepare(sql).get(...args),all:async()=>({results:fixture.prepare(sql).all(...args)})
    })})}};
    const get = async (params = {}) => {
      const url = new URL('https://test/api/collections/experimental/directory');
      url.search = new URLSearchParams({v:version,...params});
      const response = await worker.fetch(new Request(url),env);
      assert.equal(response.status,200);
      return response.json();
    };
    const unified = await get({reference_status:'unified',page_size:100});
    const [a,b] = unified.rows;
    assert.equal(unified.total,4);
    assert.equal(a.dataset.nativeEndpoints,'0');
    assert.equal(a.dataset.projectedEndpoints,'7');
    assert.equal(a.dataset.sortEndpoints,'7');
    assert.equal(a.filterData.endpoints,7);
    assert.deepEqual(a.sequencingTechnologies,['Rend-seq','SEnd-seq']);
    assert.equal(b.dataset.sortEndpoints,'6');
    assert.deepEqual(unified.facets.assay,['Rend-seq','SEnd-seq','Term-seq']);
    assert.equal((await get({dataset:'experimental'})).total,4);
    assert.equal((await get()).total,4);
    assert.deepEqual(unified.facets.reference_status,['unified']);
    const hidden = await worker.fetch(new Request('https://test/api/collections/experimental/directory?v='+version+'&reference_status=original'),env);
    assert.equal(hidden.status,400);
    assert.equal((await worker.fetch(new Request('https://test/experimental/E'),env)).status,404);
    const js = readFileSync(new URL('../site/assets/genome-index.js',import.meta.url),'utf8');
    const client = {taxonomy:[],sortField:'endpoints',pageSize:3};
    runInNewContext(js.slice(js.indexOf('function filterExperimental('),js.indexOf('    function restoreMenu(')),client);
    for (const [params,ids] of [[{},['A','B','C']],[{page:2},['D']],[{direction:'asc'},['D','C','B']],
      [{assay:'SEnd-seq'},['A']],[{q:'12345678',facets:0},['A']],[{q:'22554433',assay:'Term-seq'},['B']],[{q:'33775544'},['C']],[{phylum:'P',dataset:'experimental'},['A','B','C']]]) {
      const options = {reference_status:'unified',sort:'endpoints',page_size:3,direction:'desc',...params};
      client.direction=options.direction;
      const local=client.filterExperimental(unified,new URL('https://test/?'+new URLSearchParams(options)));
      const server=await get(options);
      for (const result of [local,server]) assert.deepEqual(Array.from(result.rows,r=>r.batter[0]),ids);
      assert.equal(local.total,server.total);
      if (params.facets!==0) assert.deepEqual(Array.from(local.facets.assay),server.facets.assay);
    }
  } finally {fixture.close();}
});

test('phylum=Unassigned filters empty phylum rows via directory_taxonomy and keeps facets consistent', async () => {
  const fixture = new DatabaseSync(':memory:');
  try {
    for (const migration of ['0005_genome_directory.sql', '0009_collections.sql'])
      fixture.exec(readFileSync(new URL('../database/migrations/' + migration, import.meta.url), 'utf8'));
    fixture.exec('CREATE TABLE hf_genome_metadata(revision TEXT,genome_id TEXT,catalogue_row_json TEXT)');
    const ver = 'd'.repeat(24), stor = 'e'.repeat(24), rev = 'f'.repeat(40);
    const sum = {
      total: 4, sources: ['GEM', 'IMG'], phyla: ['P1'], storage_version: stor,
      counts: { source: { GEM: 2, IMG: 2 }, genome_type: { MAG: 4 }, annotation: { Missing: 4 },
        phylum: { P1: 2, '': 2 }, dataset: { prediction: 4 } },
    };
    fixture.prepare('INSERT INTO hf_directory_releases VALUES(?,?,?,?,?)').run(stor, rev, 'original', '{}', 'loading');
    fixture.prepare('INSERT INTO hf_directory_releases VALUES(?,?,?,?,?)').run(ver, rev, 'original', JSON.stringify(sum), 'ready');
    fixture.prepare('INSERT INTO bted_collections VALUES(?,?,?,?,?,?,?)').run('gem', ver, 'GEM', 'GTDB R89 (GEM)', '', 4, 0);
    for (const [id, src, phylum] of [['G1','GEM','P1'], ['G2','IMG','P1'], ['U1','GEM',''], ['U2','IMG','']]) {
      fixture.prepare('INSERT INTO hf_directory_genomes(version,genome_id,accession_key,organism_key,organism,source,genome_type,annotation,endpoints,predictions,training,phylum,class,"order",family,genus,species,search_text) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(stor, id, id, id, id, src, 'MAG', 'Missing', 0, 1, 0, phylum, '', '', '', '', '', id.toLowerCase());
      fixture.prepare('INSERT INTO hf_genome_metadata VALUES(?,?,?)').run(rev, id, JSON.stringify([id,'000','',id,'MAG',0,0,0,0,'unavailable',1,'',src]));
    }
    const logged = [];
    const localEnv = {
      BTED_METADATA_REVISION: rev,
      ASSETS: { fetch: async () => Response.json({ version: ver, reference_revision: rev, annotation_revision: 'original' }) },
      BTED_DB: { prepare: sql => ({ bind: (...binds) => ({
        first: async () => { logged.push({ sql, binds }); return fixture.prepare(sql).get(...binds); },
        all: async () => { logged.push({ sql, binds }); return { results: fixture.prepare(sql).all(...binds) }; },
      }) }) },
    };
    const get = async params => {
      const r = await worker.fetch(new Request('https://bted.example/api/collections/gem/directory?' + new URLSearchParams({ v: ver, ...params })), localEnv);
      assert.equal(r.status, 200);
      return r.json();
    };
    const initial = await get({});
    assert.deepEqual(initial.facets.phylum, ['P1', 'Unassigned']);
    const before = logged.length;
    const unassigned = await get({ phylum: 'Unassigned' });
    assert.equal(unassigned.total, 2);
    assert.deepEqual(unassigned.rows.map(r => r.batter[0]), ['U1', 'U2']);
    assert.deepEqual(unassigned.facets.phylum, ['P1', 'Unassigned']);
    const countQueries = logged.slice(before).filter(q => q.sql.includes('COUNT(*)') && !q.sql.includes('json_group_array'));
    assert.equal(countQueries.length, 0, 'unassigned single-facet total uses summary.counts.phylum[""]');
    const pageRead = logged.slice(before).find(q => q.sql.includes('INDEXED BY directory_taxonomy') && q.sql.includes('LIMIT 2'));
    assert(pageRead, 'unassigned filter uses directory_taxonomy index');
    const plan = fixture.prepare('EXPLAIN QUERY PLAN ' + pageRead.sql).all(...pageRead.binds);
    assert(plan.some(r => r.detail.includes('directory_taxonomy (version=? AND phylum=?)')));
    const scoped = await get({ source: 'IMG' });
    assert.deepEqual(scoped.facets.phylum, ['P1', 'Unassigned']);
  } finally { fixture.close(); }
});

test.after(() => db.close());
