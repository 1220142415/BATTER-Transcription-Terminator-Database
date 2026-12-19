import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';

const source=readFileSync(new URL('../site/assets/study-metadata.js',import.meta.url),'utf8');
const element={dataset:{assembly:'GCF_123.1'},querySelector:selector=>selector==='[data-browser-frame]'?null:({addEventListener(){},setAttribute(){}})};
const sandbox={document:{baseURI:'https://bted.test/experimental/GCF_123.1',querySelector:()=>element},fetch:()=>new Promise(()=>{}),URL};
runInNewContext(source.replace('  function sourceFacts(source)', '  Object.assign(globalThis, {taxonomyMarkup, sourceFacts, studyMarkup, signalMarkup, studyDownloadsMarkup, formatBytes, essentialStudyFiles});\n  function sourceFacts(source)'),sandbox);
const row=(system,version,status,phylum)=>({system,taxonomy_version:version,status,phylum,label:system==='ncbi'?'NCBI Taxonomy':'GTDB R207.0',source_url:'https://official.test',retrieved_at:'2026-10-22',evidence:{},species:''});

test('display names NCBI without a default badge and keeps supplementary lineages distinct and escaped',()=>{
 const html=sandbox.taxonomyMarkup({default_system:'ncbi',default_version:'',records:[row('gtdb','R207.0','verified','GTDB phylum'),row('ncbi','','verified','NCBI <phylum>')]});
 assert.match(html,/<h3>NCBI Taxonomy<\/h3>/); assert.doesNotMatch(html,/Default taxonomy|taxonomy-default/);
 assert.match(html,/NCBI &lt;phylum&gt;/);
 assert.match(html,/<details[^>]*><summary>GTDB · supplementary taxonomy/);
 assert.doesNotMatch(html,/R207/);
 assert(html.indexOf('data-taxonomy-system="ncbi"')<html.indexOf('data-taxonomy-system="gtdb"'));
 assert.match(html,/<dd>Not recorded<\/dd>/);
 assert.doesNotMatch(html,/Retrieved|2026-10-22/);
 assert.match(html,/href="https:\/\/official.test"/);
});

test('unresolved assemblies and absent exact GTDB matches remain explicit rather than falling back',()=>{
 const html=sandbox.taxonomyMarkup({default_system:'ncbi',default_version:'',records:[row('ncbi','','pending',''),row('gtdb','R207.0','unmatched','')]});
 assert.match(html,/Taxonomy pending in BTED/);
 assert.match(html,/No exact match for this assembly in GTDB\./);
 assert.doesNotMatch(html,/<dl class="taxonomy-lineage">/);
 assert.match(sandbox.taxonomyMarkup({default_system:'ncbi',default_version:'',records:[row('gtdb','R207.0','verified','P')]}),/No default taxonomy recorded in BTED/);
 assert.match(sandbox.taxonomyMarkup(null),/No default taxonomy recorded in BTED/);
});

test('study cards omit the internal evidence class and retain methods, conditions and source links',()=>{
 const study={source_id:'S1',publication_pmid:'123',release_status:'published_standardized',record_count:607,
  assay_family:'Rend-seq',evidence_class:'curated_record',signals:[],publication:{paper_title:'Study title',journal:'Cell',published_year:2018},
  metadata:{sample_strain:'K-12 MG1655',conditions:'37°C',replicate_label:'Three replicates',replicate_type:'biological',raw_data_accessions:'GSE95211'}};
 const html=sandbox.studyMarkup('123',[study],[study]);
 assert.doesNotMatch(html,/<dt>Evidence<\/dt>|curated_record|Curated 3′-end record/);
 for(const value of ['Rend-seq','K-12 MG1655','37°C','Three replicates (biological)','607','PMID 123'])assert(html.includes(value));
 assert.doesNotMatch(html,/Data accessions|GSE95211/);
});

test('study cards remain concise and omit internal evidence and curation notes',()=>{
 const study={source_id:'R10',publication_pmid:'42156950',release_status:'published_standardized',record_count:807,
  assay_family:'SEnd-seq',evidence_class:'author_called_endpoint',signals:[],
  publication:{paper_title:'RNA study',journal:'Nature Microbiology',published_year:2026},
  metadata:{coordinate_review_status:'unverified',interpretation_note:'Author 2026 internal TTS_A and TTS_B split into separate rows.',raw_data_accessions:'PRJNA1250544'}};
 const html=sandbox.studyMarkup('42156950',[study],[study]);
 for(const useful of ['Sequencing methods','SEnd-seq','807','PMID 42156950']) assert(html.includes(useful),useful);
 for(const internal of ['Evidence scope','termination mechanism is not inferred','A 3′ end within an annotated gene',
  'Original-source coordinate convention','Author 2026 internal','author_called_endpoint']) assert(!html.includes(internal),internal);
});

test('lifted coordinates hide processing annotation without duplicate download links in study cards',()=>{
 const native={source_id:'native',publication_pmid:'123',release_status:'published_standardized',record_count:2,
  assay_family:'Term-seq',signals:[],publication:{paper_title:'Study title',journal:'Journal',published_year:2020},metadata:{}};
 const projected={...native,source_id:'projection_GCF_111111111.1_123',record_count:4,
  coordinate_projection:{method:'UCSC liftOver',source_assembly:'GCF_111111111.1',target_assembly:'GCF_222222222.2',
    downloads:[{label:'GFF3',url:'/api/assets/gff'},{label:'BED',url:'/api/assets/bed'},{label:'Original coordinates',url:'/api/assets/map'}]}};
 const html=sandbox.studyMarkup('123',[native,projected],[native,projected]);
 assert.equal((html.match(/class="study-card"/g)||[]).length,1);
 assert.match(html,/Study title/);assert.doesNotMatch(html,/Coordinate conversion:<\/strong> UCSC liftOver/);
 assert.equal((html.match(/class="source-processing"/g)||[]).length,0);
 assert.doesNotMatch(html,/href="\/api\/assets\/(?:gff|bed|map)"|Original coordinates/);
 assert.match(html,/<strong>6<\/strong>/);
 assert.doesNotMatch(html,/Mapped transcript 3′ ends|original_only_records|retained only|excluded/);
 const unchanged=sandbox.studyMarkup('123',[native],[native]);
 assert.doesNotMatch(unchanged,/Coordinate conversion|liftOver/);
});
test('one publication card counts merged or projected sites once',()=>{
 const sources=[388,331,342].map((record_count,i)=>({source_id:'S'+i,record_count,
  release_status:'published_standardized',assay_family:'Term-seq',signals:[],
  metadata:{conditions:i?'B':'A',publication_endpoints:{source_ids:['S0','S1','S2'],record_count:544}}}));
 const html=sandbox.studyMarkup('42148773',sources,sources);
 assert.match(html,/<strong>544<\/strong>/);
 assert.doesNotMatch(html,/Dataset [123]|1,061|source-heading/);
 for(const key of ['study-count','source-evidence','Sequencing methods','Conditions'])assert.equal(html.split(key).length,2);
 assert.match(html,/A; B/);
 for (const [record_count,unique_count,label] of [[105,98,'98'],[1675,1149,'1,149']]) {
  const mapped={...sources[0],metadata:{},record_count,coordinate_projection:{unique_count}};
  assert.ok(sandbox.studyMarkup('123',[mapped],[mapped]).includes('<strong>'+label+'</strong>'));
 }
});
test('study details omit redundant scope, empty groups and repeated samples',()=>{
 const study={publication_pmid:'38030608',assembly_accession:'GCF_000005845.2',assay_family:'Term-seq',
  release_status:'published_standardized',record_count:1,signals:[],
  metadata:{sample_id:'GSM1234',raw_data_accessions:'GSM1234',endpoint_scope:'processing_associated_subset',reused_data_with:'S2'}};
 const paired={source_id:'S2',publication_pmid:'33947798'};
 const html=sandbox.studyMarkup('38030608',[study],[study,paired]);
 assert.match(html,/Term-seq/);
 assert.doesNotMatch(html,/GSM1234/);
 assert.doesNotMatch(html,/Dataset scope|Direct Term-seq records only|Samples:|Shares raw data|source-reuse|<dl class="source-context"><\/dl>/);
});
test('publication detail uses the standard Term-seq label',()=>{
 const study={source_id:'BATTER_S1_021',publication_pmid:'37402717',release_status:'published_standardized',record_count:132,
  assay_family:'3′ RNA-seq (modified from Term-seq)',signals:[],
  publication:{paper_title:'Published study',journal:'Nature Communications',published_year:2023},
  metadata:{sample_strain:'B31 A3',raw_data_accessions:'GSE222087'}};
 const html=sandbox.studyMarkup('37402717',[study],[study]);
 assert.match(html, /<dd>Term-seq<\/dd>/);
 assert(!html.includes('modified from'));
 for(const useful of ['B31 A3','PMID 37402717']) assert(html.includes(useful),useful);
 assert(!html.includes('Evidence scope'));
});
test('download groups expose essential formats, recorded sizes without projection labels',()=>{
 const html=sandbox.studyDownloadsMarkup([
  {path:'GCF_123.1/metadata.tsv',url:'/metadata.tsv',bytes:0},
  {path:'GCF_123.1/sources/S1/endpoints.gff3.gz',url:'/gff',bytes:12500,source_id:'S1',pmid:'123'},
  {path:'GCF_123.1/projections/GCF_111.1/PMID_123/endpoints.bed.gz',url:'/bed',bytes:1000,original_reference:'GCF_111.1',pmid:'123'},
  {path:'GCF_123.1/sources/S2/data<.gff3',url:'/unknown',pmid:'456'}]);
 assert.equal((html.match(/class="study-download-group"/g)||[]).length,2);
 assert.equal((html.match(/referrerpolicy="no-referrer"/g)||[]).length,4);
 assert.doesNotMatch(html,/Converted from|GCF_111\.1/);
 for(const expected of ['PMID 123','12.5 KB','13.5 KB','0 B','data&lt;.gff3','Size unavailable','3′ ends (GFF3.gz)']) assert(html.includes(expected));
 assert.equal(sandbox.formatBytes(null),'Size unavailable');
 assert.equal(sandbox.formatBytes(-1),'Size unavailable');
 assert.equal(sandbox.formatBytes(1500000),'1.5 MB');
});
test('study downloads omit supporting files and prefer one compressed copy per format',()=>{
 const paths=['GCF_123.1/metadata.tsv','GCF_123.1/sources/S1/endpoints.bed','GCF_123.1/sources/S1/endpoints.bed.gz',
  'GCF_123.1/sources/S1/endpoints.gff3.gz','GCF_123.1/sources/S1/endpoints.gff3.gz.tbi',
  'GCF_123.1/sources/S1/metadata.json','GCF_123.1/sources/S1/samples.tsv',
  'GCF_123.1/projections/GCF_111.1/PMID_123/source-records.jsonl.gz','GCF_123.1/sources/S2/endpoints.gff3'];
 const actual=sandbox.essentialStudyFiles(paths.map(path=>({path})));
 assert.deepEqual(Array.from(actual,f=>f.path),[paths[0],paths[2],paths[3],paths[8]]);
 const reversed=sandbox.essentialStudyFiles(paths.toReversed().map(path=>({path})));
 assert.equal(reversed.find(f=>f.path.includes('endpoints.bed')).path,paths[2]);
});
test('experimental taxonomy omits GEM and retains GTDB as its supplement',()=>{
 const gem={...row('gem_original','','retained','P'),label:'GTDB R89 (GEM)'};
 const html=sandbox.taxonomyMarkup({default_system:'ncbi',default_version:'',records:[row('ncbi','','verified','P'),gem,row('gtdb','R207.0','verified','P')]});
 assert(html.includes('<summary>GTDB · supplementary taxonomy'));
 assert.doesNotMatch(html,/GEM|gem_original|R89|R207/);
});

test('study cards and signal summaries omit archive groups and identifiers',()=>{
 const source={source_id:'S',publication_pmid:'123',record_count:3,release_status:'published_standardized',
  assay_family:'Term-seq',metadata:{sample_id:'GSM2500131',raw_data_accessions:'GSE243807',
   raw_data_links:[{accession:'GSE243807',data_role:'primary_3prime'}],
   related_archives:[{accession:'GSE243809',data_role:'parent_series'}]},
  signals:[{signal_sample:{assay:'Term-seq',sample_id:'GSM2500131'}},
   {signal_conditions:[{assay:'Term-seq',label:'Control',samples:[{accession:'GSM7795912'}]}]}]};
 const html=sandbox.studyMarkup('123',[source],[source]);
 assert.doesNotMatch(html,/GS[EM]\d+|sequencing data|Parent series|Source series|Samples:/);
 assert.match(html,/Control/);
 assert.match(html,/PMID 123/);
});
