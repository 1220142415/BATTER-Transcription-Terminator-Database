import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
const code=readFileSync(new URL('../worker/src/worker.js',import.meta.url),'utf8');
const helpers=await import(`data:text/javascript;base64,${Buffer.from(code+'\nexport {projectionReferenceStatus,projectionPageMetadata,projectedStudySources,addProjectionTracks,directoryConditions,directoryQuery,directoryOrder};').toString('base64')}`);
const source='GCF_111111111.1',target='GCF_222222222.2';
const group={source_assembly:source,target_assembly:target,source_ids:['source1'],pmid:'12345678',assay:'Term-seq',record_count:4,unique_count:3,contig_counts:{ref:3},gff3_url:'/api/assets/gff',index_url:'/api/assets/tbi',bed_url:'/api/assets/bed',map_url:'/api/assets/mapping'};
const projection={source_assembly:source,target_assembly:target,original_only_records:2,accepted_records:4,groups:[group]};
function env(){
  return {BTED_REFERENCE_PROJECTIONS:'on',BTED_COLLECTION_REVISION:'fixture',BTED_DB:{
    prepare(sql){
      return {bind(){
        return {first:async()=>({byte_size:128}),all:async()=>{
          if(sql.includes('bted_reference_projections'))return {results:[{source_accession:source,target_accession:target,descriptor_json:JSON.stringify(projection)}]};
          if(sql.includes('FROM sources'))return {results:[{source_id:'source1',assembly_accession:source,publication_pmid:group.pmid,assay_family:group.assay,evidence_class:'author_called_endpoint',metadata_json:JSON.stringify({title:'Original paper',conditions:'37 C',raw_data_accessions:'GSE123'})}]};
          if(sql.includes('FROM publications'))return {results:[{pmid:group.pmid,paper_title:'Original paper',journal:'Journal',published_year:2020,citation_json:'{"authors":"A; B"}'}]};
          if(sql.includes('FROM source_accessions'))return {results:[{source_id:'source1',accession:'GSE123',external_url:'https://example.test/GSE123'}]};
          throw new Error(sql);
        }};
      }};
    }
  }};
}

test('projection reference selection separates retained originals from unified references',()=>{
  assert.equal(helpers.projectionReferenceStatus(source,[projection]).status,'original');
  assert.deepEqual(helpers.projectionReferenceStatus(target,[projection]).sources,[source]);
  assert.equal(helpers.projectionReferenceStatus('GCF_333333333.1',[projection]).status,'unified');
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE hf_directory_genomes(version TEXT,genome_id TEXT);');
  db.exec(readFileSync(new URL('../database/migrations/0016_reference_projections.sql',import.meta.url),'utf8'));
  for(const id of [source,target,'GCF_333333333.1'])db.prepare('INSERT INTO hf_directory_genomes VALUES(?,?)').run('v',id);
  db.prepare('INSERT INTO bted_reference_projections VALUES(?,?,?,1)').run(source,target,JSON.stringify(projection));
  for(const [status,expected] of [['original',[source]],['unified',[target,'GCF_333333333.1']]]){
    const {condition,binds}=helpers.directoryConditions('v',{reference_status:status});
    assert.deepEqual(db.prepare(`SELECT genome_id FROM hf_directory_genomes WHERE ${condition}`).all(...binds).map(r=>r.genome_id),expected);
  }
  assert.throws(()=>helpers.directoryQuery(new URL('https://example.test/?v='+'a'.repeat(24)+'&reference_status=invalid')));
  db.close();
});

test('projected tracks keep target classification and do not double-count source experiments',async()=>{
  const e=env();
  const data=await helpers.projectionPageMetadata({assembly:{accession:target},record_count:10,study_count:1,sources:[{source_id:'native',publication_pmid:'87654321',record_count:10,release_status:'published_standardized'}]},e);
  assert.equal(data.record_count,10);assert.equal(data.study_count,1);assert.equal(data.sources.length,1);
  assert.equal(data.projected_record_count,4);assert.equal(data.projected_sources[0].unique_count,3);
  assert.equal(data.projected_studies[0].publication.paper_title,'Original paper');
  assert.equal(data.projected_studies[0].metadata.conditions,'37 C');
  assert.equal(data.projected_studies[0].coordinate_projection.method,'UCSC liftOver');
  assert.equal(data.projected_studies[0].coordinate_projection.source_assembly,source);
  assert.equal(data.projected_studies[0].signals.length,0);
  assert.deepEqual(data.study_view,{record_count:14,study_count:2});
  assert.equal(data.downloads.length,3);
  assert(data.downloads.every(d=>d.bytes===128 && d.pmid===group.pmid && d.original_reference===source));
  assert(data.downloads.every(d=>d.path.includes('/projections/'+source+'/PMID_'+group.pmid+'/')));
  const config={assemblies:[{name:'target',sequence:{adapter:{type:'IndexedFastaAdapter'}}}],tracks:[{trackId:'native',metadata:{btedAbout:{kind:'endpoint'}},assemblyNames:['target'],adapter:{type:'Gff3Adapter'},displays:[]}],defaultSession:{views:[{tracks:[]}]}};
  await helpers.addProjectionTracks(config,new Request('https://bted.test/config'),e,target);
  await helpers.addProjectionTracks(config,new Request('https://bted.test/config'),e,target);
  assert.equal(config.tracks.length,2);assert.equal(config.defaultSession.views[0].tracks.length,1);
  const mapped=config.tracks[1];assert.equal(mapped.metadata.source_record_count,4);assert.equal(mapped.metadata.record_count,3);
  assert.equal(mapped.name,'PMID 12345678 · Term-seq');
  assert.equal(mapped.metadata.original_assembly,source);assert.equal(mapped.adapter.gffGzLocation.uri,'https://bted.test/api/assets/gff');
  helpers.applyPrimaryEndpointClassification(config,{type:'Gff3TabixAdapter',gffGzLocation:{uri:'target-cds'}});
  assert.equal(mapped.adapter.annotationAdapter.gffGzLocation.uri,'target-cds');
  assert.equal(mapped.adapter.endpointAdapter.type,'Gff3TabixAdapter');
  assert.doesNotMatch(String(mapped.displays[0].jexlFilters),/non-primary/);
  const old=await helpers.projectionPageMetadata({assembly:{accession:source},record_count:6,study_count:1},e);
  assert.equal(old.record_count,6);assert.equal('original_only_records' in old.reference_status,false);assert.deepEqual(old.projected_sources,[]);
  assert.equal(JSON.stringify(data).includes('original_only_records'),false);
  assert.equal(JSON.stringify(config).includes('original_only_records'),false);
});

test('predictions follow all experimental tracks in the registry and every default view',async()=>{
  const tracks=['reference','prediction','endpoint','signal'].map(kind=>({trackId:kind,metadata:{btedAbout:{kind}}}));
  const config={assemblies:[{name:'target'}],tracks,defaultSession:{views:[
    {tracks:[{type:'ReferenceSequenceTrack',configuration:'sequence'},...tracks.map(t=>({configuration:t.trackId}))]},
    {tracks:[{configuration:{trackId:'prediction'}},{configuration:'endpoint'}]}
  ]}};
  await helpers.addProjectionTracks(config,new Request('https://bted.test/config'),env(),target);
  const projected=`bted_projected_${source.replaceAll('.','_')}_${group.pmid}`;
  assert.deepEqual(config.tracks.map(t=>t.trackId),['reference','endpoint','signal',projected,'prediction']);
  assert.deepEqual(config.defaultSession.views[0].tracks.map(t=>t.configuration),['sequence','reference','endpoint','signal',projected,'prediction']);
  assert.deepEqual(config.defaultSession.views[1].tracks.map(t=>typeof t.configuration==='string'?t.configuration:t.configuration.trackId),['endpoint',projected,'prediction']);
  await helpers.addProjectionTracks(config,new Request('https://bted.test/config'),env(),target);
  assert.equal(config.tracks.length,5);
  assert.equal(config.defaultSession.views[0].tracks.at(-1).configuration,'prediction');
});

test('Genome ID default and explicit sorts keep original study assemblies last before pagination',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE hf_directory_genomes(genome_id TEXT,accession_key TEXT,endpoints INTEGER,search_text TEXT DEFAULT "");');
  db.exec(readFileSync(new URL('../database/migrations/0016_reference_projections.sql',import.meta.url),'utf8'));
  db.exec('CREATE TABLE sources(assembly_accession TEXT,publication_pmid TEXT,release_version TEXT,release_status TEXT,record_count INTEGER,assay_family TEXT)');
  for(let i=0;i<30;i++){
    const id='GCF_'+String(i).padStart(9,'0')+'.1';
    db.prepare('INSERT INTO hf_directory_genomes(genome_id,accession_key,endpoints) VALUES(?,?,?)').run(id,i%2 ? id.toLowerCase() : 'legacy-'+id,300-i);
    if(i<3)db.prepare('INSERT INTO bted_reference_projections VALUES(?,?,?,1)').run(id,target,'{}');
  }
  const query=helpers.directoryQuery(new URL('https://test/?v='+'a'.repeat(24))).query;
  assert.equal(query.sort,'accession');assert.equal(query.direction,'asc');
  const client=readFileSync(new URL('../site/assets/genome-index.js',import.meta.url),'utf8');
  const fn=client.slice(client.indexOf('function filterExperimental('),client.indexOf('    function restoreMenu('));
  const rows=db.prepare('SELECT * FROM hf_directory_genomes').all().map((row,i)=>({id:row.genome_id,batter:[row.genome_id],filterData:{...row,search_text:'',reference_status:i<3?'original':'unified'}}));
  for(const sort of ['accession','endpoints'])for(const direction of ['asc','desc']){
    const order=helpers.directoryOrder({sort,direction},true);
    const {from}=helpers.directoryConditions('v',{},false,'experimental',true);
    const first=db.prepare(`SELECT genome_id FROM ${from} ORDER BY ${order} LIMIT 25`).all();
    const second=db.prepare(`SELECT genome_id FROM ${from} ORDER BY ${order} LIMIT 25 OFFSET 25`).all();
    assert.equal(first.length,25);assert.equal(second.length,5);
    assert.deepEqual(second.slice(-3).map(r=>r.genome_id).sort(),['GCF_000000000.1','GCF_000000001.1','GCF_000000002.1']);
    assert(first.every(r=>!second.slice(-3).some(s=>s.genome_id===r.genome_id)));
    if(sort==='accession'&&direction==='asc'){
      assert.equal(first[0].genome_id,'GCF_000000003.1');
      assert.deepEqual(second.map(r=>r.genome_id),['GCF_000000028.1','GCF_000000029.1','GCF_000000000.1','GCF_000000001.1','GCF_000000002.1']);
    }
    const scope={taxonomy:[],sortField:sort,direction,pageSize:25};
    runInNewContext(fn+';globalThis.filter=filterExperimental;',scope);
    for (const [page, expected] of [[1,first],[2,second]]) {
      const local=scope.filter({rows,facets:{reference_status:['original','unified']}},new URL('https://test/?page='+page));
      assert.deepEqual(Array.from(local.rows,r=>r.id),expected.map(r=>r.genome_id));
    }
  }
  assert.equal(helpers.directoryOrder({sort:'accession',direction:'asc'},false),'accession_key ASC, genome_id ASC');
  assert.equal(helpers.directoryOrder({sort:'accession',direction:'asc'},false,'gtdb'),'genome_id ASC');
  assert.equal(helpers.directoryOrder({sort:'endpoints',direction:'desc'},false),'endpoints DESC, accession_key ASC, genome_id ASC');
  db.close();
});

test('extension projection cards retain bibliography and shared context without assigning conflicting conditions',async()=>{
 const grouped={...group,source_ids:['A','B']};
 const rows=['A','B'].map((id,i)=>({source_id:id,assembly_accession:source,publication_pmid:group.pmid,doi:'10.example/paper',assay_family:'SEnd-seq',
   metadata_json:JSON.stringify({paper_title:'Extension paper',journal:'Journal',publication_year:2026,citation:{authors:'A; B'},conditions:'condition'+i,sample_strain:'shared',endpoint_scope:'mature_transcript_boundaries',raw_accessions:['GSE'+(100+i)]})}));
 const e={BTED_EXPERIMENTAL_V05:'on',BTED_DB:{prepare(sql){return {bind(){return {all:async()=>({results:sql.includes('FROM bted_experimental_v05_sources')?rows:[]})}}}}}};
 const [study]=await helpers.projectedStudySources([grouped],e);
 assert.equal(study.publication.paper_title,'Extension paper');assert.equal(study.publication.doi,'10.example/paper');
 assert.equal(study.publication.citation.authors,'A; B');assert.equal(study.metadata.sample_strain,'shared');
 assert.equal(study.metadata.conditions,undefined);assert.equal(study.metadata.raw_data_accessions,'GSE100;GSE101');
 assert.deepEqual(study.coordinate_projection.original_source_ids,['A','B']);
 assert.equal(study.record_count,4);
 assert.equal(study.metadata.endpoint_scope,'mature_transcript_boundaries');
 rows[1].metadata_json=JSON.stringify({endpoint_scope:'genome_wide_3p_ends'});
 assert.equal((await helpers.projectedStudySources([grouped],e))[0].metadata.endpoint_scope,undefined);
 rows[1].assembly_accession='GCF_999999999.1';
 await assert.rejects(()=>helpers.projectedStudySources([grouped],e),/projection_source_metadata_missing/);
});

test('detail pages omit reference-status badges and retain projection provenance',()=>{
  const window={};new Function('window',readFileSync(new URL('../site/assets/experimental-assemblies.js',import.meta.url),'utf8'))(window);
  assert.equal(window.BTEDExperimentalAssemblies.referenceLabel('unified'),'');
  assert.equal(window.BTEDExperimentalAssemblies.referenceLabel('original'),'Original study assembly');
  assert.match(window.BTEDExperimentalAssemblies.referenceNote,/Original study coordinates and complete data/);
  const presentation=readFileSync(new URL('../site/assets/study-metadata.js',import.meta.url),'utf8');
  assert.ok(!presentation.includes('data-reference-status'));
  assert.ok(presentation.includes('data-reference-projections'));
  assert.ok(!presentation.includes('original_only_records'));
  assert.ok(!presentation.includes('Mapped to reference'));
  assert.ok(!presentation.includes('reference-status-unified'));
  assert.ok(!presentation.includes('<h2>Mapped transcript 3′ ends</h2>'));
});

test('directory URLs default to accession ascending and preserve explicit supported sorts',()=>{
  const client=readFileSync(new URL('../site/assets/genome-index.js',import.meta.url),'utf8');
  const fn=client.slice(client.indexOf('function readSort('),client.indexOf('  function initPaged('));
  const scope={showOrganism:true,sortFields:new Set(['accession','organism','size','endpoints','predictions']),defaultSort:'accession',defaultDirection:'asc'};
  runInNewContext(fn+';globalThis.read=readSort;',scope);
  for(const [query,sort,direction] of [['','accession','asc'],['page=2','accession','asc'],['sort=accession&direction=desc','accession','desc'],['sort=endpoints&direction=desc','endpoints','desc'],['sort=training','accession','asc'],['sort=predictions','predictions','desc']]){
    scope.read(new URLSearchParams(query));
    assert.equal(scope.sortField,sort,query);assert.equal(scope.direction,direction,query);
  }
  scope.showOrganism=false;
  scope.sortFields.delete('organism');
  for (const defaultSort of ['accession','annotation']) {
    scope.defaultSort=defaultSort;
    scope.read(new URLSearchParams('sort=organism&direction=desc'));
    assert.equal(scope.sortField,defaultSort);
    assert.equal(scope.direction,'asc');
  }
});
