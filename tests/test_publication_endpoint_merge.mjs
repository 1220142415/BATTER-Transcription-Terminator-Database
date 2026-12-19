import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const source=readFileSync(new URL('../worker/src/worker.js',import.meta.url),'utf8');
const {applyPublicationEndpointMerges,applyPrimaryEndpointClassification}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const request=new Request('https://bted.test/');
function fixture(legacy=false){
 const path='genomes/experimental-only/ASSEMBLY_A/studies/PMID_12345678/merged';
 const merge={paper_key:'PMID_12345678',pmid:'12345678',doi:'10.example/paper',source_ids:['sourceA','sourceB'],
  download_path:path+'/endpoints.gff3',logical_path:path+'/endpoints.gff3.gz',bed_path:path+'/endpoints.bed.gz',records_path:path+'/source-records.jsonl.gz',record_count:3,raw_record_count:4,contig_counts:{ref:3}};
 const endpoint=id=>({type:'FeatureTrack',trackId:id,name:id,assemblyNames:['ASSEMBLY_A'],adapter:{type:'Gff3Adapter',gffLocation:{uri:id+'.gff3'}},
  metadata:{source_id:id,record_count:2,assay:'Term-seq',evidence_class:'called_endpoint',btedPublicationMerge:structuredClone(merge),
   btedAbout:{kind:'endpoint',pmid:'12345678',source_id:id,record_count:2,assay:'Term-seq'},btedDownloads:[{kind:'endpoint',label:'Transcript 3′ ends (GFF3)',url:id+'.gff3'}]},
  displays:[{type:'LinearBasicDisplay',displayId:id+'-display',height:140,renderer:{type:'SvgFeatureRenderer',color1:'green'}}]});
 const other={...endpoint('sourceC'),metadata:{source_id:'sourceC',btedAbout:{kind:'endpoint',pmid:'87654321'}}};
 const reference={type:'FeatureTrack',trackId:'genes',assemblyNames:['ASSEMBLY_A'],adapter:{type:'Gff3Adapter'},metadata:{btedAbout:{kind:'reference'}}};
 const signal={type:'MultiQuantitativeTrack',trackId:'signal',metadata:{btedAbout:{kind:'signal'}}};
 const config={assemblies:[{name:'ASSEMBLY_A',sequence:{adapter:{type:'IndexedFastaAdapter'}}}],tracks:[reference,endpoint('sourceA'),signal,endpoint('sourceB'),other],
  defaultSession:{views:[{tracks:['genes','sourceA','signal','sourceB','sourceC'].map(id=>({id,configuration:id}))}]}};
 const files=[merge.logical_path,merge.logical_path+'.tbi',merge.bed_path,merge.records_path,merge.download_path].map((logical_path,i)=>({logical_path,...(legacy?{asset_key:'file'+i}:{})}));
 return {config,files,merge};
}
for(const legacy of [false,true])test(`publication merge uses ${legacy?'legacy':'extension'} registration and preserves other tracks`,()=>{
 const {config,files}=fixture(legacy),before=structuredClone(config);
 applyPublicationEndpointMerges(config,request,files);
 assert.deepEqual(config.tracks.map(t=>t.trackId),['genes','sourceA','signal','sourceC']);
 const merged=config.tracks[1];
 assert.equal(merged.metadata.record_count,3);assert.equal(merged.metadata.raw_record_count,4);
 assert.deepEqual(merged.metadata.btedContigCounts,{ref:3});assert.deepEqual(merged.metadata.source_ids,['sourceA','sourceB']);
 assert.deepEqual(merged.displays,before.tracks[1].displays);
 for(const [i,j] of [[0,0],[2,2],[3,4]])assert.deepEqual(config.tracks[i],before.tracks[j]);
 assert.deepEqual(config.defaultSession.views[0].tracks.map(t=>t.configuration),['genes','sourceA','signal','sourceC']);
 assert.equal(merged.metadata.btedDownloads.length,5);
 assert.equal(merged.metadata.btedDownloads[0].filename,"PMID_12345678.endpoints.gff3");
 assert.equal(merged.metadata.btedDownloads[1].kind,"bed");
 assert.equal(merged.metadata.btedDownloads[2].kind,"provenance");
 assert.match(merged.adapter.gffGzLocation.uri,legacy?/\/api\/assets\//:/\/api\/experimental-v05\/files/);
 const once=structuredClone(config);applyPublicationEndpointMerges(config,request,files);assert.deepEqual(config,once);
 applyPrimaryEndpointClassification(config);assert.equal(config.tracks[1].adapter.endpointAdapter.type,'Gff3TabixAdapter');
 assert.deepEqual(config.tracks[1].displays[0].jexlFilters ?? [],[]);
});
test('source-filtered requests retain original per-source endpoint records',()=>{
 const {config,files}=fixture();config.tracks=config.tracks.filter(t=>t.trackId!=='sourceB');
 const before=structuredClone(config);applyPublicationEndpointMerges(config,request,files);assert.deepEqual(config,before);
});
test('conflicting declarations and missing registered indexes fail clearly',()=>{
 const a=fixture();a.config.tracks[3].metadata.btedPublicationMerge.record_count=9;
 assert.throws(()=>applyPublicationEndpointMerges(a.config,request,a.files),/publication_merge_conflict/);
 const b=fixture();assert.throws(()=>applyPublicationEndpointMerges(b.config,request,b.files.filter(f=>!f.logical_path.endsWith('.tbi'))),/publication_merge_file_missing/);
});
