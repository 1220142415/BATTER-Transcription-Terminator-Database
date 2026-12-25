// Experimental extension: registered assemblies, files and browser configuration.
const VERSION = "v0.5.0";
const ID = /^GCF_\d+\.\d+$/;
const PREFIX = "genomes/experimental-only/";
const D1_READ_LIMIT_PATTERN = /D1_ERROR:.*exceeded D1's free tier daily row read limit/i;
function isD1ReadLimitError(error) {
  return D1_READ_LIMIT_PATTERN.test(error?.message || "");
}

function response(data, status = 200) {
  return new Response(JSON.stringify(data), {status, headers:{"content-type":"application/json; charset=utf-8","cache-control":"public, max-age=60"}});
}
function uri(request, path) {
  const u = new URL("/api/experimental-v05/files", request.url);
  u.searchParams.set("path", path);
  return {uri:u.href,locationType:"UriLocation"};
}
async function loadGenome(env, id) {
  return cachedD1Lookup(env.BTED_DB, `v05-genome:${env.BTED_COLLECTION_REVISION || ""}:${id}`, () =>
    env.BTED_DB.prepare("SELECT * FROM bted_experimental_v05_assemblies WHERE accession=?").bind(id).first());
}
async function loadData(env, id) {
  return cachedD1Lookup(env.BTED_DB, `v05-data:${env.BTED_COLLECTION_REVISION || ""}:${id}`, async () => {
  const [sources,files] = await Promise.all([
    env.BTED_DB.prepare("SELECT * FROM bted_experimental_v05_sources WHERE assembly_accession=? ORDER BY source_id").bind(id).all(),
    env.BTED_DB.prepare("SELECT logical_path,source_id,file_kind,byte_size,sha256,hf_revision FROM bted_experimental_v05_files WHERE assembly_accession=? ORDER BY logical_path").bind(id).all()
  ]);
  return {sources:sources.results || [],files:files.results || []};
  });
}
function toFile(files, needle) {
  return files.find(item=>item.logical_path.endsWith(needle));
}
function track(request, id, name, path, files, category, extra={}) {
  const gff=files.find(f=>f.logical_path===path);
  const tbi=files.find(f=>f.logical_path===path+".tbi");
  if (!gff||!tbi) return null;
  const trackId="bted_v05_"+(extra.source_id || name).replace(/[^A-Za-z0-9_-]/g,"_");
  return {
    type:"FeatureTrack", trackId,name,assemblyNames:[id],category,
    adapter:{type:"Gff3TabixAdapter",gffGzLocation:uri(request,gff.logical_path),index:{location:uri(request,tbi.logical_path),indexType:"TBI"}},
    displays:[btedExperimentalDisplay(trackId+"_display",category[0]==="Reference annotation"?"reference":"endpoint")],
    metadata:{...extra,sha256:gff.sha256,btedAbout:{kind:category[0]==="Reference annotation"?"reference":"endpoint",assembly:id,...extra}}
  };
}
async function experimentalV05PredictionTrack(request,env,genome,files) {
  if (!Number(genome.prediction_count)) return null;
  const fasta=toFile(files,"/reference/reference.fa.gz");
  if (!fasta) throw dataReleaseError("prediction_reference_mismatch");
  const assets=files.filter(f=>f.logical_path.includes("/predictions/")).map(f=>({
    ...f,asset_kind:f.logical_path.endsWith(".bed")?"bed":f.logical_path.endsWith(".tbi")?"tbi":"gff3",is_public:1
  }));
  const storage = await experimentalStorage(request, env);
  const manifest={assets:Object.fromEntries(assets.map(f=>[f.logical_path,{
    ...f,revision:f.hf_revision,
    url:experimentalOrigin(storage, f, `https://huggingface.co/datasets/liurulong/terminator/resolve/${f.hf_revision}/${VERSION}/${f.logical_path}`)
  }]))};
  return experimentalPredictionTrack(request,manifest,{...genome,organism_name:genome.organism},assets,genome.accession,fasta);
}
async function experimentalV05Config(request,env,genome) {
  const id=genome.accession;
  const contigs=JSON.parse(genome.contigs_json);
  const {sources,files}=await loadData(env,id);
  const fasta=toFile(files,"/reference/reference.fa.gz");
  const fai=toFile(files,"/reference/reference.fa.gz.fai");
  const gzi=toFile(files,"/reference/reference.fa.gz.gzi");
  if (!fasta||!fai||!gzi) return response({error:"reference_files_missing"},503);
  const refTrack={type:"ReferenceSequenceTrack",trackId:"bted_v05_reference",name:"Reference sequence",
    metadata:referenceTrackMetadata(id,"NCBI",{bases:Object.values(contigs).reduce((a,b)=>a+b,0),contigs:Object.keys(contigs).length},{uri:uri(request,fasta.logical_path).uri,compressed:true},`https://www.ncbi.nlm.nih.gov/datasets/genome/${id}/`),adapter:{
    type:"BgzipFastaAdapter",fastaLocation:uri(request,fasta.logical_path),faiLocation:uri(request,fai.logical_path),gziLocation:uri(request,gzi.logical_path)
  }};
  const tracks=[];
  const gene=toFile(files,"/annotations/genes.gff3.gz");
  if (gene) {
    const t=track(request,id,"Reference gene annotation",gene.logical_path,files,["Reference annotation"],{
      annotation_source:"NCBI",annotation_type:"Gene annotation",
      reference:`${genome.organism} · ${id}`,reference_name:Object.keys(JSON.parse(genome.contigs_json))[0],
      reference_url:`https://www.ncbi.nlm.nih.gov/datasets/genome/${id}/`,explanation:"NCBI gene annotation.",
      btedDownloads:[{kind:"reference",label:"Gene annotation (GFF3)",url:uri(request,gene.logical_path).uri,filename:`${id}.genes.gff3.gz`}]
    });
    if(t)tracks.push(t);
  }
  for (const s of sources) {
    const endpoint=files.find(f=>f.source_id===s.source_id&&f.logical_path.endsWith("/endpoints.gff3.gz"));
    if(!endpoint)continue;
    const m=JSON.parse(s.metadata_json);
    const t=track(request,id,endpointTitle(s.pmid, s.assay),endpoint.logical_path,files,["Experimental transcript 3′ ends"],{
      source_id:s.source_id,record_count:s.record_count,
      ...(m.publication_endpoints ? {btedPublicationMerge:m.publication_endpoints} : {}),
      btedContigCounts:Object.keys(contigs).length===1?{[Object.keys(contigs)[0]]:s.record_count}:m.contig_counts || null,
      evidence_class:s.evidence_class,assay:displaySequencingMethod(s.assay),
      paper_title:m.paper_title,title:m.paper_title,pmid:s.pmid,doi:s.doi,
      authors:m.citation?.authors || "",
      pubmed_url:`https://pubmed.ncbi.nlm.nih.gov/${s.pmid}/`,doi_url:`https://doi.org/${s.doi}`,
      evidence:s.evidence_class,limitations:m.scientific_caveat || "",gff3_url:uri(request,endpoint.logical_path).uri,
      explanation:"Study records counted separately.",
      btedDownloads:[{kind:"endpoint",label:"Transcript 3′ ends (GFF3)",url:uri(request,endpoint.logical_path).uri,filename:`${s.source_id}.endpoints.gff3.gz`,source_id:s.source_id}],
    });
    if(t)tracks.push(t);
  }
  try {
    const prediction=await experimentalV05PredictionTrack(request,env,genome,files);
    if (prediction) tracks.push(prediction);
  } catch (error) { return dataReleaseErrorResponse(error); }
  const first=Object.entries(contigs).sort((a,b)=>b[1]-a[1])[0];
  const sessionTracks=tracks.map((t,i)=>({
    id:"exp_v05_t"+(i+1),type:"FeatureTrack",configuration:t.trackId,
    displays:[{id:"exp_v05_d"+(i+1),type:"LinearBasicDisplay",configuration:t.displays[0].displayId}]
  }));
  sessionTracks.unshift({id:"exp_v05_ref",type:"ReferenceSequenceTrack",configuration:refTrack.trackId,
    displays:[{id:"exp_v05_ref_d",type:"LinearReferenceSequenceDisplay",configuration:refTrack.trackId+"-LinearReferenceSequenceDisplay",showTranslation:true,heightPreConfig:120}]});
  return response(applyPrimaryEndpointClassification(await addProjectionTracks(applyPublicationEndpointMerges({
    plugins:[{name:"BTEDTrackPlugin",esmUrl:new URL(BTED_PLUGIN_PATH,request.url).href}],
    configuration:btedExperimentalTheme(),
    assemblies:[{name:id,displayName:genome.organism,sequence:refTrack}],
    tracks,defaultSession:{name:"BTED experimental v0.5.0",views:[{
      id:"exp_v05_view",type:"LinearGenomeView",name:genome.organism,bpPerPx:1,offsetPx:0,
      displayedRegions:[{refName:first[0],start:0,end:first[1],reversed:false,assemblyName:id}],
      tracks:sessionTracks
    }]},
    metadata:{assembly_accession:id,release_version:VERSION,hf_revision:genome.hf_revision,source_count:sources.length,endpoint_count:genome.endpoint_count,prediction_count:Number(genome.prediction_count || 0)}
  }, request, files),request,env,id), primaryCdsAdapter(request, files, id)));
}

async function experimentalV05PageMetadata(request,env,genome,directory,classifications) {
  const {sources,files}=await loadData(env,genome.accession);
  const prediction=await experimentalV05PredictionTrack(request,env,genome,files);
  const sourceData=sources.map(source=>{
    const metadata=publishedMetadata(JSON.parse(source.metadata_json), env.BTED_HF_LAYOUT);
    return {
      source_id:source.source_id,assembly_accession:genome.accession,
      publication_pmid:source.pmid,species:genome.organism,assay_family:displaySequencingMethod(source.assay),
      evidence_class:source.evidence_class,record_count:source.record_count,
      release_status:"published_standardized",signals:[],
      metadata:{...metadata,title:metadata.paper_title,
        interpretation_note:metadata.scientific_caveat || metadata.interpretation_note,
        raw_data_accessions:(metadata.raw_accessions || metadata.original_experiment_accessions || []).join(";")},
      publication:{pmid:source.pmid,doi:source.doi,paper_title:metadata.paper_title,
        journal:metadata.journal,published_year:metadata.publication_year,citation:metadata.citation || {}}
    };
  });
  return {
    release_version:VERSION,metadata_source:"d1",hf_revision:genome.hf_revision,
    assembly:{accession:genome.accession,organism_name:genome.organism,
      reference_url:`https://www.ncbi.nlm.nih.gov/datasets/genome/${genome.accession}/`,
      directory,classifications,contigs:Object.entries(JSON.parse(genome.contigs_json)).map(([contig_accession,length_bp])=>({contig_accession,length_bp}))},
    predictions:prediction?{count:Number(genome.prediction_count),run:genome.prediction_run,revision:genome.prediction_revision,method:"BATTER",reference_scope:"experimental",
      reference_bases:Object.values(JSON.parse(genome.contigs_json)).reduce((a,b)=>a+b,0),
      reference_contigs:Object.keys(JSON.parse(genome.contigs_json)).length,
      downloads:prediction.metadata.btedDownloads}:null,sources:sourceData,record_count:genome.endpoint_count,
    study_count:new Set(sources.map(source=>source.pmid)).size,
    downloads:[{path:`${genome.accession}/metadata.tsv`,url:`/api/assemblies/${genome.accession}/metadata.tsv`},
      ...files.filter(file=>file.source_id).map(file=>({
        path:`${genome.accession}/sources/${file.source_id}/${file.file_kind}`,
        url:uri(request,file.logical_path).uri,bytes:file.byte_size,source_id:file.source_id,
        pmid:sources.find(source=>source.source_id===file.source_id)?.pmid}))]
  };
}
async function fileProxy(request,env,url) {
  const path=url.searchParams.get("path")||"";
  if(!path.startsWith(PREFIX)||path.length>1024||path.includes("..")||path.includes("?")||path.includes("#"))return response({error:"invalid_file"},400);
  const f=await cachedD1Lookup(env.BTED_DB, `v05-file:${env.BTED_COLLECTION_REVISION || ""}:${path}`, () =>
    env.BTED_DB.prepare("SELECT * FROM bted_experimental_v05_files WHERE logical_path=?").bind(path).first());
  if(!f || !/^[0-9a-f]{40}$/.test(f.hf_revision))return response({error:"unregistered_file"},404);
  const registered="https://huggingface.co/datasets/liurulong/terminator/resolve/"+f.hf_revision+"/"+VERSION+"/"+path.split("/").map(encodeURIComponent).join("/");
  let origin;
  try { origin = experimentalOrigin(await experimentalStorage(request, env), f, registered); }
  catch (error) { return dataReleaseErrorResponse(error); }
  const range=request.headers.get("range");
  if(range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range))return response({error:"invalid_range"},416);
  const header={};if(range)header.range=range;
  let upstream;
  try{upstream=await fetch(origin,{method:request.method,headers:header,redirect:"follow"});}
  catch{return response({error:"origin_unavailable"},502);}
  if(![200,206,304,416].includes(upstream.status))return response({error:"upstream_unavailable"},502);
  if(upstream.status===206) {
    const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(upstream.headers.get("content-range")||"");
    if(!match || Number(match[3])!==f.byte_size || Number(match[2])<Number(match[1])) return response({error:"upstream_range_mismatch"},502);
  }
  const headers=new Headers();
  for(const h of ["content-type","content-length","content-range","accept-ranges"]) {
    if(upstream.headers.has(h))headers.set(h,upstream.headers.get(h));
  }
  headers.set("cache-control","public,max-age=300");
  headers.set("x-bted-revision",f.hf_revision);
  headers.set("x-bted-sha256",f.sha256);
  return new Response(request.method==="HEAD"?null:upstream.body,{status:upstream.status,headers});
}
async function experimentalV05Api(request,env) {
  if (!["GET","HEAD"].includes(request.method)) return new Response(null,{status:405,headers:{allow:"GET, HEAD"}});
  const url=new URL(request.url);
  if(url.pathname==="/api/experimental-v05/files")return fileProxy(request,env,url);
  if(url.pathname==="/api/experimental-v05/assemblies") {
    return json({ error: "endpoint_retired", collections: "/api/collections" }, 410, { "cache-control": "no-store" });
  }
  const match=/^\/api\/experimental-v05\/assemblies\/(GCF_\d+\.\d+)(?:\/(config))?$/.exec(url.pathname);
  if(!match)return response({error:"not_found"},404);
  const genome=await loadGenome(env,match[1]);
  if(!genome)return response({error:"not_found"},404);
  if(match[2]==="config")return experimentalV05Config(request,env,genome);
  const {sources,files}=await loadData(env,genome.accession);
  return response({assembly:{...genome,contigs:JSON.parse(genome.contigs_json),contigs_json:undefined},
    source_count:sources.length,sources:sources.map(s=>({source_id:s.source_id,record_count:s.record_count,pmid:s.pmid,doi:s.doi,assay:displaySequencingMethod(s.assay),evidence_class:s.evidence_class,metadata:publishedMetadata(JSON.parse(s.metadata_json), env.BTED_HF_LAYOUT)})),
    files:files.map(f=>({...f,url:"/api/experimental-v05/files?path="+encodeURIComponent(f.logical_path)})),hf_revision:genome.hf_revision});
}

const PUBLIC_EVIDENCE = new Set([
  "observed_signal",
  "called_endpoint",
  "author_called_endpoint",
  "curated_record",
]);

const CURRENT_RELEASE_VERSION = "v0.4.0";
const RETIRED_RELEASE_ARCHIVE = "data/archive/BTED-v0.2.0.tar.gz";
const DATA_RELEASE_MANIFEST_PATH = "/assets/data-release.json";
// A published merge describes one assembly and publication, independently of display names.
export function applyPublicationEndpointMerges(config, request, files) {
  const groups = new Map();
  for (const track of config.tracks || []) {
    const merge = track.metadata?.btedPublicationMerge;
    if (track.metadata?.btedAbout?.kind !== "endpoint" || !merge) continue;
    const key = `${track.assemblyNames?.join("|")}:${merge.paper_key}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(track);
  }
  for (const tracks of groups.values()) {
    const first = tracks[0], merge = first.metadata.btedPublicationMerge;
    const sourceIds = [...new Set(tracks.flatMap(t => t.metadata.source_ids || [t.metadata.source_id]).filter(Boolean))];
    // A source-filtered request retains its original source-specific records.
    if (sourceIds.length !== merge.source_ids.length || !merge.source_ids.every(id => sourceIds.includes(id))) continue;
    if (tracks.some(t => JSON.stringify(t.metadata.btedPublicationMerge) !== JSON.stringify(merge))) throw dataReleaseError("publication_merge_conflict");
    const location = path => {
      const file = files.find(f => f.logical_path === path);
      if (!file) throw dataReleaseError("publication_merge_file_missing");
      return file.asset_key ? { uri: assetUrl(request, file.asset_key), locationType: "UriLocation" } : uri(request, path);
    };
    const gff = location(merge.logical_path), index = location(merge.logical_path + ".tbi"), download = location(merge.download_path);
    const sourceDownloads = tracks.flatMap(t => t.metadata.btedDownloads || []);
    const assays = [...new Set(tracks.flatMap(t => [t.metadata.assay, t.metadata.btedAbout?.assay]).filter(Boolean))];
    const evidence = [...new Set(tracks.map(t => t.metadata.evidence_class).filter(Boolean))].join(", ");
    const about = { ...first.metadata.btedAbout, source_ids: sourceIds, record_count: merge.record_count,
      source_record_count: merge.raw_record_count, assay: assays.join(" / "), evidence,
      gff3_url: download.uri, explanation: "Unique same-strand endpoints for this publication; original source records are retained in downloads." };
    delete about.source_id;
    const metadata = { ...first.metadata, source_ids: sourceIds, record_count: merge.record_count,
      raw_record_count: merge.raw_record_count, btedContigCounts: merge.contig_counts,
      btedMergedPublication: merge.paper_key, assay: assays.join(" / "), evidence_class: evidence,
      GFF3_download: download.uri, logical_path: merge.logical_path, btedAbout: about,
      btedDownloads: [
        { kind: "endpoint", label: "Merged unique endpoints GFF3", url: download.uri, filename: `${merge.paper_key}.endpoints.gff3` },
        { kind: "bed", label: "Merged unique endpoints BED", url: location(merge.bed_path).uri, filename: `${merge.paper_key}.endpoints.bed.gz` },
        { kind: "provenance", label: "Original records and source mapping", url: location(merge.records_path).uri, filename: `${merge.paper_key}.source-records.jsonl.gz` },
        ...sourceDownloads.map((d, i) => ({ ...d, label: `Original source ${i + 1} GFF3` })),
      ] };
    delete metadata.source_id; delete metadata.btedPublicationMerge;
    const merged = { ...first, name: `${merge.pmid ? "PMID " + merge.pmid : "DOI " + merge.doi}${assays.length ? " · " + assays.join(" / ") : ""}`,
      adapter: { type: "Gff3TabixAdapter", gffGzLocation: gff, index: { location: index, indexType: "TBI" } }, metadata };
    const removed = new Set(tracks.slice(1).map(t => t.trackId));
    config.tracks = config.tracks.filter(t => !removed.has(t.trackId)).map(t => t === first ? merged : t);
    for (const view of config.defaultSession?.views || []) {
      if (view.tracks) view.tracks = view.tracks.filter(t => !removed.has(typeof t.configuration === "string" ? t.configuration : t.configuration?.trackId));
    }
  }
  return config;
}

export function primaryCdsAdapter(request, files, accession) {
  const path = `genomes/experimental-only/${accession}/annotations/primary-cds.gff3.gz`;
  const gff = files.find(file => file.logical_path === path);
  if (!gff) return null;
  const index = files.find(file => file.logical_path === path + ".tbi");
  if (!index) throw dataReleaseError("primary_cds_index_missing");
  const location = file => file.asset_key
    ? { uri: assetUrl(request, file.asset_key), locationType: "UriLocation" }
    : uri(request, file.logical_path);
  return { type: "Gff3TabixAdapter", gffGzLocation: location(gff),
    index: { location: location(index), indexType: "TBI" } };
}

// Only the selector gets this track. The plugin reads its sources on first use.
function addCombinedEndpoints(config) {
  const groups = new Map();
  for (const track of config.tracks || []) {
    const meta = track.metadata, about = meta?.btedAbout;
    if (!track.adapter || about?.kind !== 'endpoint' || meta.btedCombined || track.assemblyNames?.length !== 1) continue;
    const assembly = track.assemblyNames[0];
    const pmid = String(about.pmid || '').match(/^\d+$/)?.[0];
    const doi = String(about.doi || about.doi_url || '').replace(/^https?:\/\/doi\.org\//i, '').match(/^10\.\d{4,9}\/\S+$/i)?.[0];
    if (!pmid && !doi) continue;
    if (!groups.has(assembly)) groups.set(assembly, []);
    groups.get(assembly).push({ adapter: track.adapter.endpointAdapter || track.adapter,
      pmid, doi, method: displaySequencingMethod(about.assay || meta.assay || ''),
      sources: meta.source_ids || [meta.source_id || track.trackId], origin: meta.original_assembly || assembly });
  }
  for (const [assembly, inputs] of groups) {
    const trackId = `bted_combined_${assembly}`;
    if (config.tracks.some(t => t.trackId === trackId)) continue;
    const papers = new Map(inputs.filter(i => i.doi && i.pmid).map(i => [i.doi.toLowerCase(), i.pmid]));
    for (const input of inputs) input.study = input.pmid || papers.get(input.doi.toLowerCase()) || input.doi.toLowerCase();
    if (new Set(inputs.map(i => i.study)).size < 2) continue;
    config.tracks.push({ type: 'FeatureTrack', trackId, name: 'Combined transcript 3′ ends',
      category: [config.tracks.find(t => t.metadata?.btedAbout?.kind === 'endpoint' && t.assemblyNames?.includes(assembly))?.category?.[0] || 'Experimental transcript 3′ ends'],
      assemblyNames: [assembly], adapter: { inputs },
      displays: [btedExperimentalDisplay(trackId + '_display', 'endpoint')],
      metadata: { btedCombined: true, btedAbout: { kind: 'endpoint', assembly,
        assay: [...new Set(inputs.map(i => i.method).filter(Boolean))].join(' / '),
        evidence: 'Distinct transcript 3′ ends across studies' },
        btedDownloads: ['gff3','bed'].map(format => ({ kind: format === 'bed' ? 'bed' : 'endpoint',
          label: `Combined transcript 3′ ends (${format.toUpperCase()})`, combined: format,
          filename: `${assembly}.combined.${format}` })) } });
  }
}

export function applyPrimaryEndpointClassification(config, cdsAdapter = null) {
  addCombinedEndpoints(config);
  for (const track of config.tracks || []) {
    if (!track.adapter || !["endpoint", "prediction"].includes(track.metadata?.btedAbout?.kind) || track.adapter.type === "BTEDPrimaryEndpointAdapter") continue;
    const annotation = config.tracks.find(candidate => candidate.metadata?.btedAbout?.kind === "reference"
      && candidate.assemblyNames?.some(name => track.assemblyNames?.includes(name)));
    const assembly = config.assemblies?.find(candidate => track.assemblyNames?.includes(candidate.name));
    track.adapter = { type: "BTEDPrimaryEndpointAdapter", endpointAdapter: track.adapter,
      ...(track.metadata.btedDeduplicateSites ? { deduplicateSites: true } : {}),
      ...(track.metadata.btedReferenceMap ? { referenceMap: track.metadata.btedReferenceMap } : {}),
      ...(cdsAdapter || annotation?.adapter ? { annotationAdapter: cdsAdapter || annotation.adapter } : {}),
      ...(assembly?.sequence?.adapter ? { sequenceAdapter: assembly.sequence.adapter } : {}) };
  }
  return config;
}

const BTED_PLUGIN_PATH = "/jbrowse/plugins/bted-track-plugin.js?v=86";

function referenceTrackMetadata(assembly, source, reference, fasta, referenceUrl = "") {
  const btedDownloads = [{ kind: "sequence", label: "Reference sequence (FASTA)", url: fasta.uri,
    filename: `${assembly}.reference.fa${fasta.compressed ? ".gz" : ""}` }];
  return { btedDownloads, btedAbout: { kind: "sequence", assembly, evidence: source,
    bases: reference.bases, contigs: reference.contigs, reference_url: referenceUrl } };
}

function btedExperimentalDisplay(displayId,kind) {
  const renderer={type:"SvgFeatureRenderer",color1:"jexl:btedStrandColor(feature)",color2:"jexl:btedStrandColor(feature)"};
  return kind === "endpoint"
    ? {type:"LinearBasicDisplay",displayId,showLabels:false,height:140,renderer:{...renderer,height:14,showLabels:false,labels:{name:"jexl:btedFeatureLabel(feature)"},mouseover:"jexl:btedFeatureLabel(feature)"}}
    : {type:"LinearBasicDisplay",displayId,height:130,filter:{genes:"only"},jexlFilters:["get(feature,'type')!='region'"],renderer:{...renderer,showDescriptions:false,labels:{name:"jexl:btedAnnotationLabel(feature)"},mouseover:"jexl:btedAnnotationTooltip(feature)"}};
}
function btedExperimentalTheme() {
  return {theme:{palette:{primary:{main:"#1E4E79"},secondary:{main:"#475569"},tertiary:{main:"#EEF4FA"},
    text:{primary:"#0F172A",secondary:"#64748B"},background:{default:"#F8FAFC",paper:"#FFFFFF"},divider:"#E2E8F0"},
    typography:{fontFamily:'"Segoe UI", -apple-system, BlinkMacSystemFont, Arial, sans-serif'}}};
}

async function referenceProjections(env) {
  if (env.BTED_REFERENCE_PROJECTIONS !== "on") return [];
  return cachedD1Lookup(env.BTED_DB, `reference-projections:${env.BTED_COLLECTION_REVISION}`, async () => {
    const { results } = await env.BTED_DB.prepare("SELECT source_accession,target_accession,descriptor_json FROM bted_reference_projections WHERE active=1 ORDER BY source_accession").bind().all();
    return results.map(row => ({ ...JSON.parse(row.descriptor_json), source_assembly:row.source_accession, target_assembly:row.target_accession }));
  });
}

function projectionReferenceStatus(accession, projections) {
  const outgoing = projections.filter(p => p.source_assembly === accession);
  return { status:outgoing.length ? "original" : "unified", targets:outgoing.map(p => p.target_assembly),
    sources:projections.filter(p => p.target_assembly === accession).map(p => p.source_assembly) };
}

async function projectedStudySources(groups, env) {
  if (!groups.length) return [];
  const ids = [...new Set(groups.flatMap(g => g.source_ids))], pmids = [...new Set(groups.map(g => g.pmid))];
  const placeholders = ids.map(() => "?").join(",");
  const [legacy, extension, papers, accessions] = await Promise.all([
    env.BTED_DB.prepare(`SELECT source_id,assembly_accession,publication_pmid,assay_family,evidence_class,metadata_json FROM sources WHERE release_version=? AND source_id IN (${placeholders})`).bind(CURRENT_RELEASE_VERSION,...ids).all(),
    env.BTED_EXPERIMENTAL_V05 === "on" ? env.BTED_DB.prepare(`SELECT source_id,assembly_accession,pmid AS publication_pmid,doi,assay AS assay_family,evidence_class,metadata_json FROM bted_experimental_v05_sources WHERE source_id IN (${placeholders})`).bind(...ids).all() : {results:[]},
    env.BTED_DB.prepare(`SELECT * FROM publications WHERE pmid IN (${pmids.map(() => "?").join(",")})`).bind(...pmids).all(),
    env.BTED_DB.prepare(`SELECT source_id,accession,external_url FROM source_accessions WHERE release_version=? AND source_id IN (${placeholders}) ORDER BY ordinal,accession`).bind(CURRENT_RELEASE_VERSION,...ids).all(),
  ]);
  const originals = new Map([...legacy.results,...extension.results].map(({metadata_json, ...row}) => [row.source_id, { ...row, metadata: publishedMetadata(JSON.parse(metadata_json || "{}"), env.BTED_HF_LAYOUT) }]));
  return groups.map(group => {
    const sources = group.source_ids.map(id => originals.get(id));
    if (sources.some(s => !s || s.assembly_accession !== group.source_assembly || String(s.publication_pmid) !== String(group.pmid))) throw new Error("projection_source_metadata_missing");
    const first = sources[0], original = first.metadata, metadata = {};
    for (const field of ["sample_strain","genotype","conditions","replicate_label","replicate_type","sample_id","endpoint_scope"])
      if (original[field] && sources.every(s => s.metadata[field] === original[field])) metadata[field] = original[field];
    metadata.raw_data_accessions = [...new Set(sources.flatMap(s => String(s.metadata.raw_data_accessions || (s.metadata.raw_accessions || s.metadata.original_experiment_accessions || []).join(';')).split(/[;,\s]+/)).filter(Boolean))].join(';');
    const rawLinks = sources.flatMap(s => Array.isArray(s.metadata.raw_data_links) ? s.metadata.raw_data_links : []);
    rawLinks.push(...accessions.results.filter(r => group.source_ids.includes(r.source_id)).map(r => ({accession:r.accession,url:r.external_url})));
    metadata.raw_data_links = [...new Map(rawLinks.filter(r => r.accession).map(r => [r.accession+'|'+r.url,r])).values()];
    const paper = papers.results.find(p => String(p.pmid) === String(group.pmid));
    const publication = paper ? {...paper,citation:JSON.parse(paper.citation_json || "{}")} : {
      pmid:group.pmid,doi:first.doi || original.doi,paper_title:original.paper_title || original.title,
      journal:original.journal,published_year:original.publication_year,citation:original.citation || {}};
    return {source_id:`projection_${group.source_assembly}_${group.pmid}`,assembly_accession:group.target_assembly,
      publication_pmid:group.pmid,assay_family:displaySequencingMethod(group.assay),evidence_class:first.evidence_class,
      record_count:group.record_count,release_status:"published_standardized",signals:[],metadata,publication,
      coordinate_projection:{method:"UCSC liftOver",source_assembly:group.source_assembly,target_assembly:group.target_assembly,
        original_source_ids:group.source_ids,unique_count:group.unique_count,
        downloads:[{label:"GFF3",url:group.gff3_url,file:"endpoints.gff3.gz"},{label:"BED",url:group.bed_url,file:"endpoints.bed.gz"}]}};
  });
}

// The same release asset supplies the bulk download and every unified genome.
const curatedDownload = Symbol("curatedDownload");
async function curatedExport(env, name) {
  return cachedD1Lookup(env.BTED_DB, "export:" + env.BTED_COLLECTION_REVISION + ":" + name, async () => {
    const row = await env.BTED_DB.prepare("SELECT payload FROM bted_curated_exports WHERE name = ?").bind(name).first();
    if (!row) throw new Error("curated_metadata_missing");
    if (name === "archive-roles.json") return row.payload;
    const records = JSON.parse(row.payload);
    const keys = Object.keys(records[0]);
    return [keys.join("\t"), ...records.map(record => keys.map(key => record[key]).join("\t"))].join("\n") + "\n";
  });
}

// Keep sample strains and archive identifiers in the source registry only.
function publicMetadataTsv(text, env) {
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  const columns = lines[0].split("\t");
  const visible = columns.map((key, i) => i).filter(i => !["sample_strain", "raw_data_accessions"].includes(columns[i]));
  if (visible.length === columns.length) return text;
  return lines.map(line => {
    const fields = line.split("\t");
    const key = fields[columns.indexOf("assembly")] + ":" + fields[columns.indexOf("pmid")];
    const entry = env.BTED_STUDY_COUNTS?.[key];
    const count = columns.indexOf("record_count");
    if (entry && Number(fields[count]) === entry.raw) fields[count] = String(entry.unique);
    return visible.map(i => fields[i]).join("\t");
  }).join("\n") + "\n";
}

async function curatedRows(env, accession, status) {
  if (env.BTED_CURATED_METADATA !== "on") return null;
  const catalog = await cachedD1Lookup(env.BTED_DB, "curated:" + env.BTED_COLLECTION_REVISION, async () => {
    const [text, roles] = await Promise.all([curatedExport(env, "experimental-metadata.tsv"), curatedExport(env, "archive-roles.json")]);
    const [header, ...lines] = text.replace(/\r?\n$/, "").split(/\r?\n/);
    const columns = header.split("\t"), byAssembly = new Map(), rules = JSON.parse(roles);
    for (const line of lines) {
      const fields = line.split("\t");
      const get = key => fields[columns.indexOf(key)];
      const id = get("assembly"), pmid = get("pmid");
      if (!byAssembly.has(id)) byAssembly.set(id, new Map());
      const raw = get("raw_data_accessions");
      const ids = raw.split(/[;,\s]+/).filter(Boolean);
      const rule = rules[pmid + ":" + id] || rules[pmid] || {};
      byAssembly.get(id).set(pmid, {line, ids, raw, rule, assay:get("assay"), conditions:get("conditions")});
    }
    return {header, byAssembly};
  });
  const original = status?.status === "original";
  const rows = catalog.byAssembly.get(original ? status.targets[0] : accession);
  if (!rows) throw new Error("curated_reference_missing");
  return {header:catalog.header, rows, original};
}

function archiveLink(accession, data_role) {
  const id = encodeURIComponent(accession);
  const url = /^GS[EM]\d+$/.test(accession) ? "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=" + id
    : accession.startsWith("E-MTAB-") ? "https://www.ebi.ac.uk/biostudies/arrayexpress/studies/" + id
    : "https://www.ebi.ac.uk/ena/browser/view/" + id;
  return {accession, data_role, url};
}

function archiveFields(row) {
  const {ids, raw, rule} = row;
  const links = ids.map(id => archiveLink(id, rule.reused ? "reused" : "primary_3prime"));
  const related = Object.entries(rule.related || {}).flatMap(([role, values]) =>
    values.map(id => archiveLink(id, role)));
  return {raw_data_accessions:raw, raw_data_links:links, related_archives:related,
    archive_note:rule.note || "", ...(rule.reused ? {reused_data_accessions:ids, sequencing_origin:"reused"} : {}),
    ...(rule.conflict ? {coordinate_review_status:"unverified", reported_reference:rule.conflict[0],
      signal_header_reference:rule.conflict[1]} : {})};
}

async function curatePage(data, env) {
  const table = await curatedRows(env, data.assembly.accession, data.reference_status);
  if (!table) return data;
  const sources = [...data.sources, ...data.projected_studies];
  const counts = new Map();
  for (const s of sources) {
    const pmid = String(s.publication_pmid), row = table.rows.get(pmid);
    if (!row || s.release_status !== "published_standardized" || !Number(s.record_count)) continue;
    counts.set(pmid, (counts.get(pmid) || 0) + Number(s.record_count));
    if (row.assay) s.assay_family = row.assay;
    const m = s.metadata = {...s.metadata};
    if (row.conditions) m.conditions = row.conditions;
    if (!Object.keys(row.rule).length && !s.coordinate_projection && !table.original) continue;
    Object.assign(m, archiveFields(row));
    for (const key of ["raw_accessions","original_experiment_accessions"]) if (key in m) m[key] = row.ids;
    if (row.rule.tables) m.endpoint_source = row.rule.tables[s.source_id] || row.rule.note;
    if (s.coordinate_projection) m.sequencing_origin = "projected";
  }
  // Preserve source counts for provenance. Public cards count sites within each publication.
  data.publication_counts = {};
  for (const [pmid, raw] of counts) {
    const entry = env.BTED_STUDY_COUNTS?.[data.assembly.accession + ":" + pmid];
    if (entry?.raw === raw) data.publication_counts[pmid] = entry.unique;
  }
  if (data.study_view && !table.original) {
    data.study_view.record_count = [...counts].reduce((n, [pmid, raw]) => n + (data.publication_counts[pmid] ?? raw), 0);
    data.study_view.study_count = counts.size;
  }
  const lines = [table.header];
  for (const [pmid, row] of table.rows) {
    if (!table.original) { lines.push(row.line); continue; }
    if (!counts.has(pmid)) continue;
    const fields = row.line.split("\t"), names = table.header.split("\t");
    const taxonomy = data.assembly.classifications?.records?.find(r => r.system === "ncbi");
    fields[names.indexOf("assembly")] = data.assembly.accession;
    fields[names.indexOf("record_count")] = String(counts.get(pmid));
    fields[names.indexOf("species")] = sources.find(s => String(s.publication_pmid) === pmid)?.species || "";
    fields[names.indexOf("NCBI_taxonomy_taxid")] = taxonomy?.tax_id || "";
    const taxIndex = names.includes("taxonomy") ? names.indexOf("taxonomy") : names.indexOf("taxonomy_lineage");
    if (taxIndex >= 0) fields[taxIndex] = taxonomy ? taxonomyString(taxonomy) : "";
    lines.push(fields.join("\t"));
  }
  if (lines.length === 1) throw new Error("curated_rows_missing");
  data[curatedDownload] = publicMetadataTsv(lines.join("\n") + "\n", env);
  return data;
}

async function curateTracks(config, env, accession) {
  const status = config.metadata?.reference_status || (env.BTED_CURATED_METADATA === "on"
    ? projectionReferenceStatus(accession, await referenceProjections(env)) : null);
  const table = await curatedRows(env, accession, status);
  if (!table) return config;
  for (const track of config.tracks) {
    const meta = track.metadata, about = meta?.btedAbout;
    if (!["endpoint", "signal"].includes(about?.kind)) continue;
    const pmid = String(about.pmid || meta.pmid);
    const entry = env.BTED_STUDY_COUNTS?.[accession + ":" + pmid];
    if (about.kind === "endpoint" && entry?.contigs && Number(about.record_count) === entry.raw) {
      meta.btedDeduplicateSites = true;
      meta.btedContigCounts = entry.contigs;
      about.source_record_count = entry.raw;
      meta.record_count = about.record_count = entry.unique;
    }
    const row = table.rows.get(pmid);
    if (about.kind === "endpoint" && row?.conditions) about.conditions = row.conditions;
    if (about.kind === "endpoint" && row?.assay) {
      meta.assay = about.assay = row.assay;
      track.name = endpointTitle(pmid, row.assay);
    }
    if (!row || (!Object.keys(row.rule).length && !meta.original_assembly && !table.original)) continue;
    if (about.kind === "signal") {
      const direct = String(about.sample_id || about.raw_data_accessions || "").split(/[,;\s]+/).filter(Boolean);
      const links = direct.filter(id => /^GSM\d+$/.test(id) || row.ids.includes(id)).map(id => archiveLink(id, "primary_3prime"));
      Object.assign(about, {raw_data_accessions:links.map(l => l.accession).join(";"), raw_data_url:links[0]?.url || "", archive_note:row.rule.note || ""});
      Object.assign(meta, {raw_data_accessions:about.raw_data_accessions, raw_data_links:links.map(l => l.url).join(" ; ")});
      continue;
    }
    const fields = archiveFields(row);
    if (meta.original_assembly) fields.sequencing_origin = "projected";
    Object.assign(about, fields, {raw_data_url:fields.raw_data_links[0]?.url || ""});
    Object.assign(meta, {raw_data_accessions:row.raw, raw_data_links:fields.raw_data_links.map(l => l.url).join(" ; ")});
  }
  return config;
}

async function projectionPageMetadata(data, env) {
  if (env.BTED_REFERENCE_PROJECTIONS !== "on") return data;
  const projections = await referenceProjections(env), accession = data.assembly.accession;
  data.reference_status = projectionReferenceStatus(accession, projections);
  data.projected_sources = projections.filter(p => p.target_assembly === accession).flatMap(p => p.groups)
    .map(({ map_url, ...group }) => group);
  // Projections are views of existing experiments, not additional source records.
  data.projected_record_count = data.projected_sources.reduce((n,g) => n + g.record_count,0);
  data.projected_studies = await projectedStudySources(data.projected_sources,env);
  const visibleSources = [...(data.sources || []),...data.projected_studies].filter(s => s.release_status === "published_standardized" && Number(s.record_count)>0);
  data.study_view = {record_count:Number(data.record_count)+data.projected_record_count,
    study_count:data.projected_studies.length ? new Set(visibleSources.map(s => s.publication_pmid)).size : data.study_count};
  const projectedDownloads = await Promise.all(data.projected_studies.flatMap(s => s.coordinate_projection.downloads.map(async f => {
    const asset = await publicAsset(env, CURRENT_RELEASE_VERSION, decodeURIComponent(f.url.split('/').pop()));
    return {path:`${accession}/projections/${s.coordinate_projection.source_assembly}/PMID_${s.publication_pmid}/${f.file}`,
      url:f.url,bytes:asset?.byte_size,pmid:s.publication_pmid,original_reference:s.coordinate_projection.source_assembly};
  })));
  data.downloads = [...(data.downloads || []),...projectedDownloads];
  return curatePage(data, env);
}

function predictionTracksLast(config) {
  const ids = new Set(config.tracks.filter(track => track.metadata?.btedAbout?.kind === "prediction").map(track => track.trackId));
  config.tracks.sort((a, b) => Number(ids.has(a.trackId)) - Number(ids.has(b.trackId)));
  const predicted = track => ids.has(typeof track.configuration === "string" ? track.configuration : track.configuration?.trackId);
  for (const view of config.defaultSession?.views || []) view.tracks?.sort((a, b) => Number(predicted(a)) - Number(predicted(b)));
  return config;
}

async function addProjectionTracks(config, request, env, accession) {
  if (env.BTED_REFERENCE_PROJECTIONS !== "on") return predictionTracksLast(config);
  const projections = await referenceProjections(env);
  config.metadata = { ...config.metadata, reference_status:projectionReferenceStatus(accession,projections) };
  const assembly = config.assemblies?.[0];
  for (const group of projections.filter(p => p.target_assembly === accession).flatMap(p => p.groups)) {
    const id = `bted_projected_${group.source_assembly.replaceAll('.','_')}_${group.pmid}`;
    if (config.tracks.some(t => t.trackId === id)) continue;
    const full = path => new URL(path,request.url).href;
    const downloads = [{kind:"endpoint",label:"Mapped transcript 3′ ends (GFF3)",url:full(group.gff3_url),filename:`${id}.gff3.gz`},
      {kind:"bed",label:"Mapped transcript 3′ ends (BED)",url:full(group.bed_url),filename:`${id}.bed.gz`}];
    const track = {type:"FeatureTrack",trackId:id,name:endpointTitle(group.pmid, group.assay),
      assemblyNames:[assembly.name],category:["Experimental transcript 3′ ends"],
      adapter:{type:"Gff3TabixAdapter",gffGzLocation:{uri:full(group.gff3_url)},index:{location:{uri:full(group.index_url)},indexType:"TBI"}},
      displays:[btedExperimentalDisplay(id+"_display","endpoint")],
      metadata:{source_ids:group.source_ids,record_count:group.unique_count,source_record_count:group.record_count,
        reference_origin:"projected",original_assembly:group.source_assembly,btedContigCounts:group.contig_counts,btedDownloads:downloads,
        btedAbout:{kind:"endpoint",assembly:accession,pmid:group.pmid,assay:displaySequencingMethod(group.assay),
          record_count:group.unique_count,reference:accession,
          pubmed_url:`https://pubmed.ncbi.nlm.nih.gov/${group.pmid}/`,
          evidence:"Experimental transcript 3′ ends"}}};
    config.tracks.push(track);
    for (const view of config.defaultSession?.views || []) view.tracks.push({id:id+"_view",type:"FeatureTrack",configuration:id,
      displays:[{id:id+"_view_display",type:"LinearBasicDisplay",configuration:track.displays[0].displayId}]});
  }
  return curateTracks(predictionTracksLast(config), env, accession);
}

const HF_DATA_ASSET_PATTERN = /^https:\/\/huggingface\.co\/datasets\/liurulong\/terminator\/resolve\/([0-9a-f]{40})\/(v0\.3\.0|v0\.4\.0|v0\.5\.0)\/(.+)$/;
const LOCAL_DATA_ASSET_PATTERN = /^downloads\/(v0\.3\.0|v0\.4\.0)\/(.+)$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const PLUS_STRAND_COLOR = "#0f766e";
const MINUS_STRAND_COLOR = "#be123c";
const CONDITION_SIGNAL_PATH = /^genomes\/experimental-only\/(GCF_\d+\.\d+)\/studies\/PMID_(\d+)\/sources\/(BATTER_[A-Za-z0-9_]+)\/conditions\/([A-Za-z0-9_-]+)\/mean3\/signal\.(plus|minus)\.bw$/;

function trackCitation(track) {
  try {
    const metadata = JSON.parse(track.metadata_json || "{}");
    return { citation: metadata.citation || {}, limitations: metadata.known_limitations || "" };
  } catch {
    return { citation: {}, limitations: "" };
  }
}

// Keep the unmodified D1 signal registrations for validation, not as public URLs.
function publishedMetadata(value, storage) {
  if (!storage || !value) return value;
  const metadata = { ...value };
  if (metadata.files) {
    metadata.files = { ...metadata.files };
    for (const name of ["source_records.tsv", "metadata.json"]) delete metadata.files[name];
  }
  delete metadata.signal_provenance_url;
  if (metadata.author_signal_review) {
    metadata.author_signal_review = { ...metadata.author_signal_review };
    delete metadata.author_signal_review.provenance_url;
  }
  for (const condition of metadata.signal_conditions || []) {
    for (const signal of Object.values(condition.signals || {})) {
      if (HF_DATA_ASSET_PATTERN.test(signal.url || "")) {
        if (/^v0\.4\.0--[a-f0-9]{64}$/.test(signal.asset_key || "")) signal.url = "/api/assets/" + signal.asset_key;
        else delete signal.url;
      }
    }
  }
  return metadata;
}

function publicSourceMetadata(source, storage) {
  const { used_for_batter_augmentation: _unused, metadata_json, ...fields } = source;
  const assay_family = displaySequencingMethod(fields.assay_family);
  if (storage) delete fields.manifest_path;
  return { ...fields, assay_family, metadata: publishedMetadata(JSON.parse(metadata_json || "null"), storage) };
}

const RESPONSE_HEADERS = [
  "accept-ranges",
  "cache-control",
  "content-length",
  "content-range",
  "content-type",
  "last-modified",
];

function json(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

function bad(code, message, field) {
  return json({ error: { code, message, ...(field ? { field } : {}) } }, 422);
}

function retiredReleaseResponse(releaseVersion) {
  return json({
    error: "release_version_retired",
    release_version: releaseVersion,
    current_release_version: CURRENT_RELEASE_VERSION,
    archive_path: RETIRED_RELEASE_ARCHIVE,
  }, 410);
}

function decodePath(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function isLoopbackHost(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

function pageParams(url) {
  const page = Number(url.searchParams.get("page") || "1");
  const pageSize = Number(url.searchParams.get("page_size") || "50");
  if (!Number.isInteger(page) || page < 1) return { error: bad("invalid_pagination", "page must be an integer >= 1", "page") };
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    return { error: bad("invalid_pagination", "page_size must be between 1 and 100", "page_size") };
  }
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function pageResult(data, page, pageSize, total) {
  return {
    data,
    pagination: {
      page,
      page_size: pageSize,
      returned: data.length,
      total,
      has_next: page * pageSize < total,
    },
  };
}

const d1Lookups = new WeakMap();

async function cachedD1Lookup(database, key, load) {
  let entries = d1Lookups.get(database);
  if (!entries) { entries = new Map(); d1Lookups.set(database, entries); }
  const now = Date.now();
  const existing = entries.get(key);
  if (existing?.expiresAt > now) return existing.task;
  const entry = { expiresAt: now + 60000, task: Promise.resolve().then(load) };
  entries.delete(key); entries.set(key, entry);
  while (entries.size > 512) entries.delete(entries.keys().next().value);
  try {
    const value = await entry.task;
    if (!value && entries.get(key) === entry) entries.delete(key);
    return value;
  } catch (error) {
    if (entries.get(key) === entry) entries.delete(key);
    throw error;
  }
}

async function currentRelease(env) {
  return cachedD1Lookup(env.BTED_DB, `release:${CURRENT_RELEASE_VERSION}`, () => env.BTED_DB.prepare(
    "SELECT * FROM release_versions WHERE release_version = ? AND is_current = 1 LIMIT 1",
  ).bind(CURRENT_RELEASE_VERSION).first());
}

function releasePayload(release) {
  return {
    release_version: release.release_version,
    status: release.status,
    canonical_manifest_path: release.canonical_manifest_path,
    canonical_manifest_sha256: release.canonical_manifest_sha256,
    asset_origin_status: release.asset_origin_status,
    materializer_version: release.materializer_version,
  };
}

function dataReleaseError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function dataReleaseErrorResponse(error) {
  const code = error?.code === "data_release_manifest_invalid"
    ? error.code
    : "data_release_manifest_missing";
  return json({ error: code }, 503, { "cache-control": "no-store" });
}

// A storage move must not change the scientific release, registered key or file identity.
const DEFAULT_PUBLIC_HF_REPO = "liurulong/BTED";
const HF_REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PUBLIC_EXPERIMENTAL_URL_PATTERN = /^https:\/\/huggingface\.co\/datasets\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/resolve\/([0-9a-f]{40})\/(experimental\/(?:original-assemblies\/)?GC[AF]_\d+\.\d+\/[A-Za-z0-9_./-]+)$/;

function publicStorageRepo(layout) {
  const repo = layout?.repo ?? DEFAULT_PUBLIC_HF_REPO;
  if (typeof repo !== "string" || !HF_REPO_PATTERN.test(repo)
      || repo.split("/").some(part => part === "." || part === "..")) {
    throw dataReleaseError("data_release_manifest_invalid");
  }
  return repo;
}

function publicStorageRoot(layout) {
  if (!/^[0-9a-f]{40}$/.test(layout?.revision || "")) throw dataReleaseError("data_release_manifest_invalid");
  return `https://huggingface.co/datasets/${publicStorageRepo(layout)}/resolve/${layout.revision}/`;
}

async function experimentalStorage(request, env) {
  const layout = env.BTED_HF_LAYOUT;
  if (!layout || env.BTED_D1_ONLY !== "on") return null;
  const repo = publicStorageRepo(layout);
  return cachedD1Lookup(env.ASSETS, "experimental-storage:" + repo + ":" + layout.revision, async () => {
    const response = await env.ASSETS.fetch(new Request(new URL("/assets/experimental-storage.json", request.url)));
    if (!response.ok) throw dataReleaseError("data_release_manifest_missing");
    const map = await response.json();
    if (map.revision !== layout.revision || !map.files) throw dataReleaseError("data_release_manifest_invalid");
    return { repo, root: publicStorageRoot(layout), revision: layout.revision, files: map.files, referenceSequences: map.referenceSequences, transition: env.BTED_STORAGE_TRANSITION === "on" };
  });
}

function experimentalOrigin(storage, row, registered) {
  if (!storage) return registered;
  const entry = storage?.files[row.logical_path];
  if (!entry || entry.sha256 !== row.sha256 || entry.byte_size !== row.byte_size) {
    if (storage.transition) return registered;
    throw dataReleaseError("data_release_manifest_invalid");
  }
  if (!safeLogicalPath(entry.path) || !/^experimental\/(?:original-assemblies\/)?GC[AF]_\d+\.\d+\/[A-Za-z0-9_./-]+$/.test(entry.path))
    throw dataReleaseError("data_release_manifest_invalid");
  if (entry.revision && row.hf_revision && row.hf_revision !== entry.revision)
    throw dataReleaseError("data_release_manifest_invalid");
  const base = entry.revision
    ? publicStorageRoot({ repo: entry.repo || storage.repo, revision: entry.revision })
    : storage.root;
  return base + entry.path;
}

function registeredDataManifest(rows, storage) {
  const assets = {};
  for (const row of rows) {
    // A direct registration and a verified alias both require the exact public object.
    const origin = HF_DATA_ASSET_PATTERN.exec(row.origin_url || "");
    const publicOrigin = PUBLIC_EXPERIMENTAL_URL_PATTERN.exec(row.origin_url || "");
    const entry = storage?.files[row.logical_path];
    const entryRoot = entry?.revision
      ? publicStorageRoot({ repo: entry.repo || storage?.repo, revision: entry.revision })
      : null;
    const direct = entry?.revision
      ? row.origin_url === entryRoot + entry.path
      : Boolean(storage && (row.origin_url === storage.root + row.logical_path
        || (publicOrigin && entry && decodePath(publicOrigin[3]) === entry.path)));
    if (storage && !storage.transition && !row.assembly_accession && !storage.files[row.logical_path]) continue;
    if ((!direct && (entry?.revision || !origin || decodePath(origin[3]) !== row.logical_path)) || !safeLogicalPath(row.logical_path)
        || !SHA256_PATTERN.test(row.sha256) || !Number.isSafeInteger(row.byte_size) || row.byte_size < 0) {
      throw dataReleaseError("data_release_manifest_invalid");
    }
    assets[row.logical_path] = { url: experimentalOrigin(storage, row, row.origin_url), revision: direct ? (entry?.revision || storage.revision) : origin[1], asset_kind: row.asset_kind,
      byte_size: row.byte_size, sha256: row.sha256, fallback_url: `/api/assets/${encodeURIComponent(row.asset_key)}` };
  }
  return { releaseVersion: CURRENT_RELEASE_VERSION, assets, referenceSequences: storage?.referenceSequences, currentOnly: Boolean(storage && !storage.transition) };
}

async function fixedDataReleaseManifest(env, request, registrations) {
  if (env.BTED_D1_ONLY === "on") {
    const storage = await experimentalStorage(request, env);
    if (registrations) return registeredDataManifest(registrations, storage);
    return cachedD1Lookup(env.BTED_DB, `asset-registry:${CURRENT_RELEASE_VERSION}:${storage?.root || ""}`, async () =>
      registeredDataManifest(await allAssets(env, CURRENT_RELEASE_VERSION, null, null), storage));
  }

  if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") {
    throw dataReleaseError("data_release_manifest_missing");
  }
  let response;
  try {
    response = await env.ASSETS.fetch(new Request(
      new URL(DATA_RELEASE_MANIFEST_PATH, request.url),
      { method: "GET" },
    ));
  } catch {
    throw dataReleaseError("data_release_manifest_missing");
  }
  if (!response || !response.ok) throw dataReleaseError("data_release_manifest_missing");

  let manifest;
  try {
    manifest = await response.json();
  } catch {
    throw dataReleaseError("data_release_manifest_invalid");
  }
  if (!manifest || manifest.releaseVersion !== CURRENT_RELEASE_VERSION
      || !manifest.assets || typeof manifest.assets !== "object" || Array.isArray(manifest.assets)) {
    throw dataReleaseError("data_release_manifest_invalid");
  }
  for (const [logicalPath, asset] of Object.entries(manifest.assets)) {
    if (!safeLogicalPath(logicalPath) || !asset || typeof asset !== "object"
        || typeof asset.url !== "string" || !Number.isInteger(asset.byte_size) || asset.byte_size < 0
        || !SHA256_PATTERN.test(String(asset.sha256 || ""))) {
      throw dataReleaseError("data_release_manifest_invalid");
    }
    const match = HF_DATA_ASSET_PATTERN.exec(asset.url);
    const localMatch = LOCAL_DATA_ASSET_PATTERN.exec(asset.url);
    if (match) {
      let decodedPath;
      try { decodedPath = decodeURIComponent(match[3]); } catch { decodedPath = null; }
      if (match[1] !== asset.revision || decodedPath !== logicalPath) {
        throw dataReleaseError("data_release_manifest_invalid");
      }
      if (match[2] === "v0.5.0" && (!((asset.asset_kind === "bigwig" && /^genomes\/experimental-only\/[A-Za-z0-9_.-]+\/studies\/PMID_\d+\/sources\/BATTER_[A-Za-z0-9_]+\/samples\/GSM\d+\/signal\.(plus|minus)\.bw$/.test(logicalPath))
        || (["bed", "gff3", "tbi"].includes(asset.asset_kind) && /^genomes\/experimental-only\/GCF_\d+\.\d+\/predictions\/BATTER-TPE-\d{8}\/prediction\.(bed|gff3\.gz(?:\.tbi)?)$/.test(logicalPath))
        || (["fasta", "fai"].includes(asset.asset_kind) && /^genomes\/experimental-only\/GCF_000005845\.2\/reference\/reference\.fna(?:\.fai)?$/.test(logicalPath))))) {
        throw dataReleaseError("data_release_manifest_invalid");
      }
    } else if (localMatch) {
      let decodedPath;
      try { decodedPath = decodeURIComponent(localMatch[2]); } catch { decodedPath = null; }
      if (decodedPath !== logicalPath || asset.revision != null) {
        throw dataReleaseError("data_release_manifest_invalid");
      }
    } else {
      throw dataReleaseError("data_release_manifest_invalid");
    }
  }
  return manifest;
}

function safeLogicalPath(value) {
  if (typeof value !== "string" || !value || value.startsWith("/") || value.includes("\\")
      || value.includes("?") || value.includes("#") || value.split("/").some((part) => !part || part === "." || part === "..")) {
    return false;
  }
  return true;
}

function allowedAsset(manifest, logicalPath, expectedAsset = null) {
  if (!safeLogicalPath(logicalPath)) throw dataReleaseError("data_release_manifest_invalid");
  const asset = manifest.assets[logicalPath] || (!manifest.currentOnly && registeredConditionAsset(expectedAsset));
  const compatibleKind = !expectedAsset || !asset?.asset_kind
    || asset.asset_kind === expectedAsset.asset_kind
    || (asset.asset_kind === "tsv" && expectedAsset.asset_kind === "metadata");
  if (!asset || (expectedAsset && (
    Number(asset.byte_size) !== Number(expectedAsset.byte_size)
    || String(asset.sha256) !== String(expectedAsset.sha256)
    || !compatibleKind
  ))) {
    throw dataReleaseError("data_release_manifest_invalid");
  }
  return asset;
}

function registeredConditionAsset(asset) {
  if (!asset) return null;
  const path = CONDITION_SIGNAL_PATH.exec(asset.logical_path || "");
  const origin = HF_DATA_ASSET_PATTERN.exec(asset.origin_url || "");
  if (!path || !origin || origin[2] !== "v0.5.0" || origin[3] !== asset.logical_path
      || path[1] !== asset.assembly_accession || path[3] !== asset.source_id
      || asset.asset_kind !== "bigwig" || Number(asset.is_public) !== 1
      || !SHA256_PATTERN.test(asset.sha256) || !Number.isSafeInteger(asset.byte_size) || asset.byte_size <= 0) return null;
  return { url: asset.origin_url, revision: origin[1], byte_size: asset.byte_size, sha256: asset.sha256, asset_kind: "bigwig" };
}

function dataAssetUrl(manifest, logicalPath, request, expectedAsset = null) {
  const asset = allowedAsset(manifest, logicalPath, expectedAsset);
  if (HF_DATA_ASSET_PATTERN.test(asset.url) || PUBLIC_EXPERIMENTAL_URL_PATTERN.test(asset.url)) return asset.url;
  if (!isLoopbackHost(new URL(request.url).hostname)) {
    throw dataReleaseError("data_release_manifest_invalid");
  }
  return new URL(`/${asset.url}`, request.url).href;
}

async function withRelease(env, url) {
  const release = await currentRelease(env);
  return release ? { release, summary: releasePayload(release) } : null;
}

function assetUrl(request, assetKey, route = "/api/assets/") {
  return new URL(`${route}${encodeURIComponent(assetKey)}`, request.url).href;
}

async function publicAsset(env, releaseVersion, assetKey) {
  return cachedD1Lookup(env.BTED_DB, `asset:${releaseVersion}:${assetKey}`, () => env.BTED_DB.prepare(
    "SELECT asset_key, release_version, assembly_accession, source_id, asset_kind, logical_path, origin_url, origin_host, content_type, byte_size, sha256, supports_range, redistribution_status, is_public FROM assets WHERE asset_key = ? AND release_version = ? AND active = 1 AND is_public = 1",
  ).bind(assetKey, releaseVersion).first());
}

async function allAssets(env, releaseVersion, accession, sourceId) {
  let sql = "SELECT asset_key, release_version, assembly_accession, source_id, asset_kind, logical_path, origin_url, origin_host, content_type, byte_size, sha256, supports_range, redistribution_status, is_public FROM assets WHERE release_version = ? AND active = 1 AND is_public = 1";
  const params = [releaseVersion];
  if (accession) {
    sql += " AND assembly_accession = ?";
    params.push(accession);
  }
  if (sourceId) {
    sql += " AND source_id = ?";
    params.push(sourceId);
  }
  sql += " ORDER BY asset_kind, logical_path";
  const load = async () => (await env.BTED_DB.prepare(sql).bind(...params).all()).results || [];
  if (env.BTED_STORAGE_TRANSITION === "on") return load();
  return cachedD1Lookup(env.BTED_DB, `assets:${releaseVersion}:${accession || ""}:${sourceId || ""}`, load);
}

async function sourceAccessions(env, releaseVersion, sourceId) {
  const result = await env.BTED_DB.prepare(
    "SELECT accession_namespace, accession, raw_value, accession_type, ordinal, external_url FROM source_accessions WHERE release_version = ? AND source_id = ? ORDER BY ordinal, accession",
  ).bind(releaseVersion, sourceId).all();
  return result.results || [];
}

async function sourceRow(env, releaseVersion, sourceId) {
  return env.BTED_DB.prepare(
    "SELECT * FROM sources WHERE release_version = ? AND source_id = ?",
  ).bind(releaseVersion, sourceId).first();
}

async function publication(env, pmid) {
  return pmid ? env.BTED_DB.prepare("SELECT * FROM publications WHERE pmid = ?").bind(pmid).first() : null;
}

// Live descriptions are separate from the immutable coordinate-file release.
async function experimentalPageMetadata(env, release, accession, request) {
  if (env.BTED_EXPERIMENTAL_V05 === "on") {
    const genome=await loadGenome(env,accession);
    if (genome) {
      const collection=await collectionRelease(env,"experimental",request);
      if (!collection) throw new Error("experimental_collection_unavailable");
      const directory=await env.BTED_DB.prepare("SELECT d.* FROM hf_directory_genomes d WHERE d.version=? AND d.genome_id=?")
        .bind(JSON.parse(collection.summary_json).storage_version || collection.version,accession).first();
      if (!directory) return null;
      return projectionPageMetadata(await experimentalV05PageMetadata(request,env,genome,directory,await collectionTaxonomies(env,collection,accession)),env);
    }
  }
  const assembly = await env.BTED_DB.prepare("SELECT * FROM assemblies WHERE release_version = ? AND accession = ?")
    .bind(release.release_version, accession).first();
  if (!assembly) return null;
  const collection = await collectionRelease(env, "experimental", request);
  if (!collection) throw new Error("experimental_collection_unavailable");
  let [sources, papers, accessions, tracks, assets, directory, contigs] = await Promise.all([
    env.BTED_DB.prepare("SELECT * FROM sources WHERE release_version = ? AND assembly_accession = ? ORDER BY source_id").bind(release.release_version, accession).all(),
    env.BTED_DB.prepare("SELECT * FROM publications WHERE pmid IN (SELECT publication_pmid FROM sources WHERE release_version = ? AND assembly_accession = ?)").bind(release.release_version, accession).all(),
    env.BTED_DB.prepare("SELECT source_id, accession, external_url FROM source_accessions WHERE release_version = ? AND source_id IN (SELECT source_id FROM sources WHERE release_version = ? AND assembly_accession = ?) ORDER BY ordinal, accession").bind(release.release_version, release.release_version, accession).all(),
    trackRows(env, release.release_version, accession, null),
    allAssets(env, release.release_version, accession, null),
    env.BTED_DB.prepare("SELECT d.* FROM hf_directory_genomes d WHERE d.version=? AND d.genome_id=?").bind(JSON.parse(collection.summary_json).storage_version || collection.version, accession).first(),
    env.BTED_DB.prepare("SELECT contig_accession, length_bp FROM contigs WHERE release_version = ? AND assembly_accession = ? ORDER BY contig_accession").bind(release.release_version, accession).all(),
  ]);
  const data = sources.results.map(row => {
    const source = publicSourceMetadata(row, env.BTED_HF_LAYOUT);
    if (!Array.isArray(source.metadata?.raw_data_links)) {
      const registered = accessions.results.filter(item => item.source_id === row.source_id && item.accession)
        .map(item => ({ accession: item.accession, url: item.external_url || "" }));
      if (registered.length) source.metadata = { ...(source.metadata || {}), raw_data_links: registered };
    }
    const paper = papers.results.find(paper => paper.pmid === row.publication_pmid);
    source.publication = paper ? { ...paper, citation: JSON.parse(paper.citation_json || "{}") } : null;
    source.signals = tracks.filter(track => track.source_id === row.source_id && Number(track.is_public) === 1)
      .map(track => publishedMetadata(JSON.parse(track.metadata_json || "{}"), env.BTED_HF_LAYOUT));
    return source;
  });
  const published = data.filter(source => source.release_status === "published_standardized" && Number(source.record_count) > 0);
  const prefix = `genomes/${accession}/`;
  const paths = new Set(published.flatMap(source => [source.record_root, ...["gene_associations", "condition_observations"].map(key => source.metadata?.[key] ? prefix + source.metadata[key] : null)]).filter(Boolean));
  for (const path of [...paths]) {
    if (path.endsWith("/merged/endpoints.gff3.gz")) paths.add(path.replace(/\.gff3\.gz$/, ".bed.gz"));
  }
  let classificationRelease = collection;
  if (!directory && data.length && data.every(source => source.release_status === "audit_only" && !Number(source.record_count))) {
    const version = JSON.parse(collection.summary_json).reference_registry_version;
    if (/^[0-9a-f]{24}$/.test(version || "")) {
      directory = await env.BTED_DB.prepare("SELECT d.* FROM hf_directory_genomes d WHERE d.version=? AND d.genome_id=?").bind(version, accession).first();
      classificationRelease = { ...collection, version };
    }
  }
  if (!directory) throw new Error("experimental_directory_unavailable");
  const classifications = await collectionTaxonomies(env, classificationRelease, accession);
  let predictions = null;
  if (Number(directory.predictions) > 0) {
    if (Number(assembly.prediction_count) > 0) {
      if (Number(directory.predictions) !== Number(assembly.prediction_count)) throw new Error("prediction_count_mismatch");
      const root = `genomes/experimental-only/${accession}/predictions/${assembly.prediction_run}/`;
      const files = ["prediction.bed", "prediction.gff3.gz"].map(name => {
        const asset = assets.find(a => a.logical_path === root + name && Number(a.is_public) === 1);
        if (!asset) throw new Error("prediction_asset_missing");
        return {label: name.endsWith('.bed') ? 'Prediction BED' : 'Prediction GFF3', url:`/api/assets/${encodeURIComponent(asset.asset_key)}`,bytes:asset.byte_size};
      });
      predictions = {count:Number(directory.predictions),run:assembly.prediction_run,revision:assembly.prediction_revision,method:'BATTER',reference_scope:published.length?'experimental':'registered_reference',
        reference_bases:contigs.results.reduce((n,r)=>n+Number(r.length_bp),0),reference_contigs:contigs.results.length,downloads:files};
    } else {
      const response = await batterApi(request, env, [null, accession], true);
      if (!response.ok) throw new Error("prediction_metadata_unavailable");
      const m = await response.json();
      if (m.feature_counts.tes_prediction !== Number(directory.predictions)) throw new Error("prediction_count_mismatch");
      predictions = {count:m.feature_counts.tes_prediction,method:'BATTER',reference_scope:'verified_computational',
        reference_bases:m.reference.bases,reference_contigs:m.reference.contigs,
        downloads:[{label:'Prediction GFF3',url:`/api/collections/gem/${accession}/files/prediction.gff3.gz?revision=${m.revision}`,bytes:m.browser_files['prediction.gff3.gz'].bytes}]};
    }
  }
  return projectionPageMetadata({
    release_version: release.release_version, metadata_source: "d1",
    assembly: { ...assembly, directory, classifications, contigs: contigs.results }, predictions, sources: data,
    record_count: published.reduce((sum, source) => sum + Number(source.record_count), 0),
    study_count: new Set(published.map(source => source.publication_pmid)).size,
    downloads: [
      { path: `${accession}/metadata.tsv`, url: `/api/assemblies/${encodeURIComponent(accession)}/metadata.tsv` },
      ...assets.filter(asset => paths.has(asset.logical_path) && ["gff3", "tsv", "bed"].includes(asset.asset_kind))
        .map(asset => ({ path: asset.logical_path.replace(/^genomes\/(?:experimental-only\/)?/, "").replace("/merged/endpoints.", "/endpoints."), url: `/api/assets/${encodeURIComponent(asset.asset_key)}?sha256=${asset.sha256}`,
          bytes:asset.byte_size,source_id:asset.source_id,pmid:data.find(s=>s.source_id===asset.source_id)?.publication_pmid || asset.logical_path.match(/PMID_(\d+)/)?.[1] })),
    ],
  },env);
}

function experimentalMetadataTsv(data) {
  if (data[curatedDownload]) return data[curatedDownload];
  const classification = data.assembly.classifications;
  const primary = classification?.records.find(r => r.system === classification.default_system && r.taxonomy_version === classification.default_version);
  const columns = ["pmid", "doi", "title", "authors", "journal", "publication_year",
    "assembly", "species", "assay", "record_count", "genotype", "conditions",
    "replicate_label", "replicate_type", "samples",
    "scientific_caveat", "coordinate_processing", "original_reference", "taxonomy_system",
    "taxonomy_taxid", "taxonomy"];
  const select = (record, keys) => Object.fromEntries(keys.filter(key => record[key] !== undefined).map(key => [key, record[key]]));
  const rows = [...data.sources,...(data.projected_studies || [])].map(source => {
    const m = source.metadata || {}, paper = source.publication || {};
    return {
    pmid: source.publication_pmid, assembly: source.assembly_accession,
    species: source.species, assay: displaySequencingMethod(source.assay_family), record_count: source.record_count,
    title: paper.paper_title || m.title || m.paper_title,
    doi: paper.doi || m.doi, authors: paper.citation?.authors || m.citation?.authors,
    journal: paper.journal || m.journal, publication_year: paper.published_year || m.publication_year,
    ...select(m, ["genotype", "replicate_label", "replicate_type"]),
    conditions: m.conditions || [...new Set((m.samples || []).map(s => s.condition?.trim()).filter(Boolean))].join("; "),
    samples: m.samples?.map(sample => select(sample, ["assay", "condition", "replicate"])),
    scientific_caveat: [m.scientific_caveat || m.interpretation_note,
      m.coordinate_review_status === "unverified" ? "Independent verification of the original coordinate convention is not recorded." : ""].filter(Boolean).join(" "),
    coordinate_processing: source.coordinate_projection?.method, original_reference: source.coordinate_projection?.source_assembly,
    taxonomy_system: primary?.system,
    taxonomy_taxid: primary?.tax_id,
    taxonomy: primary ? taxonomyString(primary) : "",
    };
  });
  const cell = value => String(typeof value === "object" && value !== null ? JSON.stringify(value) : value ?? "").replace(/[\t\r\n]+/g, " ");
  return columns.join("\t") + "\n" + rows.map(row => columns.map(key => cell(row[key])).join("\t")).join("\n") + "\n";
}

function referenceFiles(assets) {
  const visible = assets.filter(a => Number(a.is_public) === 1);
  const fasta = visible.find(a => a.asset_kind === "fasta")
    || visible.find(a => a.logical_path.endsWith("/reference/reference.fa.gz"));
  const fai = visible.find(a => a.logical_path === fasta?.logical_path + ".fai");
  const gzi = visible.find(a => a.logical_path === fasta?.logical_path + ".gzi");
  return { fasta, fai, gzi, ready: Boolean(fasta && fai && (!fasta.logical_path.endsWith(".gz") || gzi)) };
}

function publicBrowserAvailable(source, track, assemblyAssets) {
  const endpointTrack = source
    && source.release_status === "published_standardized"
    && Number(source.record_count) > 0
    && track
    && Number(track.is_public) === 1;
  return Boolean(endpointTrack && referenceFiles(assemblyAssets).ready);
}

async function trackRows(env, releaseVersion, accession, sourceId) {
  let sql = "SELECT * FROM tracks WHERE release_version = ?";
  const params = [releaseVersion];
  if (accession) {
    sql += " AND assembly_accession = ?";
    params.push(accession);
  }
  if (sourceId) {
    sql += " AND source_id = ?";
    params.push(sourceId);
  }
  sql += " ORDER BY display_order";
  const result = await env.BTED_DB.prepare(sql).bind(...params).all();
  return result.results || [];
}

async function sourcePayload(request, env, release, sourceId) {
  const source = await sourceRow(env, release.release_version, sourceId);
  if (!source) return null;
  const [paper, accessions, assets, tracks, assemblyAssets] = await Promise.all([
    publication(env, source.publication_pmid),
    sourceAccessions(env, release.release_version, sourceId),
    allAssets(env, release.release_version, null, sourceId),
    trackRows(env, release.release_version, null, sourceId),
    allAssets(env, release.release_version, source.assembly_accession, null),
  ]);
  let dataManifest;
  try {
    dataManifest = await fixedDataReleaseManifest(env, request, [...assets, ...assemblyAssets]);
  } catch (error) {
    return dataReleaseErrorResponse(error);
  }
  const browserAvailable = tracks.some((track) => publicBrowserAvailable(source, track, assemblyAssets));
  const studyGff3 = source.record_root
    ? assemblyAssets.find((asset) => asset.logical_path === source.record_root && asset.asset_kind === "gff3")
    : null;
  let gff3Url = null;
  try {
    if (studyGff3 && Number(studyGff3.is_public) === 1) {
      gff3Url = dataAssetUrl(dataManifest, studyGff3.logical_path, request, studyGff3);
    }
  } catch (error) {
    return dataReleaseErrorResponse(error);
  }
  const visibleAssets = studyGff3 && !assets.some((asset) => asset.asset_key === studyGff3.asset_key)
    ? [...assets, studyGff3]
    : assets;
  const publicSource = publicSourceMetadata(source, env.BTED_HF_LAYOUT);
  const links = {
    bted_record: `/experimental/${encodeURIComponent(source.assembly_accession)}?source_id=${encodeURIComponent(sourceId)}`,
  };
  if (source.release_status === "published_standardized" && Number(source.record_count) > 0) {
    if (gff3Url) links.gff3_download = gff3Url;
    links.endpoint_records = `/api/endpoints?source_id=${encodeURIComponent(sourceId)}`;
    if (browserAvailable) {
      const config = new URL(`/api/assemblies/${encodeURIComponent(source.assembly_accession)}/jbrowse-config`, request.url);
      config.searchParams.set("source_id", sourceId);
      links.jbrowse_config = config.href;
    }
  }
  return {
    release: releasePayload(release),
    source: {
      ...publicSource,
      publication: paper,
      accessions,
      tracks: tracks.map(t => env.BTED_HF_LAYOUT && t.metadata_json
        ? { ...t, metadata_json: JSON.stringify(publishedMetadata(JSON.parse(t.metadata_json), true)) } : t),
      assets: visibleAssets.map(a => ({ ...a, origin_url: dataManifest.assets[a.logical_path].url })),
      browser_available: browserAvailable,
      links,
      provenance: {
        release_version: release.release_version,
        source_manifest_sha256: source.manifest_sha256,
      },
    },
  };
}

async function sourcesList(request, env, release, url) {
  const paging = pageParams(url);
  if (paging.error) return paging.error;
  const { page, pageSize, offset } = paging;
  const filters = [];
  const params = [release.release_version];
  const exact = [["source_id", "source_id"], ["species", "species"], ["assay_family", "assay_family"], ["release_status", "release_status"], ["evidence_class", "evidence_class"], ["assembly_accession", "assembly_accession"]];
  for (const [queryName, column] of exact) {
    const value = url.searchParams.get(queryName);
    if (value) {
      filters.push(`s.${column} = ?`);
      params.push(value);
    }
  }
  const q = url.searchParams.get("q");
  if (q) {
    filters.push("(s.source_id LIKE ? OR s.species LIKE ? OR s.manifest_path LIKE ? OR p.pmid LIKE ? OR p.paper_title LIKE ?)");
    const pattern = `%${q}%`;
    params.push(pattern, pattern, pattern, pattern, pattern);
  }
  const where = filters.length ? ` AND ${filters.join(" AND ")}` : "";
  const count = await env.BTED_DB.prepare(`SELECT COUNT(*) AS total FROM sources s LEFT JOIN publications p ON p.pmid = s.publication_pmid WHERE s.release_version = ?${where}`).bind(...params).first();
  const rows = await env.BTED_DB.prepare(`SELECT s.*, p.paper_title, p.published_year, p.doi FROM sources s LEFT JOIN publications p ON p.pmid = s.publication_pmid WHERE s.release_version = ?${where} ORDER BY s.source_id LIMIT ? OFFSET ?`).bind(...params, pageSize, offset).all();
  const data = (rows.results || []).map((row) => {
    const publicRow = publicSourceMetadata(row, env.BTED_HF_LAYOUT);
    return {
      ...publicRow,
      links: { detail: `/api/sources/${encodeURIComponent(row.source_id)}` },
      provenance: { release_version: release.release_version, source_manifest_sha256: row.manifest_sha256 },
    };
  });
  return json({ release: releasePayload(release), ...pageResult(data, page, pageSize, Number(count?.total || 0)) });
}

async function assemblyPayload(request, env, release, accession) {
  const assembly = await env.BTED_DB.prepare(
    "SELECT * FROM assemblies WHERE release_version = ? AND accession = ?",
  ).bind(release.release_version, accession).first();
  if (!assembly) return null;
  const [contigs, tracks, assets, endpointCount] = await Promise.all([
    env.BTED_DB.prepare("SELECT contig_accession, contig_name, length_bp, sequence_sha256, provenance_json FROM contigs WHERE release_version = ? AND assembly_accession = ? ORDER BY contig_accession").bind(release.release_version, accession).all(),
    trackRows(env, release.release_version, accession, null),
    allAssets(env, release.release_version, accession, null),
    env.BTED_DB.prepare("SELECT COUNT(*) AS total FROM endpoints WHERE release_version = ? AND reference_assembly = ?").bind(release.release_version, accession).first(),
  ]);
  let dataManifest;
  try {
    dataManifest = await fixedDataReleaseManifest(env, request, assets);
  } catch (error) {
    return dataReleaseErrorResponse(error);
  }
  const trackData = [];
  for (const track of tracks) {
    const source = await sourceRow(env, release.release_version, track.source_id);
    const sourceGff3 = assets.find((asset) => asset.asset_key === track.asset_key && asset.asset_kind === "gff3")
      || (source?.record_root
      ? assets.find((asset) => asset.logical_path === source.record_root && asset.asset_kind === "gff3")
      : null);
    let gff3Url = null;
    try {
      if (sourceGff3 && Number(sourceGff3.is_public) === 1) {
        gff3Url = dataAssetUrl(dataManifest, sourceGff3.logical_path, request, sourceGff3);
      }
    } catch (error) {
      return dataReleaseErrorResponse(error);
    }
    trackData.push({
      ...track,
      source_status: source?.release_status,
      browser_available: publicBrowserAvailable(source, track, assets),
      gff3_url: gff3Url,
      links: { source: `/api/sources/${encodeURIComponent(track.source_id)}` },
    });
  }
  const browserAvailable = trackData.some((track) => track.browser_available) || Number(assembly.prediction_count) > 0 && assets.some(a => a.asset_kind === "fasta") && assets.some(a => a.asset_kind === "fai");
  return {
    release: releasePayload(release),
    assembly: {
      ...assembly,
      contigs: contigs.results || [],
      tracks: trackData,
      assets,
      endpoint_count: Number(endpointCount?.total || 0),
      browser_available: browserAvailable,
      gff3_url: null,
      metadata_url: new URL(`/api/assemblies/${encodeURIComponent(accession)}/metadata.tsv`, request.url).href,
      links: {
        catalogue: `/api/catalogue?assembly_accession=${encodeURIComponent(accession)}`,
        ...(browserAvailable ? { jbrowse_config: new URL(`/api/assemblies/${encodeURIComponent(accession)}/jbrowse-config`, request.url).href } : {}),
      },
      provenance: { release_version: release.release_version },
    },
  };
}

async function assembliesList(env, release, url) {
  const paging = pageParams(url);
  if (paging.error) return paging.error;
  const { page, pageSize, offset } = paging;
  const filters = [];
  const params = [release.release_version];
  const accession = url.searchParams.get("assembly_accession");
  const species = url.searchParams.get("species");
  const q = url.searchParams.get("q");
  if (accession) { filters.push("a.accession = ?"); params.push(accession); }
  if (species) { filters.push("a.organism_name = ?"); params.push(species); }
  if (q) { filters.push("(a.accession LIKE ? OR a.organism_name LIKE ? OR a.strain LIKE ?)"); const p = `%${q}%`; params.push(p, p, p); }
  const where = filters.length ? ` AND ${filters.join(" AND ")}` : "";
  const count = await env.BTED_DB.prepare(`SELECT COUNT(*) AS total FROM assemblies a WHERE a.release_version = ?${where}`).bind(...params).first();
  const endpointSummary = await legacyEndpointSummary(new Request(url), env, release);
  const rows = await env.BTED_DB.prepare(`SELECT a.*, (SELECT COUNT(*) FROM sources s WHERE s.release_version = a.release_version AND s.assembly_accession = a.accession) AS source_count, (SELECT COUNT(*) FROM assets x WHERE x.release_version = a.release_version AND x.assembly_accession = a.accession AND x.asset_kind = 'fasta' AND x.is_public = 1) AS public_fasta_count FROM assemblies a WHERE a.release_version = ?${where} ORDER BY a.accession LIMIT ? OFFSET ?`).bind(...params, pageSize, offset).all();
  const data = (rows.results || []).map((row) => ({ ...row, endpoint_count: endpointSummary.byAssembly[row.accession] || 0, browser_candidate: Number(row.public_fasta_count) > 0, provenance: { release_version: release.release_version } }));
  return json({ release: releasePayload(release), ...pageResult(data, page, pageSize, Number(count?.total || 0)) });
}

function endpointFilters(url) {
  const filters = [];
  const params = [];
  const sources = url.searchParams.getAll("source_id");
  if (sources.length) { filters.push(`e.source_id IN (${sources.map(() => "?").join(",")})`); params.push(...sources); }
  for (const [name, column] of [["assembly_accession", "reference_assembly"], ["contig_accession", "reference_name"], ["sample_id", "sample_id"], ["strand", "strand"], ["evidence_class", "evidence_class"]]) {
    const value = url.searchParams.get(name);
    if (value) { if (name === "evidence_class" && !PUBLIC_EVIDENCE.has(value)) return { error: bad("invalid_filter", `${value} is not a public endpoint evidence class`, name) }; if (name === "strand" && !["+", "-"].includes(value)) return { error: bad("invalid_filter", "strand must be + or -", name) }; filters.push(`e.${column} = ?`); params.push(value); }
  }
  for (const [name, operator] of [["position_min", ">="], ["position_max", "<="]]) {
    const value = url.searchParams.get(name);
    if (value !== null) { const n = Number(value); if (!Number.isInteger(n) || n < 1) return { error: bad("invalid_filter", `${name} must be a positive integer`, name) }; filters.push(`e.biological_coordinate_1based ${operator} ?`); params.push(n); }
  }
  const locus = url.searchParams.get("gene_or_locus");
  if (locus) { filters.push("e.associated_gene_or_locus = ?"); params.push(locus); }
  const q = url.searchParams.get("q");
  if (q) { filters.push("(e.end_id LIKE ? OR e.author_endpoint_id LIKE ? OR e.original_row_reference LIKE ?)"); const p = `%${q}%`; params.push(p, p, p); }
  return { sql: filters.length ? ` AND ${filters.join(" AND ")}` : "", params };
}

// Source measurements are not comparable experimental endpoint scores.
const PUBLIC_ENDPOINT_COLUMNS = `end_id, release_version, source_id, sample_id, assay, evidence_class,
  author_endpoint_id, published_reference_accession, reference_assembly, reference_name, replicon_label,
  biological_coordinate_1based, gff_start_1based, gff_end_1based, strand, author_category,
  associated_gene_or_locus, pmid, doi, source_table_or_file, coordinate_interpretation,
  original_row_reference, qc_status, note`;

async function endpointsList(env, release, url) {
  const paging = pageParams(url);
  if (paging.error) return paging.error;
  const filter = endpointFilters(url);
  if (filter.error) return filter.error;
  const { page, pageSize, offset } = paging;
  const order = url.searchParams.get("sort") || "end_id";
  const orderMap = { end_id: "e.end_id", position: "e.biological_coordinate_1based", source_id: "e.source_id", contig_accession: "e.reference_name" };
  if (!Object.prototype.hasOwnProperty.call(orderMap, order)) return bad("invalid_sort", `unsupported endpoint sort: ${order}`, "sort");
  const direction = url.searchParams.get("order") === "desc" ? "DESC" : "ASC";
  const count = !filter.sql ? { total: (await legacyEndpointSummary(new Request(url), env, release)).total }
    : await cachedD1Lookup(env.BTED_DB, `endpoint-filter-count:${release.release_version}:${filter.sql}:${JSON.stringify(filter.params)}`, () =>
      env.BTED_DB.prepare(`SELECT COUNT(*) AS total FROM endpoints e WHERE e.release_version = ?${filter.sql}`).bind(release.release_version, ...filter.params).first());
  const rows = await env.BTED_DB.prepare(`SELECT ${PUBLIC_ENDPOINT_COLUMNS} FROM endpoints e WHERE e.release_version = ?${filter.sql} ORDER BY ${orderMap[order]} ${direction}, e.end_id ASC LIMIT ? OFFSET ?`).bind(release.release_version, ...filter.params, pageSize, offset).all();
  const data = rows.results || [];
  return json({ release: releasePayload(release), ...pageResult(data, page, pageSize, Number(count?.total || 0)) });
}

async function catalogue(env, release, url, request) {
  const [stats, assemblies] = await Promise.all([
    statsPayload(env, release, request),
    assembliesList(env, release, url),
  ]);
  const assemblyJson = await assemblies.json();
  return json({ release: releasePayload(release), stats, assemblies: assemblyJson });
}

async function legacyEndpointSummary(request, env, release) {
  return cachedD1Lookup(env.BTED_DB, `legacy-endpoint-summary:${release.release_version}:${env.BTED_COLLECTION_REVISION || ""}`, async () => {
    const snapshot = await endpointCountSnapshot(request, env);
    let rows;
    if (!snapshot || snapshot.release_version !== release.release_version) {
      rows = (await env.BTED_DB.prepare("SELECT reference_assembly, evidence_class, COUNT(*) AS total FROM endpoints WHERE release_version = ? GROUP BY reference_assembly, evidence_class")
        .bind(release.release_version).all()).results;
    } else {
      const sources = (await env.BTED_DB.prepare("SELECT source_id,assembly_accession,record_root,record_count,evidence_class FROM sources WHERE release_version=?")
        .bind(release.release_version).all()).results;
      const assets = await allAssets(env, release.release_version, null, null);
      rows = [];
      for (const source of sources) {
        const entry = snapshot.sources[source.source_id];
        const asset = assets.find(item => item.logical_path === source.record_root);
        if (matchingEndpointCounts(entry, source, source.assembly_accession, asset) && entry.evidence_class === source.evidence_class) {
          rows.push({ reference_assembly: source.assembly_accession, evidence_class: entry.evidence_class, total: entry.record_count });
        } else {
          const current = await env.BTED_DB.prepare("SELECT reference_assembly, evidence_class, COUNT(*) AS total FROM endpoints WHERE release_version=? AND source_id=? GROUP BY reference_assembly, evidence_class")
            .bind(release.release_version, source.source_id).all();
          rows.push(...current.results);
        }
      }
    }
    const byAssembly = {}, byEvidence = {};
    let total = 0;
    for (const row of rows) {
      total += Number(row.total);
      byAssembly[row.reference_assembly] = (byAssembly[row.reference_assembly] || 0) + Number(row.total);
      byEvidence[row.evidence_class] = (byEvidence[row.evidence_class] || 0) + Number(row.total);
    }
    return { total, byAssembly, byEvidence };
  });
}

async function statsPayload(env, release, request) {
  const [sources, endpoints, assemblies] = await Promise.all([
    env.BTED_DB.prepare("SELECT release_status, COUNT(*) AS total FROM sources WHERE release_version = ? GROUP BY release_status").bind(release.release_version).all(),
    legacyEndpointSummary(request, env, release),
    env.BTED_DB.prepare("SELECT COUNT(*) AS total FROM assemblies WHERE release_version = ?").bind(release.release_version).first(),
  ]);
  const sourceCounts = Object.fromEntries((sources.results || []).map((row) => [row.release_status, Number(row.total)]));
  return {
    sources: { total: Object.values(sourceCounts).reduce((sum, value) => sum + value, 0), published_standardized: sourceCounts.published_standardized || 0, audit_only: sourceCounts.audit_only || 0 },
    endpoints: { total: endpoints.total, by_evidence_class: endpoints.byEvidence },
    assemblies: { total: Number(assemblies?.total || 0) },
  };
}

async function stats(env, release, request) {
  return json({ release: releasePayload(release), ...(await statsPayload(env, release, request)) });
}

async function endpointDetail(env, release, endId) {
  const row = await env.BTED_DB.prepare(`SELECT ${PUBLIC_ENDPOINT_COLUMNS} FROM endpoints WHERE release_version = ? AND end_id = ?`).bind(release.release_version, endId).first();
  return row ? json({ release: releasePayload(release), endpoint: { ...row, provenance: { release_version: release.release_version, source_id: row.source_id, contig_accession: row.reference_name } } }) : json({ error: "endpoint_not_found", end_id: endId }, 404);
}

function experimentalPredictionTrack(request, manifest, assembly, assets, assemblyName, fasta) {
  if (!Number(assembly.prediction_count)) return null;
  // BGZF changes the digest. Accept only the accession-specific pair verified base for base.
  const pair = manifest.referenceSequences?.[assembly.accession];
  const equivalent = pair && pair.input === assembly.prediction_reference_sha256 && pair.bgzip === fasta.sha256;
  if (!/^BATTER-TPE-\d{8}$/.test(assembly.prediction_run || "") || !/^[0-9a-f]{40}$/.test(assembly.prediction_revision || "")
      || (assembly.prediction_reference_sha256 !== fasta.sha256 && !equivalent)) throw dataReleaseError("prediction_reference_mismatch");
  const counts = JSON.parse(assembly.prediction_contig_counts_json || "{}");
  if (Object.values(counts).some(n => !Number.isSafeInteger(n) || n < 1) || Object.values(counts).reduce((a,b) => a+b, 0) !== Number(assembly.prediction_count)) throw dataReleaseError("prediction_count_mismatch");
  const root = `genomes/experimental-only/${assembly.accession}/predictions/${assembly.prediction_run}/`;
  const uri = name => {
    const asset = assets.find(a => a.logical_path === root + name && Number(a.is_public) === 1);
    const registered = manifest.assets[root + name];
    if (!asset || registered?.revision !== assembly.prediction_revision) throw dataReleaseError("prediction_asset_mismatch");
    return { uri: dataAssetUrl(manifest, root + name, request, asset), locationType: "UriLocation" };
  };
  const id = "bted_experimental_prediction";
  return { type: "FeatureTrack", trackId: id, name: "Predicted terminators", category: ["Predicted terminators"], assemblyNames: [assemblyName],
    adapter: { type: "Gff3TabixAdapter", gffGzLocation: uri("prediction.gff3.gz"), index: { location: uri("prediction.gff3.gz.tbi"), indexType: "TBI" } },
    displays: [{ type: "LinearBasicDisplay", displayId: id + "_display", height: 160, showLabels: false,
      renderer: { type: "SvgFeatureRenderer", showLabels: false, height: 14, color1: "jexl:btedStrandColor(feature)", color2: "jexl:btedStrandColor(feature)", labels: { name: "jexl:btedFeatureLabel(feature)" }, mouseover: "jexl:btedPredictionTooltip(feature)" } }],
    metadata: { evidence_class: "model_prediction", btedContigCounts: counts,
      btedAbout: { kind: "prediction", assembly: assembly.accession, evidence: "Model prediction", record_count: Number(assembly.prediction_count), assay: "BATTER-TPE",
        reference: assembly.organism_name, reference_url: `https://www.ncbi.nlm.nih.gov/datasets/genome/${assembly.accession}/` },
      btedDownloads: ["prediction.bed", "prediction.gff3.gz"].map(name => ({ kind: "prediction", label: name.endsWith(".bed") ? "Predicted terminators (BED)" : "Predicted terminators (GFF3)", url: uri(name).uri, filename: `${assembly.accession}.${name}`, bytes:assets.find(a=>a.logical_path===root+name)?.byte_size })) } };
}

async function applyConditionSignals(config, request, env, accession, rows = null) {
  rows ||= await trackRows(env, CURRENT_RELEASE_VERSION, accession, null);
  for (const row of rows) {
    const info = JSON.parse(row.metadata_json || "{}");
    const conditions = info.signal_conditions;
    if (!conditions?.length || Number(row.is_public) !== 1) continue;
    if (row.assembly_accession !== accession || !Array.isArray(conditions)) throw dataReleaseError("signal_condition_mismatch");
    const endpoint = config.tracks.find(t => t.metadata?.btedAbout?.kind === "endpoint"
      && [t.metadata?.source_id, ...(t.metadata?.source_ids || []), t.metadata?.btedAbout?.source_id].includes(row.source_id));
    if (!endpoint || String(endpoint.metadata.btedAbout.pmid) !== row.pmid) throw dataReleaseError("signal_condition_mismatch");
    const assets = await allAssets(env, CURRENT_RELEASE_VERSION, accession, row.source_id);
    const storage = await experimentalStorage(request, env);
    const groups = [], ids = new Set(), aliasLines = new Set();
    for (const condition of conditions) {
      const id = condition.condition_id;
      const reference = condition.reference;
      if (!/^[A-Za-z0-9_-]+$/.test(id) || ids.has(id) || condition.aggregation !== "arithmetic_mean"
          || condition.biological_replicates !== 3 || condition.signals?.length !== 2
          || new Set(condition.signals.map(s => s.strand)).size !== 2
          || reference?.browser_status !== "sequence_verified_aliases" || !Object.keys(reference.aliases || {}).length) {
        throw dataReleaseError("signal_condition_mismatch");
      }
      ids.add(id);
      for (const [canonical, alias] of Object.entries(reference.aliases)) {
        if (!/^[A-Za-z0-9_.-]+$/.test(canonical) || !/^[A-Za-z0-9_.-]+$/.test(alias)
            || !reference.contigs[alias] || !SHA256_PATTERN.test(reference.sequence_sha256?.[canonical] || "")) throw dataReleaseError("signal_reference_mismatch");
        aliasLines.add(`${canonical}\t${alias}`);
      }
      const root = `genomes/experimental-only/${accession}/studies/PMID_${row.pmid}/sources/${row.source_id}/conditions/${id}/mean3/`;
      const signals = ["plus", "minus"].map(strand => {
        const declared = condition.signals.find(s => s.strand === strand);
        const asset = assets.find(a => a.logical_path === `${root}signal.${strand}.bw` && a.asset_key === declared?.asset_key);
        const fixed = registeredConditionAsset(asset);
        if (!fixed || declared.path !== `v0.5.0/${asset.logical_path}` || declared.url !== fixed.url
            || declared.sha256 !== fixed.sha256 || declared.byte_size !== fixed.byte_size) throw dataReleaseError("signal_pair_missing");
        return { strand, url: experimentalOrigin(storage, asset, fixed.url), fallback: assetUrl(request, asset.asset_key) };
      });
      const trackId = `bted_${row.source_id.toLowerCase()}_${id.toLowerCase()}_mean3_signal`;
      const about = { ...endpoint.metadata.btedAbout, kind: "signal", record_count: "", evidence: "",
        assay: endpoint.metadata.btedAbout.assay || condition.assay, conditions: condition.conditions, strand: "+ / −", coverage: "22 reference sequences",
        replicates: `${condition.biological_replicates} biological replicates; arithmetic mean`,
        reference_name: Object.keys(reference.aliases).join(", "),
        raw_data_accessions: condition.samples.map(s => s.accession).join(", "),
        raw_data_url: `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${condition.series_accession}`,
        explanation: "Mean of 3 biological replicates; + strand above zero, − strand below." };
      delete about.gff3_url;
      groups.push({ type: "MultiQuantitativeTrack", trackId,
        name: `${endpointTitle(row.pmid, about.assay)} · ${condition.label}`,
        category: ["Experimental signal", `PMID ${row.pmid}`], assemblyNames: endpoint.assemblyNames,
        adapter: { type: "MultiWiggleAdapter", subadapters: signals.map(s => ({ type: "BigWigAdapter", source: s.strand,
          name: s.strand === "plus" ? "+ strand" : "− strand", color: s.strand === "plus" ? PLUS_STRAND_COLOR : MINUS_STRAND_COLOR,
          bigWigLocation: { uri: s.url, locationType: "UriLocation" } })) },
        metadata: { btedMirroredSignal: true, btedConditionSignal: true, condition_id: id, source_id: row.source_id,
          signal_values: condition.units, btedAbout: about,
          btedDownloads: signals.map(s => ({ kind: "bigwig", label: s.strand === "plus" ? "+ strand BigWig" : "− strand BigWig",
            url: s.url, filename: `${row.source_id}.${id}.mean3.${s.strand}.bw` })) },
        displays: [{ type: "MultiLinearWiggleDisplay", displayId: `${trackId}_display`, defaultRendering: "xyplot", autoscale: "local", scaleType: "linear", height: 180 }] });
    }
    const assembly = config.assemblies.find(a => endpoint.assemblyNames.includes(a.name));
    const previousAliases = assembly.refNameAliases?.adapter?.location?.uri;
    const existing = previousAliases?.startsWith("data:text/plain,") ? decodeURIComponent(previousAliases.slice(16)).trim() : "";
    const aliases = [...new Set([...existing.split("\n"), ...aliasLines].filter(Boolean))];
    assembly.refNameAliases = { adapter: { type: "RefNameAliasAdapter", location: { uri: "data:text/plain," + encodeURIComponent(aliases.join("\n") + "\n"), locationType: "UriLocation" } } };
    config.tracks = config.tracks.filter(t => !(t.metadata?.btedConditionSignal && t.metadata.source_id === row.source_id));
    config.tracks.splice(config.tracks.indexOf(endpoint) + 1, 0, ...groups);
    for (const view of config.defaultSession.views) {
      const groupIds = new Set(groups.map(t => t.trackId));
      view.tracks = view.tracks.filter(t => !groupIds.has(t.configuration));
      const index = view.tracks.findIndex(t => t.configuration === endpoint.trackId);
      if (index >= 0) view.tracks.splice(index + 1, 0, ...groups.map(t => ({ id: `${t.trackId}_view`, type: t.type, configuration: t.trackId,
        displays: [{ id: `${t.trackId}_display_view`, type: "MultiLinearWiggleDisplay", configuration: t.displays[0].displayId, showSidebar: false }] })));
    }
  }
  return config;
}

async function experimentalBrowserConfig(request, env, accession) {
  if (env.BTED_EXPERIMENTAL_V05 === "on") {
    const genome=await loadGenome(env,accession);
    if (genome) return experimentalV05Config(request,env,genome);
  }
  // Prefer the D1-backed builder so assembly, track and asset metadata can be
  // updated without rebuilding one static config per genome. The static file
  // remains a compatibility fallback for local previews and older deployments.
  if (/^[0-9a-f]{40}$/.test(env.BTED_METADATA_REVISION || "")) {
    const selected = await withRelease(env, new URL(request.url));
    if (!selected?.release) return json({ error: "release_not_loaded" }, 503, { "cache-control": "no-store" });
    return jbrowseConfig(request, env, selected.release, accession, null);
  }
  const response = await env.ASSETS.fetch(new Request(new URL(`/jbrowse/assemblies/${accession}.config.json`, request.url)));
  if (!response.ok) return response;
  try {
    const config = await applyD1Descriptions(await response.json(), env, accession);
    const files = await allAssets(env, CURRENT_RELEASE_VERSION, accession, null);
    const ready = applyPublicationEndpointMerges(await applyConditionSignals(config, request, env, accession), request, files);
    return json(applyPrimaryEndpointClassification(await addProjectionTracks(ready,request,env,accession), primaryCdsAdapter(request, files, accession)), 200, { "cache-control": "no-cache", "x-bted-metadata-source": "d1" });
  } catch (error) { return dataReleaseErrorResponse(error); }
}

async function applyD1Descriptions(config, env, accession) {
  const [sources, papers, rows, accessions] = await Promise.all([
    env.BTED_DB.prepare("SELECT * FROM sources WHERE release_version = ? AND assembly_accession = ?").bind(CURRENT_RELEASE_VERSION, accession).all(),
    env.BTED_DB.prepare("SELECT * FROM publications WHERE pmid IN (SELECT publication_pmid FROM sources WHERE release_version = ? AND assembly_accession = ?)").bind(CURRENT_RELEASE_VERSION, accession).all(),
    trackRows(env, CURRENT_RELEASE_VERSION, accession, null),
    env.BTED_DB.prepare("SELECT source_id, accession, external_url FROM source_accessions WHERE release_version = ? AND source_id IN (SELECT source_id FROM sources WHERE release_version = ? AND assembly_accession = ?) ORDER BY ordinal, accession").bind(CURRENT_RELEASE_VERSION, CURRENT_RELEASE_VERSION, accession).all(),
  ]);
  for (const track of config.tracks) {
    const about = track.metadata?.btedAbout;
    if (!about || !["endpoint", "signal"].includes(about.kind)) continue;
    const id = track.metadata.source_id || about.source_id || track.metadata.source_ids?.[0];
    const source = sources.results.find(row => row.source_id === id);
    if (!source) continue;
    const metadata = JSON.parse(source.metadata_json || "{}");
    if (about.kind === "endpoint" && metadata.publication_endpoints) track.metadata.btedPublicationMerge = metadata.publication_endpoints;
    const paper = papers.results.find(row => row.pmid === source.publication_pmid);
    const citation = JSON.parse(paper?.citation_json || "{}");
    const ids = track.metadata.source_ids || [source.source_id];
    const rawLinks = [...new Set(accessions.results.filter(row => ids.includes(row.source_id)).map(row => row.external_url).filter(Boolean))];
    const rawIds = [...new Set([
      ...sources.results.filter(row => ids.includes(row.source_id)).flatMap(row => {
        const m = JSON.parse(row.metadata_json || "{}");
        const values = m.raw_data_accessions || m.raw_accessions || m.original_experiment_accessions || [];
        return (Array.isArray(values) ? values : [values]).flatMap(value => String(value).split(/[;,\s]+/));
      }),
      ...accessions.results.filter(row => ids.includes(row.source_id)).map(row => row.accession),
    ].filter(Boolean))];
    Object.assign(about, { title: paper?.paper_title || metadata.title || "", authors: citation.authors || "",
      journal: paper?.journal || "", year: paper?.published_year || "", pmid: source.publication_pmid,
      pubmed_url: `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(source.publication_pmid)}/`,
      doi_url: paper?.doi ? `https://doi.org/${paper.doi}` : "",
      assay: displaySequencingMethod(source.assay_family), raw_data_accessions: rawIds.join(", "), raw_data_url: rawLinks[0] || "",
      limitations: metadata.interpretation_note || metadata.termination_interpretation_note || source.known_limitations || "" });
    Object.assign(track.metadata, { publication_title: about.title, assay: about.assay,
      PubMed: about.pubmed_url, DOI: about.doi_url, raw_data_accessions: about.raw_data_accessions, raw_data_links: rawLinks.join(" ; ") });
    if (about.kind === "signal" && about.sample_id) {
      const sample = rows.map(row => JSON.parse(row.metadata_json || "{}").signal_sample).find(sample => sample?.sample_id === about.sample_id);
      if (sample) Object.assign(about, { assay: sample.assay, conditions: sample.conditions, coverage: sample.coverage,
        raw_data_accessions: sample.sample_id, raw_data_url: `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${encodeURIComponent(sample.sample_id)}` });
    }
    if (about.kind === "endpoint") {
      about.record_count = sources.results.filter(row => ids.includes(row.source_id)).reduce((sum, row) => sum + Number(row.record_count), 0);
      track.name = endpointTitle(about.pmid, about.assay);
    }
  }
  return config;
}

const endpointCountSnapshots = new WeakMap();

async function endpointCountSnapshot(request, env) {
  if (!env.ASSETS?.fetch) return null;
  let pending = endpointCountSnapshots.get(env.ASSETS);
  if (!pending) {
    pending = (async () => {
      const response = await env.ASSETS.fetch(new Request(new URL("/assets/experimental-endpoint-counts.json", request.url)));
      // Older deployments and newly registered inputs retain the indexed D1 path.
      if (response.status === 404) return null;
      if (!response.ok) throw dataReleaseError("data_release_manifest_invalid");
      let data;
      try { data = await response.json(); }
      catch { throw dataReleaseError("data_release_manifest_invalid"); }
      if (!data || data.schema_version !== 1 || data.release_version !== CURRENT_RELEASE_VERSION
          || !data.sources || typeof data.sources !== "object" || Array.isArray(data.sources)) {
        throw dataReleaseError("data_release_manifest_invalid");
      }
      return data;
    })();
    endpointCountSnapshots.set(env.ASSETS, pending);
    pending.catch(() => endpointCountSnapshots.delete(env.ASSETS));
  }
  return pending;
}

function matchingEndpointCounts(entry, source, accession, asset) {
  const counts = entry?.contig_counts;
  return Boolean(entry && entry.assembly === accession && entry.logical_path === source.record_root
    && asset && Number(asset.is_public) === 1 && entry.sha256 === asset.sha256 && entry.byte_size === Number(asset.byte_size)
    && entry.record_count === Number(source.record_count) && counts && typeof counts === "object" && !Array.isArray(counts)
    && Object.entries(counts).every(([ref, count]) => ref && Number.isSafeInteger(count) && count >= 0)
    && Object.values(counts).reduce((sum, count) => sum + count, 0) === entry.record_count);
}

async function experimentalEndpointCounts(request, env, releaseVersion, accession, publicTracks, assemblyAssets) {
  if (!publicTracks.length) return { results: [] };
  const snapshot = await endpointCountSnapshot(request, env);
  if (snapshot?.release_version === releaseVersion) {
    const sources = new Map(publicTracks.map(({ source }) => [source.source_id, source]));
    const results = [];
    let covered = true;
    for (const [sourceId, source] of sources) {
      const entry = snapshot.sources[sourceId];
      const asset = assemblyAssets.find(item => item.logical_path === source.record_root && Number(item.is_public) === 1);
      const counts = entry?.contig_counts;
      if (!matchingEndpointCounts(entry, source, accession, asset)) {
        covered = false;
        break;
      }
      for (const [reference_name, record_count] of Object.entries(counts)) {
        results.push({ source_id: sourceId, reference_name, record_count });
      }
    }
    if (covered) return { results };
  }
  return cachedD1Lookup(env.BTED_DB, `endpoint-counts:${releaseVersion}:${env.BTED_COLLECTION_REVISION || ""}:${accession}`, () =>
    env.BTED_DB.prepare("SELECT source_id, reference_name, COUNT(*) AS record_count FROM endpoints WHERE release_version = ? AND reference_assembly = ? GROUP BY reference_name, source_id")
      .bind(releaseVersion, accession).all());
}

async function jbrowseConfig(request, env, release, accession, sourceId) {
  if (env.BTED_EXPERIMENTAL_V05 === "on") {
    const genome=await loadGenome(env,accession);
    if (genome) return experimentalV05Config(request,env,genome);
  }
  const assembly = await env.BTED_DB.prepare("SELECT * FROM assemblies WHERE release_version = ? AND accession = ?").bind(release.release_version, accession).first();
  if (!assembly) return json({ error: "assembly_not_found", accession }, 404);
  const [assemblyAssets, tracks] = await Promise.all([
    allAssets(env, release.release_version, accession, null),
    trackRows(env, release.release_version, accession, sourceId),
  ]);
  const { fasta, fai, gzi, ready } = referenceFiles(assemblyAssets);
  if (!ready) return json({ error: "jbrowse_unavailable", reason: "public FASTA+FAI are not registered for this assembly" }, 404);
  const publicTracks = [];
  for (const track of tracks) {
    const source = await sourceRow(env, release.release_version, track.source_id);
    if (!source || source.release_status !== "published_standardized" || Number(track.is_public) !== 1) continue;
    const sourceAssets = await allAssets(env, release.release_version, null, source.source_id);
    const endpointGff3 = assemblyAssets.find((asset) => asset.asset_key === track.asset_key
      && asset.asset_kind === "gff3" && Number(asset.is_public) === 1)
      || assemblyAssets.find((asset) => asset.asset_kind === "gff3"
        && Number(asset.is_public) === 1 && asset.logical_path === source.record_root);
    publicTracks.push({ track, source, sourceAssets, endpointGff3 });
  }
  if (!publicTracks.length && !Number(assembly.prediction_count)) return json({ error: "jbrowse_unavailable", reason: "no public published endpoint track" }, 404);
  let dataManifest;
  try {
    dataManifest = await fixedDataReleaseManifest(env, request, [...assemblyAssets, ...publicTracks.flatMap(item => item.sourceAssets)]);
  } catch (error) {
    return dataReleaseErrorResponse(error);
  }
  const location = asset => ({ uri: dataAssetUrl(dataManifest, asset.logical_path, request, asset), locationType: "UriLocation" });
  const sequenceAdapter = {
    type: gzi ? "BgzipFastaAdapter" : "IndexedFastaAdapter",
    fastaLocation: location(fasta), faiLocation: location(fai), ...(gzi ? { gziLocation: location(gzi) } : {}),
  };
  const assemblyName = `BTED_${accession.replaceAll(".", "_")}`;
  const gff = assemblyAssets.find((asset) => asset.asset_kind === "gff3"
    && (asset.logical_path.endsWith("/annotations/tracks/genes.gff3.gz") || asset.logical_path.startsWith(`assemblies/${accession}/reference/`))
    && Number(asset.is_public) === 1);
  const tbi = assemblyAssets.find((asset) => asset.asset_kind === "tbi" && asset.logical_path === gff?.logical_path + ".tbi" && Number(asset.is_public) === 1);
  const browserGff = assemblyAssets.find((asset) => asset.asset_kind === "gff3"
    && asset.logical_path === `browser/${accession}/annotation.gff3`
    && Number(asset.is_public) === 1);
  const contig = await env.BTED_DB.prepare("SELECT contig_accession, length_bp FROM contigs WHERE release_version = ? AND assembly_accession = ? ORDER BY length_bp DESC, contig_accession ASC LIMIT 1").bind(release.release_version, accession).first();
  if (!contig) return json({ error: "jbrowse_unavailable", reason: "reference sequences are not registered for this assembly" }, 404);
  let endpointCounts;
  try { endpointCounts = await experimentalEndpointCounts(request, env, release.release_version, accession, publicTracks, assemblyAssets); }
  catch (error) {
    if (error?.code === "data_release_manifest_invalid") return dataReleaseErrorResponse(error);
    throw error;
  }
  const contigName = contig.contig_accession;
  const length = Number(contig.length_bp);
  const firstEndpoint = await env.BTED_DB.prepare("SELECT biological_coordinate_1based FROM endpoints WHERE release_version = ? AND reference_assembly = ? AND reference_name = ? ORDER BY biological_coordinate_1based, end_id LIMIT 1").bind(release.release_version, accession, contigName).first();
  const initialStart = firstEndpoint ? Math.max(0, Number(firstEndpoint.biological_coordinate_1based) - 501) : 0;
  const initialEnd = Math.min(length, initialStart + (firstEndpoint ? 1000 : 10000));
  const initialBpPerPx = Math.max(0.001, (initialEnd - initialStart) / 1000);
  const tracksConfig = [];
  const signalTracks = new Map();
  const endpointTracks = new Map();
  for (const { track, source, sourceAssets, endpointGff3 } of publicTracks) {
    const rawAccessions = JSON.parse(track.raw_accessions_json || "[]");
    const { citation, limitations } = trackCitation(track);
    let endpointGff3Url = null;
    try {
      if (endpointGff3) {
        endpointGff3Url = dataAssetUrl(dataManifest, endpointGff3.logical_path, request, endpointGff3);
        const grouped = endpointTracks.get(endpointGff3.logical_path) || [];
        grouped.push({ track, source, rawAccessions, endpointGff3, endpointGff3Url });
        endpointTracks.set(endpointGff3.logical_path, grouped);
      }
    } catch (error) {
      return dataReleaseErrorResponse(error);
    }
    const metadata = {
      source_id: source.source_id,
      evidence_class: source.evidence_class,
      record_count: source.record_count,
      publication_title: track.paper_title,
      PubMed: track.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${track.pmid}/` : null,
      DOI: track.doi ? `https://doi.org/${track.doi}` : null,
      raw_data_accessions: rawAccessions.map((item) => item.accession).join(", "),
      raw_data_links: rawAccessions.map((item) => item.external_url).filter(Boolean).join(" ; "),
      BTED_record: new URL(`/experimental/${encodeURIComponent(accession)}?source_id=${encodeURIComponent(source.source_id)}`, request.url).href,
      GFF3_download: endpointGff3Url,
      release_version: release.release_version,
      btedAbout: {
        kind: "endpoint", source_id: source.source_id, assembly: accession,
        title: citation.paper_title || track.paper_title, authors: citation.authors || "",
        journal: citation.journal || track.journal || "", year: citation.published_year || track.publication_year || "",
        pmid: track.pmid || "", pubmed_url: citation.pubmed_url || (track.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${track.pmid}/` : ""),
        doi_url: track.doi ? `https://doi.org/${track.doi}` : "",
        assay: displaySequencingMethod(track.assay || source.assay_family || ""), record_count: source.record_count,
        evidence: source.evidence_class === "author_called_endpoint"
          ? "Author-reported transcript 3′ end"
          : "Literature-curated transcript 3′ end",
        limitations,
        raw_data_accessions: rawAccessions.map((item) => item.accession).join(", "),
        raw_data_url: rawAccessions.map((item) => item.external_url).find(Boolean) || "",
        gff3_url: source.record_root ? dataAssetUrl(dataManifest, source.record_root, request) : "",
        explanation: "Study records counted separately.",
      },
    };
    if (endpointGff3) {
      const grouped = endpointTracks.get(endpointGff3.logical_path);
      grouped[grouped.length - 1].about = metadata.btedAbout;
    }
    const sample = JSON.parse(track.metadata_json || "{}").signal_sample;
    if (sample && (sample.genome_id !== accession || sample.pmid !== track.pmid || !/^GSM\d+$/.test(sample.sample_id))) {
      return json({ error: "signal_sample_mismatch" }, 503);
    }
    const sampleRoot = sample ? `genomes/experimental-only/${accession}/studies/PMID_${track.pmid}/sources/${source.source_id}/samples/${sample.sample_id}/` : "";
    const signalPlus = sourceAssets.find((asset) => asset.asset_kind === "bigwig" && (sample ? asset.logical_path === `${sampleRoot}signal.plus.bw` : asset.logical_path.endsWith("signal.forward.bw")) && Number(asset.is_public) === 1);
    const signalMinus = sourceAssets.find((asset) => asset.asset_kind === "bigwig" && (sample ? asset.logical_path === `${sampleRoot}signal.minus.bw` : asset.logical_path.endsWith("signal.reverse.bw")) && Number(asset.is_public) === 1);
    if (sample && (!signalPlus || !signalMinus)) return json({ error: "signal_pair_missing" }, 503);
    if (signalPlus && signalMinus) {
      const signalId = sample ? `bted_${sample.sample_id.toLowerCase()}_mirrored_signal` : `${track.track_id}_mirrored_signal`;
      let plusUrl, minusUrl;
      try {
        plusUrl = sample ? dataAssetUrl(dataManifest, signalPlus.logical_path, request, signalPlus) : assetUrl(request, signalPlus.asset_key);
        minusUrl = sample ? dataAssetUrl(dataManifest, signalMinus.logical_path, request, signalMinus) : assetUrl(request, signalMinus.asset_key);
      } catch (error) { return dataReleaseErrorResponse(error); }
      signalTracks.set(source.source_id, {
        type: "MultiQuantitativeTrack",
        trackId: signalId,
        name: sample ? `PMID ${track.pmid} · ${sample.assay} · ${sample.conditions.split(';')[0].trim()}` : `PMID ${track.pmid} · experimental signal`,
        adapter: { type: "MultiWiggleAdapter", subadapters: [
          { type: "BigWigAdapter", source: "plus", name: "+ strand", color: PLUS_STRAND_COLOR, bigWigLocation: { uri: plusUrl, locationType: "UriLocation" } },
          { type: "BigWigAdapter", source: "minus", name: "− strand", color: MINUS_STRAND_COLOR, bigWigLocation: { uri: minusUrl, locationType: "UriLocation" } },
        ] },
        category: ["Experimental signal", `PMID ${track.pmid}`],
        assemblyNames: [assemblyName],
        metadata: {
          ...metadata, signal_values: "Raw BigWig values; mirrored only for display", strand: "+ / −", btedMirroredSignal: true,
          btedDownloads: [
            { kind: "bigwig", label: "+ strand BigWig", url: plusUrl, filename: `${sample?.sample_id || source.source_id}.signal.plus.bw` },
            { kind: "bigwig", label: "− strand BigWig", url: minusUrl, filename: `${sample?.sample_id || source.source_id}.signal.minus.bw` },
          ],
          btedAbout: {
            ...metadata.btedAbout, kind: "signal", strand: "+ / −",
            record_count: "",
            ...(sample ? { sample_id: sample.sample_id, conditions: sample.conditions, coverage: sample.coverage,
              reference_name: Object.keys(sample.reference_contigs).join(", "), assay: sample.assay,
              raw_data_accessions: sample.sample_id, raw_data_url: `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${sample.sample_id}` } : {}),
            explanation: "+ strand above zero; − strand below.",
          },
        },
        displays: [{
          type: "MultiLinearWiggleDisplay", displayId: `${signalId}_display`, defaultRendering: "xyplot", autoscale: "local", scaleType: "linear", height: 180,
        }],
      });
    }
  }
  for (const [logicalPath, studyTracks] of endpointTracks) {
    const first = studyTracks[0];
    const index = assemblyAssets.find(a => a.logical_path === logicalPath + ".tbi" && a.asset_kind === "tbi");
    const compressed = logicalPath.endsWith(".gz");
    if (compressed && !index) return dataReleaseErrorResponse(dataReleaseError("endpoint_index_missing"));
    const adapter = compressed
      ? { type: "Gff3TabixAdapter", gffGzLocation: location(first.endpointGff3), index: { location: location(index), indexType: "TBI" } }
      : { type: "Gff3Adapter", gffLocation: location(first.endpointGff3) };
    const sourceIds = studyTracks.map(({ source: sourceItem }) => sourceItem.source_id);
    const publicationTitles = [...new Set(studyTracks.map(({ track: trackItem }) => trackItem.paper_title).filter(Boolean))];
    const pmids = [...new Set(studyTracks.map(({ track: trackItem }) => trackItem.pmid).filter(Boolean))];
    const rawAccessions = [...new Set(studyTracks.flatMap(({ rawAccessions: values }) => values.map((item) => item.accession).filter(Boolean)))];
    const endpointTrackId = `bted_v04_${sourceIds[0].toLowerCase()}_endpoints`;
    const evidenceClasses = [...new Set(studyTracks.map(({ source: sourceItem }) => sourceItem.evidence_class).filter(Boolean))];
    const contigCounts = {};
    for (const row of endpointCounts.results || []) {
      if (sourceIds.includes(row.source_id)) contigCounts[row.reference_name] = (contigCounts[row.reference_name] || 0) + Number(row.record_count);
    }
    const totalRecords = studyTracks.reduce((sum, { source: item }) => sum + Number(item.record_count || 0), 0);
    const metadata = {
      btedContigCounts: Object.values(contigCounts).reduce((sum, count) => sum + count, 0) === totalRecords ? contigCounts : null,
      source_ids: sourceIds,
      evidence_class: evidenceClasses.length === 1 ? evidenceClasses[0] : evidenceClasses.join(", "),
      record_count: studyTracks.reduce((sum, { source: sourceItem }) => sum + Number(sourceItem.record_count || 0), 0),
      publication_title: publicationTitles.join("; "),
      PubMed: pmids.map((pmid) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`).join(" ; "),
      DOI: [...new Set(studyTracks.map(({ track: trackItem }) => trackItem.doi).filter(Boolean))].map((doi) => `https://doi.org/${doi}`).join(" ; "),
      raw_data_accessions: rawAccessions.join(", "),
      raw_data_links: [...new Set(studyTracks.flatMap(({ rawAccessions: values }) => values.map((item) => item.external_url).filter(Boolean)))].join(" ; "),
      GFF3_download: dataAssetUrl(dataManifest, first.source.record_root, request),
      release_version: release.release_version,
      logical_path: logicalPath,
      btedAbout: { ...first.about, record_count: studyTracks.reduce((sum, { source: item }) => sum + Number(item.record_count || 0), 0), gff3_url: dataAssetUrl(dataManifest, first.source.record_root, request) },
      btedDownloads: [{ kind: "endpoint", label: "Transcript 3′ ends (GFF3)", url: first.endpointGff3Url, filename: `${sourceIds[0]}.endpoints.gff3${compressed ? ".gz" : ""}`, source_id: sourceIds[0] }],
    };
    tracksConfig.push({
      type: "FeatureTrack",
      trackId: endpointTrackId,
      name: endpointTitle(pmids.join(", "), first.about.assay),
      adapter,
      category: ["Experimental transcript 3′ ends", ...pmids.map(pmid => `PMID ${pmid}`)],
      assemblyNames: [assemblyName],
      metadata,
      displays: [btedExperimentalDisplay(`${endpointTrackId}_display`,"endpoint")],
    });
    for (const sourceId of sourceIds) {
      const signal = signalTracks.get(sourceId);
      if (signal) tracksConfig.push(signal);
    }
  }
  const configTracks = [];
  if (gff && tbi) {
    configTracks.push({
      type: "FeatureTrack",
      trackId: `${assemblyName}_genes`,
      name: "Reference gene annotation",
      adapter: { type: "Gff3TabixAdapter", gffGzLocation: { uri: assetUrl(request, gff.asset_key), locationType: "UriLocation" }, index: { location: { uri: assetUrl(request, tbi.asset_key), locationType: "UriLocation" }, indexType: "TBI" } },
      displays: [btedExperimentalDisplay(`${assemblyName}_genes-LinearBasicDisplay`,"reference")],
      category: ["Reference annotation"],
      assemblyNames: [assemblyName],
      metadata: {
        release_version: release.release_version, gff3_sha256: gff.sha256, tbi_sha256: tbi.sha256,
        btedDownloads: [{ kind: "reference", label: "Gene annotation (GFF3)", url: assetUrl(request, gff.asset_key), filename: `${accession}.genes.gff3.gz` }],
        btedAbout: {
          kind: "reference", assembly: accession,
          annotation_source: "NCBI", annotation_type: "Gene annotation",
          reference: `${assembly.display_name || assembly.organism_name} · ${accession}`,
          reference_name: contigName,
          reference_url: `https://www.ncbi.nlm.nih.gov/datasets/genome/${encodeURIComponent(accession)}/`,
          explanation: "NCBI gene annotation.",
        },
      },
    });
  } else if (browserGff) {
    configTracks.push({
      type: "FeatureTrack",
      trackId: `${assemblyName}_genes`,
      name: "Reference gene annotation",
      adapter: { type: "Gff3Adapter", gffLocation: { uri: assetUrl(request, browserGff.asset_key), locationType: "UriLocation" } },
      displays: [btedExperimentalDisplay(`${assemblyName}_genes-LinearBasicDisplay`,"reference")],
      category: ["Reference annotation"],
      assemblyNames: [assemblyName],
      metadata: {
        release_version: release.release_version, gff3_sha256: browserGff.sha256,
        btedDownloads: [{ kind: "reference", label: "Gene annotation (GFF3)", url: assetUrl(request, browserGff.asset_key), filename: `${accession}.genes.gff3` }],
        btedAbout: {
          kind: "reference", assembly: accession,
          annotation_source: "NCBI", annotation_type: "Gene annotation",
          reference: `${assembly.display_name || assembly.organism_name} · ${accession}`,
          reference_name: contigName,
          reference_url: `https://www.ncbi.nlm.nih.gov/datasets/genome/${encodeURIComponent(accession)}/`,
          explanation: "NCBI gene annotation.",
        },
      },
    });
  }
  configTracks.push(...tracksConfig);
  try {
    const prediction = experimentalPredictionTrack(request, dataManifest, assembly, assemblyAssets, assemblyName, fasta);
    if (prediction) configTracks.push(prediction);
  } catch (error) { return dataReleaseErrorResponse(error); }
  const sessionTracks = configTracks.map((track, index) => ({
    id: `bted_track_${index + 1}`,
    type: track.type,
    configuration: track.trackId,
    minimized: false,
    displays: [{
      id: `bted_display_${index + 1}`,
      type: track.type === "MultiQuantitativeTrack" ? "MultiLinearWiggleDisplay" : "LinearBasicDisplay",
      configuration: track.displays?.[0]?.displayId || `${track.trackId}-LinearBasicDisplay`,
      ...(track.type === "MultiQuantitativeTrack" ? { showSidebar: false } : {}),
    }],
  }));
  sessionTracks.unshift({
    id: "bted_reference_track", type: "ReferenceSequenceTrack", configuration: `${assemblyName}_refseq`, minimized: false,
    displays: [{ id: "bted_reference_display", type: "LinearReferenceSequenceDisplay", configuration: `${assemblyName}_refseq-LinearReferenceSequenceDisplay`, showTranslation: true, heightPreConfig: 120 }],
  });
  const config = {
    plugins: [{ name: "BTEDTrackPlugin", esmUrl: new URL(BTED_PLUGIN_PATH, request.url).href }],
    configuration: btedExperimentalTheme(),
    assemblies: [{ name: assemblyName, displayName: `${assembly.display_name || assembly.organism_name} (${accession})`, sequence: { type: "ReferenceSequenceTrack", name: "Reference sequence", trackId: `${assemblyName}_refseq`, metadata: referenceTrackMetadata(accession, "NCBI", {}, { uri: assetUrl(request, fasta.asset_key), compressed: Boolean(gzi) }, `https://www.ncbi.nlm.nih.gov/datasets/genome/${accession}/`), adapter: sequenceAdapter } }],
    tracks: configTracks,
    defaultSession: { name: `BTED · ${accession}`, views: [{ id: "bted_linear_genome_view", type: "LinearGenomeView", name: assembly.organism_name || accession, offsetPx: initialStart / initialBpPerPx, bpPerPx: initialBpPerPx, displayedRegions: [{ refName: contigName, start: 0, end: length, reversed: false, assemblyName }], tracks: sessionTracks }] },
    metadata: { release_version: release.release_version, assembly_accession: accession, source_ids: publicTracks.map(({ source }) => source.source_id), browser_asset_origin: release.asset_origin_status },
  };
  try {
    const ready = await applyConditionSignals(await applyD1Descriptions(config, env, accession), request, env, accession, publicTracks.map(p => p.track));
    const merged = applyPublicationEndpointMerges(ready, request, assemblyAssets);
    return json(applyPrimaryEndpointClassification(sourceId ? await curateTracks(merged, env, accession) : await addProjectionTracks(merged,request,env,accession), primaryCdsAdapter(request, assemblyAssets, accession)), 200, { "x-bted-metadata-source": "d1" });
  }
  catch (error) { return dataReleaseErrorResponse(error); }
}

async function proxyAsset(request, env, release, assetKey) {
  if (new URL(request.url).searchParams.has("url")) return json({ error: "arbitrary_origin_not_supported" }, 400);
  const asset = await publicAsset(env, release.release_version, assetKey);
  if (!asset) return json({ error: "unknown_or_private_asset", asset_key: assetKey }, 404);
  if (asset.logical_path === `genomes/${asset.assembly_accession}/metadata.tsv`) {
    const data = await experimentalPageMetadata(env, release, asset.assembly_accession, request);
    return new Response(request.method === "HEAD" ? null : experimentalMetadataTsv(data), {
      headers: { "content-type": "text/tab-separated-values; charset=utf-8", "cache-control": "no-store", "x-bted-metadata-source": "d1" },
    });
  }
  const digest = new URL(request.url).searchParams.get("sha256");
  if (digest && digest !== asset.sha256) return json({ error: "asset_changed" }, 409);
  const range = request.headers.get("range");
  if (range && Number(asset.supports_range) !== 1) return json({ error: "range_not_supported" }, 416, { "content-range": `bytes */${asset.byte_size}` });
  const requestUrl = new URL(request.url);
  let dataManifest;
  let assetRef;
  try {
    dataManifest = await fixedDataReleaseManifest(env, request, [asset]);
    assetRef = allowedAsset(dataManifest, asset.logical_path, asset);
  } catch (error) {
    return dataReleaseErrorResponse(error);
  }
  const localBase = String(env.LOCAL_ASSET_BASE || "").trim();
  let origin;
  let staticAssetRequest = false;
  if (isLoopbackHost(requestUrl.hostname) && localBase) {
    let localUrl;
    try {
      localUrl = new URL(localBase);
    } catch {
      return json({ error: "local_origin_not_allowed" }, 403);
    }
    if (
      localUrl.protocol !== "http:"
      || !isLoopbackHost(localUrl.hostname)
      || localUrl.username
      || localUrl.password
      || localUrl.search
      || localUrl.hash
    ) {
      return json({ error: "local_origin_not_allowed" }, 403);
    }
    const prefix = localUrl.pathname.replace(/\/$/, "");
    const localRelative = LOCAL_DATA_ASSET_PATTERN.exec(assetRef.url);
    const localPath = localRelative ? assetRef.url : asset.logical_path;
    origin = new URL(`${localUrl.origin}${prefix}/${localPath.split("/").map(encodeURIComponent).join("/")}`);
  } else {
    const localRelative = LOCAL_DATA_ASSET_PATTERN.exec(assetRef.url);
    if (localRelative) {
      if (!isLoopbackHost(requestUrl.hostname)) return dataReleaseErrorResponse(dataReleaseError("data_release_manifest_invalid"));
      origin = new URL(`/${assetRef.url}`, request.url);
      staticAssetRequest = true;
    } else {
      origin = new URL(assetRef.url);
    }
    if (!staticAssetRequest && (origin.protocol !== "https:" || origin.hostname !== "huggingface.co")) {
      return json({ error: "origin_not_allowed" }, 403);
    }
  }
  const headersIn = new Headers();
  for (const header of ["range", "if-range", "if-none-match", "if-modified-since"]) {
    const value = request.headers.get(header);
    if (value) headersIn.set(header, value);
  }
  let upstream;
  try {
    if (staticAssetRequest && env.ASSETS && typeof env.ASSETS.fetch === "function") {
      upstream = await env.ASSETS.fetch(new Request(origin, { method: request.method, headers: headersIn }));
    } else {
      upstream = await fetch(origin, { method: request.method, headers: headersIn, redirect: "follow" });
    }
  } catch {
    // Keep an unavailable upstream from surfacing as an opaque Worker 500. In
    // local Wrangler this commonly means the sandbox cannot reach HF; the
    // registered asset and its provenance remain valid, but the proxy cannot
    // deliver bytes until the origin is reachable again.
    return json(
      { error: "asset_origin_unavailable", asset_key: asset.asset_key },
      502,
      { "cache-control": "no-store" },
    );
  }
  const headers = new Headers();
  for (const header of RESPONSE_HEADERS) {
    const value = upstream.headers.get(header);
    if (value) headers.set(header, value);
  }
  if (!headers.has("content-type")) headers.set("content-type", asset.content_type);
  if (!headers.has("content-length") && upstream.status === 200) headers.set("content-length", String(asset.byte_size));
  if (range && upstream.status === 206) {
    const contentRange = headers.get("content-range") || "";
    const match = contentRange.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
    const length = Number(headers.get("content-length"));
    if (!match || Number(match[3]) !== Number(asset.byte_size) || !Number.isInteger(length) || length !== Number(match[2]) - Number(match[1]) + 1) {
      return json({ error: "upstream_range_mismatch" }, 502);
    }
  } else if (upstream.status === 200 && headers.has("content-length") && Number(headers.get("content-length")) !== Number(asset.byte_size)) {
    return json({ error: "upstream_length_mismatch" }, 502);
  }
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", digest || !asset.logical_path.includes("/studies/") ? "public, max-age=31536000, immutable" : "public, max-age=300");
  headers.set("etag", `"sha256:${asset.sha256}"`);
  headers.set("x-bted-asset-key", asset.asset_key);
  headers.set("x-bted-release-version", release.release_version);
  headers.set("x-bted-sha256", asset.sha256);
  return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
}

async function staticAsset(request, env) {
  if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") return json({ error: "static_assets_not_configured" }, 404);
  const response = await env.ASSETS.fetch(request);
  const url = new URL(request.url);
  // JBrowse's large application chunks already carry content hashes.
  const immutable = /^\/jbrowse\/static\/(?:js|css)\/[^/]+\.[0-9a-f]{8}(?:\.chunk)?\.(?:js|css)$/.test(url.pathname)
    || /^\/jbrowse\/static\/js\/(?:main|1578|7496|8948)\.bted-sequence-v3(?:\.chunk)?\.js$/.test(url.pathname)
    || url.pathname === "/jbrowse/plugins/bted-track-plugin.js" && url.searchParams.get("v") === new URL(BTED_PLUGIN_PATH, request.url).searchParams.get("v");
  if (!response.ok || !immutable) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  return new Response(response.body, { status: response.status, headers });
}

const BATTER_FILES = new Map([
  ...["reference.fa.gz", "reference.fa.gz.fai", "reference.fa.gz.gzi"].map(file => [file, "reference/" + file]),
  ...["augmentation.gff3.gz", "augmentation.gff3.gz.tbi"].map(file => [file, "training/" + file]),
  ...["prediction.gff3.gz", "prediction.gff3.gz.tbi"].map(file => [file, "predictions/" + file]),
  ...["genes.gff3.gz", "genes.gff3.gz.tbi"].map(file => [file, "annotations/batter/" + file]),
]);
const RUNTIME_FILE_NAMES = [...BATTER_FILES.keys()];
const RUNTIME_COUNTS = ["otu_augmentation_span", "otu_augmentation_window", "rfam_training_span", "rfam_training_window", "tes_prediction"];
const RUNTIME_ANNOTATION = ["accession", "features", "reason", "source_gff_sha256", "circular_overhang_features"];

export function runtimeCatalogueRow(row) {
  return [row.genome_id, row.batch, row.otu_id, row.organism, row.genome_type,
    ...RUNTIME_COUNTS.slice(0, 4).map(key => row[key]), row.annotation_status, row.tes_prediction, row.taxonomy, row.source_collection];
}

export function runtimeGenomeMetadata(row, files) {
  const annotation = { status: row.annotation_status };
  for (const key of RUNTIME_ANNOTATION) if (row["annotation_" + key] != null) annotation[key] = row["annotation_" + key];
  const validation = Object.fromEntries(["augmentation", "augmentation_features", "prediction", "prediction_features"].map(key => [key, row["validation_" + key]]));
  const metadata = Object.fromEntries(["genome_id", "batch", "batch_rank", "otu_id", "genome_type", "source_collection", "taxonomy", "augmentation_status"].map(key => [key, row[key]]));
  metadata.annotation = annotation;
  metadata.feature_counts = Object.fromEntries(RUNTIME_COUNTS.map(key => [key, row[key]]));
  metadata.reference = Object.fromEntries(["bases", "contigs", "source", "source_sha256"].map(key => [key, row["reference_" + key]]));
  metadata.reference.source_path = `genomes/${row.otu_id}.fna.gz`;
  metadata.files = {};
  for (const file of files) {
    if (!Number.isInteger(file.file_kind) || !RUNTIME_FILE_NAMES[file.file_kind] || metadata.files[RUNTIME_FILE_NAMES[file.file_kind]]) throw new Error("runtime_invalid_file_kind");
    metadata.files[RUNTIME_FILE_NAMES[file.file_kind]] = { bytes: file.byte_size, sha256: file.sha256 };
  }
  metadata.validation = validation;
  return metadata;
}

async function runtimeRelease(env) {
  const release = await cachedD1Lookup(env.BTED_DB, `runtime-release:${env.BTED_METADATA_REVISION}`, () =>
    env.BTED_DB.prepare("SELECT reference_revision,status,genome_count,file_count FROM hf_runtime_release WHERE singleton=1").bind().first());
  if (release?.reference_revision !== env.BTED_METADATA_REVISION || release.status !== "ready" || release.genome_count !== 42904) throw new Error("runtime_release_unavailable");
  return release;
}
const batterCatalogues = new WeakMap();
const DIRECTORY_RANKS = ["phylum", "class", "order", "family", "genus", "species"];
const UNASSIGNED_PHYLUM = "Unassigned";
const DIRECTORY_SORT = { accession: "accession_key", organism: "organism_key", size: "size", endpoints: "endpoints", predictions: "predictions", annotation: "annotation" };
const DIRECTORY_DATASETS = { experimental: "endpoints", prediction: "predictions", augmentation: "training" };
// Only methods supporting published endpoint records, not companion assays or predictions.
const DIRECTORY_ASSAY_SOURCES = `s.release_version='${CURRENT_RELEASE_VERSION}' AND s.release_status='published_standardized' AND s.record_count>0 AND trim(s.assay_family)!=''`;

// The same accepted groups as projectionPageMetadata, never the original input totals.
const PROJECTED_GROUPS = `SELECT p.target_accession, p.source_accession,
    json_extract(g.value,'$.pmid') AS pmid, trim(json_extract(g.value,'$.assay')) AS assay,
    json_extract(g.value,'$.record_count') AS records
  FROM bted_reference_projections p, json_each(p.descriptor_json,'$.groups') g
  WHERE p.active=1 AND json_extract(g.value,'$.record_count')>0`;

function endpointTitle(pmid, assay) {
  return [`PMID ${pmid}`, displaySequencingMethod(assay)].filter(Boolean).join(" · ");
}

function displaySequencingMethod(value) {
  const normalized = String(value || "").trim().replaceAll("′", "'");
  if (normalized === "3' RNA-seq (modified from Term-seq)") return "Term-seq";
  if (normalized === "Rend-seq / 3'-end-seq") return "Rend-seq";
  if (["RNA-oligo 3'-end-seq", "RNA oligo 3'-end-seq", "3' end-mapping"].includes(normalized)) return "3′ end-mapping";
  return value;
}

function experimentalAssays(v05, projected = false) {
  // Normalize directory labels only; source metadata and stable IDs retain their original evidence.
  const originals = `SELECT s.assembly_accession,trim(s.assay_family) AS assay FROM sources s WHERE ${DIRECTORY_ASSAY_SOURCES}`
    + (v05 ? " UNION SELECT assembly_accession,trim(assay) AS assay FROM bted_experimental_v05_sources WHERE trim(assay)!=''" : "")
    + (projected ? ` UNION SELECT target_accession,assay FROM (${PROJECTED_GROUPS}) WHERE assay!=''` : "");
  return `SELECT src.assembly_accession,CASE WHEN replace(trim(src.assay),char(8242),char(39)) IN ('RNA-oligo 3''-end-seq','RNA oligo 3''-end-seq','3'' end-mapping') THEN '3'||char(8242)||' end-mapping' WHEN src.assay=('3'||char(8242)||' RNA-seq (modified from Term-seq)') THEN 'Term-seq' ELSE src.assay END AS assay FROM (${originals}) src`;
}

function directoryConditions(version, criteria, v05 = false, collection = "", projected = false, studyCounts = {}, exactGenomeId = null) {
  const where = ["version = ?"], binds = [version];
  const indexedTaxonomy = criteria.phylum ? " INDEXED BY directory_taxonomy" : "";
  let from = `hf_directory_genomes${indexedTaxonomy}`;
  // Aggregate before joining so multiple studies on a target still occupy one row.
  const reductions = {};
  if (projected) for (const [key, entry] of Object.entries(studyCounts)) {
    const id = key.split(":")[0];
    reductions[id] ??= {native:0, projected:0};
    reductions[id][entry.projected ? "projected" : "native"] += entry.raw - entry.unique;
  }
  if (projected) binds.unshift(JSON.stringify(reductions));
  if (projected) from = `(SELECT d.*, d.endpoints - coalesce(json_extract(r.value,'$.native'),0) AS visible_native,
      d.endpoints + coalesce(p.mapped,0) - coalesce(json_extract(r.value,'$.native'),0)
        - coalesce(json_extract(r.value,'$.projected'),0) AS visible_endpoints,
      trim(d.search_text || ' ' || coalesce(p.terms,'') || ' ' || coalesce(n.pmids,'')) AS visible_search
    FROM hf_directory_genomes AS d${indexedTaxonomy} LEFT JOIN json_each(?) r ON r.key=d.genome_id LEFT JOIN (
      SELECT target_accession, sum(records) AS mapped,
        lower(group_concat(source_accession || ' ' || pmid || ' ' || assay,' ')) AS terms
      FROM (${PROJECTED_GROUPS}) GROUP BY target_accession
    ) p ON p.target_accession=d.genome_id
    LEFT JOIN (
      SELECT assembly_accession, group_concat(pmid,' ') AS pmids FROM (
        SELECT s.assembly_accession, s.publication_pmid AS pmid FROM sources s WHERE ${DIRECTORY_ASSAY_SOURCES}
        ${v05 ? "UNION ALL SELECT assembly_accession, pmid FROM bted_experimental_v05_sources WHERE record_count>0" : ""}
      ) GROUP BY assembly_accession
    ) n ON n.assembly_accession=d.genome_id) AS hf_directory_genomes`;
  for (const field of ["source", "genome_type", "annotation", ...DIRECTORY_RANKS]) if (criteria[field]) {
    where.push(`"${field}" = ?`); binds.push(field === "phylum" && criteria[field] === UNASSIGNED_PHYLUM ? "" : criteria[field]);
  }
  const datasets = projected ? {...DIRECTORY_DATASETS, experimental:"visible_endpoints"} : DIRECTORY_DATASETS;
  if (criteria.dataset) where.push(`${datasets[criteria.dataset]} > 0`);
  if (criteria.assay) {
    where.push(`genome_id IN (SELECT a.assembly_accession FROM (${experimentalAssays(v05, projected)}) a WHERE a.assay=?)`);
    binds.push(criteria.assay);
  }
  if (criteria.reference_status) {
    where.push(`genome_id ${criteria.reference_status === "original" ? "IN" : "NOT IN"} (SELECT source_accession FROM bted_reference_projections WHERE active=1)`);
  }
  if (criteria.q) {
    const tokens = criteria.q.split(/[^\p{L}\p{N}_.-]+/u).filter(Boolean);
    // The experimental collection is small. Scanning those rows
    // directly is cheaper than traversing shared FTS matches from every release.
    if (collection === "experimental") {
      for (const token of tokens) { where.push(`instr(hf_directory_genomes.${projected ? "visible_search" : "search_text"}, ?) > 0`); binds.push(token); }
      return { condition: where.join(" AND "), binds, from, datasets };
    }
    if (exactGenomeId === false) {
      from = "hf_directory_genomes";
      where.push("0");
      return { condition: where.join(" AND "), binds, from, datasets };
    }
    if (typeof exactGenomeId === "string" && exactGenomeId) {
      from = "hf_directory_genomes";
      where.push("genome_id = ?");
      binds.push(exactGenomeId);
      return { condition: where.join(" AND "), binds, from, datasets };
    }
    if (tokens.length === 1 && /^gc[af]_\d+\.\d+$/.test(tokens[0])) {
      from = "hf_directory_genomes";
      where.push("genome_id = ?");
      binds.push(tokens[0].toUpperCase());
      return { condition: where.join(" AND "), binds, from, datasets };
    }
    const trigrams = new Set();
    for (const token of tokens) {
      const chars = [...token];
      for (let index = 0; index < chars.length - 2; index++) trigrams.add(chars.slice(index, index + 3).join(""));
    }
    // Start from the FTS trigram index for unscoped searches to avoid full
    // collection scans; keep the taxonomy-first CROSS JOIN when phylum is fixed.
    from = criteria.phylum
      ? `hf_directory_genomes${indexedTaxonomy} CROSS JOIN hf_directory_search ON hf_directory_search.rowid=hf_directory_genomes.id`
      : "hf_directory_search CROSS JOIN hf_directory_genomes ON hf_directory_genomes.id=hf_directory_search.rowid";
    where.push("hf_directory_search MATCH ?");
    binds.push([...trigrams].map(token => `"${token.replaceAll('"', '""')}"`).join(" AND "));
    for (const token of tokens) {
      if (/^otu-\d+$/.test(token)) {
        where.push("instr(' ' || hf_directory_genomes.search_text || ' ', ?) > 0");
        binds.push(` ${token} `);
      } else {
        where.push("instr(hf_directory_genomes.search_text, ?) > 0");
        binds.push(token);
      }
    }
  }
  return { condition: where.join(" AND "), binds, from, datasets };
}

async function directoryFacets(request, env, ctx, version, storageVersion, summary, criteria, collection = "", exactGenomeId = null) {
  const experimental = collection === "experimental";
  const projected = experimental && env.BTED_REFERENCE_PROJECTIONS === "on";
  const facets = {}, groups = new Map();
  let total = null;
  for (const field of ["source", "genome_type", "annotation", "dataset", ...DIRECTORY_RANKS]) {
    const index = DIRECTORY_RANKS.indexOf(field);
    if (index > 0 && DIRECTORY_RANKS.slice(0, index).some(parent => !criteria[parent])) continue;
    // A menu offers alternatives to itself; a parent classification also ignores its descendants.
    const scope = Object.fromEntries(Object.entries(criteria).filter(([key]) => key !== field &&
      !(index >= 0 && DIRECTORY_RANKS.slice(index + 1).includes(key))));
    if (!Object.keys(scope).length && !(projected && field === "dataset")) {
      if (field === "phylum") {
        const phyla = Object.keys(summary.counts.phylum || {}).filter(key => key && summary.counts.phylum[key] > 0).sort((a, b) => summary.counts.phylum[b] - summary.counts.phylum[a]);
        if (summary.counts.phylum?.[""] > 0) phyla.push(UNASSIGNED_PHYLUM);
        facets[field] = phyla;
      } else {
        facets[field] = field === "source" ? summary.sources
          : Object.entries(summary.counts[field] || {}).filter(([, count]) => count > 0).map(([value]) => value).sort();
      }
      continue;
    }
    const key = JSON.stringify(scope);
    if (!groups.has(key)) groups.set(key, { scope, fields: [] });
    groups.get(key).fields.push(field);
  }
  await Promise.all([...groups.values()].map(async ({ scope, fields }) => {
    const values = await directoryCachedValue(request, env, ctx, version, "facets", { ...scope, fields: fields.join(",") }, async () => {
      const { condition, binds, from, datasets } = directoryConditions(storageVersion, scope, env.BTED_EXPERIMENTAL_V05 === "on", collection, projected, env.BTED_STUDY_COUNTS, scope.q ? exactGenomeId : null);
      const expressions = fields.flatMap(field => field === "dataset"
        ? Object.entries(datasets).map(([key, column]) => `MAX(${column} > 0) AS "${key}"`)
        : field === "phylum" ? ["phylum"]
        : [`json_group_array(DISTINCT "${field}") FILTER (WHERE "${field}" != '') AS "${field}"`]);
      // Prefer the selective WHERE index over scanning a taxonomy index merely
      // to avoid sorting this small grouped result.
      const rows = await env.BTED_DB.prepare(`SELECT COUNT(*) AS total,${expressions.join(",")} FROM ${from} WHERE ${condition}${fields.includes("phylum") ? " GROUP BY +phylum" : ""}`).bind(...binds).all();
      return rows.results;
    }, experimental ? 60 : 604800);
    if (JSON.stringify(scope) === JSON.stringify(criteria)) total = values.reduce((n,row) => n + row.total,0);
    for (const field of fields) facets[field] = field === "dataset"
      ? Object.keys(DIRECTORY_DATASETS).filter(key => values.some(row => row[key]))
      : field === "phylum" ? (() => {
        const phyla = values.filter(row => row.phylum).sort((a,b) => b.total-a.total || (a.phylum < b.phylum ? -1 : a.phylum > b.phylum ? 1 : 0)).map(row => row.phylum);
        if (values.some(row => !row.phylum && row.total > 0)) phyla.push(UNASSIGNED_PHYLUM);
        return phyla;
      })()
      : [...new Set(values.flatMap(row => JSON.parse(row[field])))].sort();
  }));
  if (experimental) {
    const scope = Object.fromEntries(Object.entries(criteria).filter(([key]) => key !== "assay"));
    facets.assay = await directoryCachedValue(request, env, ctx, version, "assays", scope, async () => {
      const { condition, binds, from } = directoryConditions(storageVersion, scope, env.BTED_EXPERIMENTAL_V05 === "on", collection, projected, env.BTED_STUDY_COUNTS);
      const { results } = await env.BTED_DB.prepare(`SELECT DISTINCT a.assay FROM (${experimentalAssays(env.BTED_EXPERIMENTAL_V05 === "on", projected)}) a
        WHERE EXISTS (SELECT 1 FROM ${from} WHERE ${condition} AND genome_id=a.assembly_accession)
        ORDER BY assay`).bind(...binds).all();
      return results.map(row => row.assay);
    }, 60);
  }
  return {facets,total};
}

function directoryQuery(url) {
  const params = url.searchParams;
  const page = Number(params.get("page") || 1);
  const pageSize = Number(params.get("page_size") || 25);
  const facets = params.get("facets") ?? "1";
  const sort = params.get("sort") || "accession";
  const direction = params.get("direction") || (["accession", "annotation"].includes(sort) ? "asc" : "desc");
  if (!/^[0-9a-f]{24}$/.test(params.get("v") || "") || !Number.isSafeInteger(page) || page < 1
      || !Object.hasOwn(DIRECTORY_SORT, sort) || !["asc", "desc"].includes(direction)
      || sort === "annotation" && !url.pathname.endsWith("/gem/directory")
      || sort === "predictions" && direction !== "desc"
      || ![3, 10, 25, 100].includes(pageSize) || pageSize === 100 && !url.pathname.endsWith("/experimental/directory")
      || !["0", "1"].includes(facets)) throw new Error("invalid_directory_query");
  const q = (params.get("q") || "").normalize("NFKC").toLowerCase().trim();
  const tokens = q.split(/[^\p{L}\p{N}_.-]+/u).filter(Boolean);
  if (q.length > 160 || tokens.length > 12) throw new Error("invalid_directory_query");
  if (tokens.length && !tokens.some(token => [...token].length >= 3)) throw new Error("search_too_short");
  const query = { v: params.get("v"), page, page_size: pageSize, facets, sort, direction, q };
  for (const field of ["source", "genome_type", "annotation", "dataset", "assay", "reference_status", ...DIRECTORY_RANKS]) {
    query[field] = params.get(field) || "";
    if (field === "assay" && query[field] === "3′ RNA-seq (modified from Term-seq)") query[field] = "Term-seq";
    if (field === "assay") query[field] = displaySequencingMethod(query[field]);
    if (query[field].length > 160) throw new Error("invalid_directory_query");
  }
  for (const [field, allowed] of [["genome_type", ["isolate", "MAG", "SAG", "environmental", "unknown"]], ["annotation", ["Available", "Missing"]], ["dataset", ["experimental", "prediction", "augmentation"]]]) {
    if (query[field] && !allowed.includes(query[field])) throw new Error("invalid_directory_query");
  }
  if (query.reference_status && !["unified","original"].includes(query.reference_status)) throw new Error("invalid_directory_query");
  return { query, tokens };
}

async function directoryCachedValue(request, env, ctx, version, kind, params, load, ttl = 604800) {
  const keyUrl = new URL("/__directory-cache", request.url);
  keyUrl.searchParams.set("version", version); keyUrl.searchParams.set("kind", kind);
  for (const [key, value] of Object.entries(params)) if (value) keyUrl.searchParams.set(key, value);
  keyUrl.searchParams.sort();
  const key = new Request(keyUrl), cache = globalThis.caches?.default;
  try { const hit = await cache?.match(key); if (hit) return hit.json(); } catch { /* Use D1 if the edge cache is unavailable. */ }
  const value = await cachedD1Lookup(env.BTED_DB, keyUrl.href, load);
  if (cache && value) {
    const task = cache.put(key, json(value, 200, { "cache-control": `public, max-age=60, s-maxage=${ttl}` })).catch(() => {});
    if (ttl !== 60 && ctx?.waitUntil) ctx.waitUntil(task); else await task;
  }
  return value;
}

// Membership, prediction counts and CDS batches can change under the same logical version.
function directorySortTerms(query, collection) {
  const accession = ["experimental", "gtdb"].includes(collection) ? "genome_id" : "accession_key";
  const field = query.sort === "accession" ? accession : DIRECTORY_SORT[query.sort];
  const terms = query.sort === "size" ? [{sql:"(size IS NULL)", field:"size", nulls:true, direction:"asc"}] : [];
  terms.push({sql:field,field,direction:query.direction});
  if (field !== accession) terms.push({sql:accession,field:accession,direction:"asc"});
  if (accession !== "genome_id") terms.push({sql:"genome_id",field:"genome_id",direction:"asc"});
  return terms;
}

function directoryOrder(query, experimental = false, collection = "") {
  const retainedLast = experimental ? "(genome_id IN (SELECT source_accession FROM bted_reference_projections WHERE active=1)) ASC, " : "";
  return retainedLast + directorySortTerms(query, experimental ? "experimental" : collection)
    .map(term => `${experimental && term.field === "endpoints" ? "visible_endpoints" : term.sql} ${term.direction.toUpperCase()}`).join(", ");
}

async function directoryPageRows(request, env, query, collection, version, criteria, total, page, from, condition, binds, annotationCounts = null, offset = (page - 1) * query.page_size) {
  if (collection === "gem" && query.sort === "annotation" && total > 0) {
    // Page across annotation groups, reusing the existing accession index
    // inside each group instead of sorting the full collection on every miss.
    const groups = criteria.annotation ? [criteria.annotation]
      : query.direction === "desc" ? ["Missing", "Available"] : ["Available", "Missing"];
    const rows = [];
    let skip = offset, remaining = query.page_size;
    for (const annotation of groups) {
      const scoped = {...criteria, annotation};
      const count = criteria.annotation ? total : !Object.keys(criteria).length && annotationCounts
        ? annotationCounts[annotation] || 0
        : (await directoryCachedValue(request, env, null, version, "count", scoped, () =>
          env.BTED_DB.prepare(`SELECT COUNT(*) AS total FROM ${from} WHERE ${condition} AND annotation=?`).bind(...binds, annotation).first())).total;
      if (skip >= count) { skip -= count; continue; }
      const take = Math.min(remaining, count - skip);
      const orderedFrom = from === "hf_directory_genomes" ? "hf_directory_genomes INDEXED BY directory_accession" : from;
      rows.push(...await directoryPageRows(request, env, {...query, sort:"accession", direction:"asc", page_size:take},
        collection, version, scoped, count, 1, orderedFrom, `${condition} AND annotation=?`, [...binds, annotation], null, skip));
      remaining -= take;
      if (!remaining) break;
      skip = 0;
    }
    return rows;
  }
  if (collection === "experimental" || total === 0) {
    return (await env.BTED_DB.prepare(`SELECT hf_directory_genomes.* FROM ${from} WHERE ${condition} ORDER BY ${directoryOrder(query, collection === "experimental" && env.BTED_REFERENCE_PROJECTIONS === "on", collection)} LIMIT ${query.page_size} OFFSET ?`)
      .bind(...binds, offset).all()).results;
  }
  const terms = directorySortTerms(query, collection), cache = globalThis.caches?.default;
  const boundaryKey = position => {
    const url = new URL("/__directory-cache", request.url);
    const params = {version,kind:"page-boundary",total,sort:query.sort,direction:query.direction,page_size:query.page_size,offset:position,...criteria};
    for (const [key,value] of Object.entries(params)) url.searchParams.set(key,String(value));
    url.searchParams.sort(); return new Request(url);
  };
  let boundary;
  try { boundary = await (await cache?.match(boundaryKey(offset)))?.json(); } catch { /* A cache miss still supports arbitrary page links. */ }
  const limit = Math.min(query.page_size, total - offset);
  let backwards = false, skip = offset, where = condition, values = [...binds];
  if (boundary && boundary.values?.length === terms.length) {
    backwards = boundary.before;
    const alternatives = [];
    for (let i=0; i<terms.length; i++) {
      const prefix = terms.slice(0,i).map(term=>`${term.sql} IS ?`);
      const value=boundary.values[i], term=terms[i], ascending=(term.direction==="asc") !== backwards;
      if (value === null && !ascending) continue;
      const comparison = value === null ? `${term.sql} IS NOT NULL`
        : ascending ? `${term.sql} > ?` : `(${term.sql} < ? OR ${term.sql} IS NULL)`;
      alternatives.push(`(${[...prefix,comparison].join(" AND ")})`);
      values.push(...boundary.values.slice(0,i), ...(value === null ? [] : [value]));
    }
    where += ` AND (${alternatives.join(" OR ") || "0"})`;
    // An explicit leading bound lets SQLite seek the existing sort index;
    // the lexicographic predicate above resolves ties without skipping rows.
    if (!terms[0].nulls && boundary.values[0] !== null) {
      const ascending = (terms[0].direction === "asc") !== backwards;
      where += ` AND ${terms[0].sql} ${ascending ? ">=" : "<="} ?`;
      values.push(boundary.values[0]);
    }
    skip = 0;
  } else if (total - offset - limit < offset) {
    // A cold link near the end starts at the nearest end of the ordered index.
    backwards = true; skip = total - offset - limit;
  }
  const order = terms.map(term=>`${term.sql} ${(term.direction === "asc") !== backwards ? "ASC" : "DESC"}`).join(", ");
  const rows = (await env.BTED_DB.prepare(`SELECT hf_directory_genomes.* FROM ${from} WHERE ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ?`)
    .bind(...values,skip).all()).results;
  if (backwards) rows.reverse();
  if (cache && rows.length) {
    const boundaryValues = row => terms.map(term=>term.nulls ? Number(row[term.field] == null) : row[term.field] ?? null);
    const put = (position,row,before) => cache.put(boundaryKey(position),json({values:boundaryValues(row),before},200,
      {"cache-control":"public, max-age=60, s-maxage=604800"})).catch(()=>{});
    const writes=[];
    if (offset+rows.length<total) writes.push(put(offset+query.page_size,rows.at(-1),false));
    if (offset>0) writes.push(put(Math.max(0,offset-query.page_size),rows[0],true));
    await Promise.all(writes);
  }
  return rows;
}

function directoryCacheVersion(version, summary, collection, env) {
  const recovery = summary.annotation_recovery;
  const rev = env.BTED_COLLECTION_REVISION ? `:${env.BTED_COLLECTION_REVISION}` : "";
  const views = collection === "experimental" && env.BTED_REFERENCE_PROJECTIONS === "on" ? ":mapped" : "";
  const base = `${version}:${summary.total}:${summary.feature_totals?.predictions ?? ""}${views}${rev}`;
  return recovery ? `${base}:${recovery.revision}:${recovery.registered}` : base;
}

async function genomeDirectory(request, env, ctx, collection) {
  let parsed;
  try { parsed = directoryQuery(new URL(request.url)); }
  catch (error) { return json({ error: error.message }, 400, { "cache-control": "no-store" }); }
  const { query, tokens } = parsed;
  try {
    const pin = await collectionRelease(env, collection, request, ctx);
    if (!pin || query.v !== pin.version) return json({ error: "directory_version_changed" }, 409, { "cache-control": "no-store" });
    const summary = JSON.parse(pin.summary_json);
    if (query.assay && collection !== "experimental") return json({ error: "invalid_directory_query" }, 400, { "cache-control": "no-store" });
    if (query.reference_status && (collection !== "experimental" || env.BTED_REFERENCE_PROJECTIONS !== "on")) return json({error:"invalid_directory_query"},400);
    if (collection === "experimental" && env.BTED_REFERENCE_PROJECTIONS === "on") {
      if (query.reference_status === "original") return json({error:"invalid_directory_query"},400);
      query.reference_status = "unified";
    }
    if (query.source && !summary.sources.includes(query.source)) return json({ error: "invalid_directory_query" }, 400, { "cache-control": "no-store" });
    const storageVersion = summary.storage_version || query.v;
    const criteria = Object.fromEntries(["source", "genome_type", "annotation", "dataset", "assay", "reference_status", ...DIRECTORY_RANKS, "q"]
      .filter(field => field === "q" ? tokens.length : query[field]).map(field => [field, query[field]]));
    const projected = collection === "experimental" && env.BTED_REFERENCE_PROJECTIONS === "on";
    let exactGenomeId = null;
    if (collection === "gem" && tokens.length === 1 && /^otu-\d+$/.test(tokens[0]) && env.ASSETS?.fetch) {
      try {
        const mapped = await resolveGemOtu(request, env, tokens[0].toUpperCase());
        exactGenomeId = mapped || false;
      } catch { /* Fall back to FTS + OTU boundary matching if shard lookup is unavailable. */ }
    }
    const { condition, binds, from } = directoryConditions(storageVersion, criteria, env.BTED_EXPERIMENTAL_V05 === "on", collection, projected, env.BTED_STUDY_COUNTS, exactGenomeId);
    const fields = Object.keys(criteria), knownCount = fields.length === 0 ? summary.total
      : fields.length === 1 && !(projected && ["dataset", "assay"].includes(fields[0])) && summary.counts[fields[0]]
        ? (fields[0] === "phylum" && criteria.phylum === UNASSIGNED_PHYLUM
          ? (Object.hasOwn(summary.counts.phylum, "") ? summary.counts.phylum[""] : null)
          : summary.counts[fields[0]][criteria[fields[0]]] ?? 0)
        : null;
    const cacheVersion = directoryCacheVersion(query.v, summary, collection, env);
    // Search previews and subsequent pages need rows/counts, not new menu aggregates.
    const scope = query.facets === "0" ? {facets: {}, total: null}
      : await directoryFacets(request, env, ctx, cacheVersion, storageVersion, summary, criteria, collection, exactGenomeId);
    const facets = scope.facets;
    const projections = collection === "experimental" ? await referenceProjections(env) : [];
    if (query.facets !== "0" && collection === "experimental" && env.BTED_REFERENCE_PROJECTIONS === "on") facets.reference_status = ["unified"];
    const total = knownCount ?? (await directoryCachedValue(request, env, ctx, cacheVersion, "count", criteria, () =>
      scope.total !== null ? {total: scope.total} : env.BTED_DB.prepare(`SELECT COUNT(*) AS total FROM ${from} WHERE ${condition}`).bind(...binds).first(), collection === "experimental" ? 60 : 604800)).total;
    const page = Math.max(1, Math.min(query.page, Math.ceil(total / query.page_size)));
    const results = await directoryPageRows(request, env, query, collection, cacheVersion, criteria, total, page, from, condition, binds, summary.counts.annotation);
    const catalogueFields = "genome_id,batch,otu_id,organism,genome_type,otu_augmentation_span,otu_augmentation_window,rfam_training_span,rfam_training_window,annotation_status,tes_prediction,taxonomy,source_collection";
    if (env.BTED_RUNTIME_FIELDS === "on" && !["gtdb", "experimental"].includes(collection)) await runtimeRelease(env);
    const metadataRows = results.length && !["gtdb", "experimental"].includes(collection) ? (await env.BTED_DB.prepare(env.BTED_RUNTIME_FIELDS === "on"
      ? `SELECT ${catalogueFields} FROM hf_runtime_genomes WHERE genome_id IN (${results.map(() => "?").join(",")})`
      : `SELECT genome_id, catalogue_row_json FROM hf_genome_metadata WHERE revision = ? AND genome_id IN (${results.map(() => "?").join(",")})`)
      .bind(...(env.BTED_RUNTIME_FIELDS === "on" ? [] : [pin.reference_revision]), ...results.map(row => row.genome_id)).all()).results : [];
    const records = new Map(metadataRows.map(row => [row.genome_id, env.BTED_RUNTIME_FIELDS === "on" ? runtimeCatalogueRow(row) : row.catalogue_row_json ? JSON.parse(row.catalogue_row_json) : null]));
    const signalTrackCounts = new Map();
    const sequencingTechnologies = new Map();
    if (collection === "experimental" && results.length) {
      const assayRows = await env.BTED_DB.prepare(`SELECT DISTINCT a.assembly_accession,a.assay FROM (${experimentalAssays(env.BTED_EXPERIMENTAL_V05 === "on", projected)}) a
        WHERE a.assembly_accession IN (${results.map(() => "?").join(",")}) ORDER BY assay`)
        .bind(...results.map(row => row.genome_id)).all();
      for (const { assembly_accession, assay } of assayRows.results) {
        if (!sequencingTechnologies.has(assembly_accession)) sequencingTechnologies.set(assembly_accession, []);
        sequencingTechnologies.get(assembly_accession).push(assay);
      }
      const signalRows = await env.BTED_DB.prepare(
        `SELECT assembly_accession, metadata_json FROM tracks WHERE release_version=? AND is_public=1 AND assembly_accession IN (${results.map(() => "?").join(",")})`,
      ).bind(CURRENT_RELEASE_VERSION, ...results.map(row => row.genome_id)).all();
      for (const signalRow of signalRows.results || []) {
        let metadata;
        try { metadata = JSON.parse(signalRow.metadata_json || "{}"); } catch { metadata = {}; }
        const count = Array.isArray(metadata.signal_conditions) ? metadata.signal_conditions.length : metadata.signal_sample ? 1 : 0;
        if (count) signalTrackCounts.set(signalRow.assembly_accession, (signalTrackCounts.get(signalRow.assembly_accession) || 0) + count);
      }
    }
    const taxonomyStatuses = collection === "experimental" && results.length ? new Map((await env.BTED_DB.prepare(
      `SELECT genome_id,status FROM bted_taxonomy_records WHERE version=? AND system=? AND taxonomy_version=? AND genome_id IN (${results.map(() => "?").join(",")})`)
      .bind(storageVersion, pin.taxonomy_system, pin.taxonomy_version, ...results.map(row => row.genome_id)).all()).results.map(row => [row.genome_id,row.status])) : new Map();
    const rows = results.map(item => {
      if (!["gtdb", "experimental"].includes(collection) && !records.has(item.genome_id) && (env.BTED_RUNTIME_FIELDS !== "on" || item.training
          || item.predictions && summary.experimental_predictions?.[item.genome_id] !== item.predictions)) throw new Error("directory_metadata_mismatch");
      const batter = records.get(item.genome_id) || [item.genome_id, "", "", item.organism, item.genome_type, 0, 0, 0, 0, item.annotation === "Available" ? "matched" : "unavailable", item.predictions, "", item.source];
      batter[3] = item.organism;
      const row = { batter, dataset: { taxonomyPhylum: item.phylum, taxonomyGenus: item.genus, sortEndpoints: String(item.endpoints), sortPredictions: String(item.predictions), sortTraining: String(item.training) } };
      if (collection === "experimental") {
        if (!taxonomyStatuses.has(item.genome_id)) throw new Error("taxonomy_record_missing");
        row.dataset.taxonomyStatus = taxonomyStatuses.get(item.genome_id);
        row.dataset.signalTracks = String(signalTrackCounts.get(item.genome_id) || 0);
        row.sequencingTechnologies = sequencingTechnologies.get(item.genome_id) || [];
        row.filterData = Object.fromEntries(["accession_key", "organism_key", "source", "genome_type", "annotation", "endpoints", "predictions", "training", "size", "search_text", ...DIRECTORY_RANKS].map(key => [key, item[key]]));
        row.filterData.assay = row.sequencingTechnologies;
        if (projected) {
          row.dataset.nativeEndpoints = String(item.visible_native);
          row.dataset.projectedEndpoints = String(item.visible_endpoints - item.visible_native);
          row.dataset.sortEndpoints = String(item.visible_endpoints);
          row.filterData.endpoints = item.visible_endpoints;
          row.filterData.search_text = item.visible_search;
          row.referenceStatus = projectionReferenceStatus(item.genome_id,projections);
          row.filterData.reference_status = row.referenceStatus.status;
          row.dataset.genomeReferenceStatus = row.referenceStatus.status;
        }
      }
      if (item.size) row.referenceSize = [item.size, item.contigs];
      if (item.recovered_coverage) row.recoveredAnnotation = { coverage: item.recovered_coverage, matched_reference_contigs: item.recovered_matched, total_reference_contigs: item.recovered_total };
      return row;
    });
    return json({ rows, total, page, page_size: query.page_size, facets, sources: summary.sources }, 200,
      { "cache-control": "public, max-age=60", "x-bted-metadata-source": "d1" });
  } catch (error) {
    if (isD1ReadLimitError(error)) throw error;
    console.error("Genome directory:", error.message);
    return json({ error: "directory_unavailable" }, 503, { "cache-control": "no-store" });
  }
}

async function collectionRelease(env, collection, request, ctx) {
  const load = async () => {
    const row = await env.BTED_DB.prepare(
      "SELECT c.*,r.reference_revision,r.annotation_revision,r.summary_json FROM bted_collections c JOIN hf_directory_releases r ON r.version=c.version WHERE c.collection=? AND r.status='ready'")
      .bind(collection).first();
    // Collection copy is presentation, not a change to scientific records or versions.
    const COLLECTION_COPY = {
      experimental: {
        label: "Experimental transcript 3′ ends",
        description: "Published transcript 3′-end records with predictions and available signal tracks.",
      },
      gtdb: {
        label: "GTDB",
        description: "Predicted terminators in GTDB assemblies.",
      },
      gem: {
        label: "GEM",
        description: "Predicted terminators and putative terminators in the GEM collection.",
      },
    };
    return row && COLLECTION_COPY[collection] ? { ...row, ...COLLECTION_COPY[collection] } : row;
  };
  return request ? directoryCachedValue(request, env, ctx, env.BTED_COLLECTION_REVISION || "unversioned", "collection-pointer-v1", {collection}, load, 60)
    : cachedD1Lookup(env.BTED_DB, `collection-v1:${collection}`, load);
}

async function collectionSummary(env, request, ctx) {
  try {
    const collections = await Promise.all(["gtdb", "experimental", "gem"].map(async key => {
      const row = await collectionRelease(env, key, request, ctx);
      if (!row) throw new Error("collection_not_ready");
      const summary = JSON.parse(row.summary_json);
      const phylumCounts = Object.fromEntries(Object.entries(summary.counts?.phylum || {})
        .filter(([name, count]) => name && Number.isInteger(Number(count)) && Number(count) > 0));
      return { collection: key, label: row.label, version: row.version, taxonomy_label: row.taxonomy_label,
        taxonomy_system: row.taxonomy_system, taxonomy_version: row.taxonomy_version,
        description: row.description, total: summary.total, source_genome_count: row.source_genome_count,
        partial: Boolean(row.partial), feature_totals: summary.feature_totals, phylum_counts: phylumCounts,
        ...(summary.coverage ? { coverage: summary.coverage } : {}),
        ...(key === "experimental" ? summary.browse : {}) };
    }));
    return json({ metadata_source: "d1", collections }, 200, { "cache-control": "public, max-age=60", "x-bted-metadata-source": "d1" });
  } catch (error) {
    if (isD1ReadLimitError(error)) throw error;
    return json({ error: "collections_unavailable" }, 503, { "cache-control": "no-store" });
  }
}

function taxonomyString(record) {
  return ["domain", ...DIRECTORY_RANKS].map(rank => `${rank[0]}__${record[rank] || ""}`).join(";");
}

async function collectionTaxonomies(env, release, id) {
  const rows = await cachedD1Lookup(env.BTED_DB, `taxonomy-v1:${release.version}:${id}`, () => env.BTED_DB.prepare(
    "SELECT * FROM bted_taxonomy_records WHERE version=? AND genome_id=? ORDER BY system,taxonomy_version")
    .bind(JSON.parse(release.summary_json).storage_version || release.version, id).all());
  const records = rows.results.map(row => ({ ...row, evidence: JSON.parse(row.evidence_json), evidence_json: undefined,
    label: row.system === "ncbi" ? "NCBI Taxonomy" : row.system === "gtdb" ? `GTDB ${row.taxonomy_version}` : "GTDB R89 (GEM)" }));
  if (!records.some(row => row.system === release.taxonomy_system && row.taxonomy_version === release.taxonomy_version)) throw new Error("default_taxonomy_missing");
  return { default_system: release.taxonomy_system, default_version: release.taxonomy_version, records };
}

function applyCollectionTaxonomy(data, classifications) {
  const primary = classifications.records.find(row => row.system === classifications.default_system && row.taxonomy_version === classifications.default_version);
  return Object.assign(data, { classifications, taxonomy: taxonomyString(primary), taxonomy_label: primary.label, taxonomy_url: primary.source_url });
}

function byteResponse(request, bytes, range) {
  let start = 0, end = bytes.length - 1;
  if (range) {
    const [left, right] = range.slice(6).split("-");
    const first = left ? Number(left) : Number(right);
    const last = right ? Number(right) : end;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) ||
        (!left && first === 0) || (left && (first >= bytes.length || last < first))) {
      return json({ error: "invalid_range" }, 416, { "content-range": `bytes */${bytes.length}` });
    }
    start = left ? first : Math.max(0, bytes.length - first);
    end = left ? Math.min(last, end) : end;
  }
  return new Response(request.method === "HEAD" ? null : bytes.subarray(start, end + 1), {
    status: range ? 206 : 200,
    headers: { "content-type": "application/octet-stream", "content-length": String(end - start + 1),
      ...(range ? { "content-range": `bytes ${start}-${end}/${bytes.length}` } : {}) },
  });
}

const GTDB_FILES = new Map([
  ["reference.fa.gz", "reference/reference.fa.gz"], ["reference.fa.gz.fai", "reference/reference.fa.gz.fai"],
  ["reference.fa.gz.gzi", "reference/reference.fa.gz.gzi"], ["prediction.gff3.gz", "predictions/prediction.gff3.gz"],
  ["prediction.gff3.gz.tbi", "predictions/prediction.gff3.gz.tbi"], ["prediction.bed.gz", "predictions/prediction.bed.gz"],
  ["genes.gff3.gz", "annotations/ncbi/genes.gff3.gz"], ["genes.gff3.gz.tbi", "annotations/ncbi/genes.gff3.gz.tbi"],
]);

async function gtdbMetadata(env, release, id) {
  const row = await cachedD1Lookup(env.BTED_DB, `gtdb-annotation-v2:${release.version}:${id}`, () => env.BTED_DB.prepare(
    "SELECT d.*,a.asset_group,a.asset_revision,ga.source AS gtdb_annotation_source,ga.annotation_revision AS gtdb_annotation_revision,ga.gff3_path AS gtdb_gff3_path,ga.tbi_path AS gtdb_tbi_path,ga.cds_count AS gtdb_cds_count,ga.gff3_bytes AS gtdb_gff3_bytes,ga.tbi_bytes AS gtdb_tbi_bytes,ga.reference_validation AS gtdb_reference_validation,ga.evidence_json AS gtdb_annotation_evidence,ga.status AS gtdb_annotation_status FROM hf_directory_genomes d JOIN gtdb_genome_assets a ON a.version=d.version AND a.genome_id=d.genome_id LEFT JOIN gtdb_genome_annotations ga ON ga.version=d.version AND ga.genome_id=d.genome_id WHERE d.version=? AND d.genome_id=?")
    .bind(JSON.parse(release.summary_json).storage_version || release.version, id).first());
  if (!row) return null;
  if (!/^\d{4}$/.test(row.asset_group) || !/^[0-9a-f]{40}$/.test(row.asset_revision)) throw new Error("invalid_gtdb_asset_pin");
  const base = `https://huggingface.co/datasets/liurulong/terminator/resolve/${row.asset_revision}/v0.5.0/GTDB-TES-predictions/genomes/${row.asset_group}/${id}/`;
  const browser_files = Object.fromEntries([...GTDB_FILES].filter(([file]) => !file.startsWith("genes"))
    .map(([file, path]) => [file, { url: base + path, revision: row.asset_revision }]));
  let annotation = { status: row.annotation === "Available" ? "matched" : "unavailable", source: null, source_label: null,
    display_name: "Reference gene annotation", explanation: "Annotation supplied with this exact assembly version.", cds_count: 0 };
  if (row.gtdb_annotation_status === "verified" && row.annotation === "Available") {
    if (row.gtdb_annotation_source !== "GTDB R207 published gene prediction"
        || !/^[0-9a-f]{40}$/.test(row.gtdb_annotation_revision)
        || row.gtdb_gff3_path !== "annotations/gtdb-r207/genes.gff3.gz"
        || row.gtdb_tbi_path !== row.gtdb_gff3_path + ".tbi"
        || !["exact_sequence", "prodigal_ambiguity_masked"].includes(row.gtdb_reference_validation)
        || !Number.isSafeInteger(row.gtdb_cds_count) || row.gtdb_cds_count < 1) throw new Error("invalid_gtdb_annotation_binding");
    const annotationBase = `https://huggingface.co/datasets/liurulong/terminator/resolve/${row.gtdb_annotation_revision}/v0.5.0/GTDB-TES-predictions/genomes/${row.asset_group}/${id}/`;
    browser_files["genes.gff3.gz"] = { url: annotationBase + row.gtdb_gff3_path, revision: row.gtdb_annotation_revision,
      ...(Number.isSafeInteger(row.gtdb_gff3_bytes) && row.gtdb_gff3_bytes > 0 ? {bytes:row.gtdb_gff3_bytes} : {}) };
    browser_files["genes.gff3.gz.tbi"] = { url: annotationBase + row.gtdb_tbi_path, revision: row.gtdb_annotation_revision,
      ...(Number.isSafeInteger(row.gtdb_tbi_bytes) && row.gtdb_tbi_bytes > 0 ? {bytes:row.gtdb_tbi_bytes} : {}) };
    annotation = { status: "matched", source: "GTDB R207", source_label: row.gtdb_annotation_source,
      display_name: "CDS predictions (GTDB R207)", reference_validation: row.gtdb_reference_validation,
      explanation: row.gtdb_reference_validation === "prodigal_ambiguity_masked"
        ? "GTDB R207 CDS coordinates and sequences validated against this reference, accounting for Prodigal's masking of IUPAC ambiguity as N."
        : "GTDB R207 CDS predictions matched to this exact reference sequence.", cds_count: row.gtdb_cds_count };
  } else if (row.annotation === "Available") {
    for (const [file, path] of GTDB_FILES) {
      if (file.startsWith("genes")) browser_files[file] = { url: base + path, revision: row.asset_revision };
    }
    annotation = { ...annotation, source: "NCBI", source_label: "NCBI exact assembly annotation" };
  }
  const evidence = row.gtdb_annotation_evidence ? JSON.parse(row.gtdb_annotation_evidence) : {};
  // Only reviewed, sequence-matched assemblies may reuse an experimental prediction bundle.
  const bundle = JSON.parse(release.summary_json).gtdb_prediction_sets?.[id];
  if (bundle) {
    if (!/^BATTER-TPE-\d{8}$/.test(bundle.run) || !/^[0-9a-f]{40}$/.test(bundle.revision)
        || bundle.count !== row.predictions || bundle.contigs.length + bundle.other.length !== row.contigs)
      throw new Error("invalid_gtdb_prediction_binding");
    const root = `https://huggingface.co/datasets/liurulong/terminator/resolve/${bundle.revision}/v0.5.0/genomes/experimental-only/${id}/predictions/${bundle.run}/`;
    for (const file of ["prediction.gff3.gz", "prediction.gff3.gz.tbi", "prediction.bed"]) {
      browser_files[file] = { url: root + file, revision: bundle.revision };
    }
    // Preserve the compressed GTDB download endpoint for existing clients.
    browser_files["prediction.bed.gz"] = {
      url: `/api/collections/gtdb/${id}/files/prediction.bed.gz?asset_revision=${bundle.revision}`,
      revision: bundle.revision,
    };
  }
  if (env.BTED_HF_LAYOUT && env.BTED_HF_LAYOUT.gtdbDirectory === release.version) {
    const root = publicStorageRoot(env.BTED_HF_LAYOUT);
    const folder = `gtdb/${id.slice(0, 8)}/${id}/`;
    for (const [name, asset] of Object.entries(browser_files)) {
      if (bundle && name.startsWith("prediction.")) {
        // The compatibility .bed.gz endpoint compresses the shared BED on demand.
        if (name !== "prediction.bed.gz") asset.url = root + `experimental/${id}/predictions/${name}`;
      } else {
        asset.url = root + folder + (name.startsWith("genes.") ? "annotations/" + name : GTDB_FILES.get(name));
      }
    }
  }
  const predictionMethods = bundle ? "BATTER-TPE" : evidence.prediction_methods
    ? [...new Set(Object.keys(evidence.prediction_methods).flatMap(method => method.split(",")))].map(method => method === "batter" ? "BATTER-TPE" : method).join(", ")
    : "BATTER-TPE";
  return { genome_id: id, organism: row.organism, revision: release.reference_revision, asset_revision: row.asset_revision,
    collection_label: release.label, collection: "GTDB", taxonomy_label: release.taxonomy_label,
    genome_type: row.genome_type,
    source_collection: row.source, reference: { source: evidence.reference_source || "NCBI exact assembly version", bases: row.size, contigs: row.contigs },
    prediction_set: bundle || { revision: row.asset_revision, run: "GTDB" },
    prediction_method: predictionMethods, feature_counts: { tes_prediction: row.predictions, otu_augmentation_span: 0, rfam_training_span: 0 },
    annotation, browser_files };
}

function gtdbDisplayLabel(label) {
  return label?.replace(/GTDB R207(?:\.0)?/g, "GTDB");
}

async function gtdbConfig(request, metadata) {
  const id = metadata.genome_id;
  // The D1 catalogue registers both membership and each genome's immutable scientific revision.
  const fileUrl = file => new URL(`/api/collections/gtdb/${id}/files/${file}?revision=${metadata.revision}&asset_revision=${metadata.browser_files[file].revision || metadata.asset_revision}`, request.url).href;
  const uri = file => ({ uri: fileUrl(file), locationType: "UriLocation" });
  const index = await fetch(metadata.browser_files["reference.fa.gz.fai"].url, { cf: { cacheTtl: 86400, cacheEverything: true } });
  if (!index.ok) throw new Error("gtdb_reference_unavailable");
  const contigs = new Map((await index.text()).trim().split(/\r?\n/).map(line => { const [ref, length] = line.split("\t"); return [ref, Number(length)]; }));
  if (contigs.size !== metadata.reference.contigs || [...contigs.values()].some(n => !Number.isSafeInteger(n) || n < 1)
      || [...contigs.values()].reduce((a, b) => a + b, 0) !== metadata.reference.bases) throw new Error("gtdb_reference_mismatch");
  const sequence = { type: "ReferenceSequenceTrack", trackId: "gtdb_reference", name: "Reference sequence",
    metadata: referenceTrackMetadata(id, gtdbDisplayLabel(metadata.reference.source), metadata.reference,
      { uri: fileUrl("reference.fa.gz"), compressed: true }, `https://www.ncbi.nlm.nih.gov/datasets/genome/${id}/`), adapter: {
    type: "BgzipFastaAdapter", fastaLocation: uri("reference.fa.gz"), faiLocation: uri("reference.fa.gz.fai"), gziLocation: uri("reference.fa.gz.gzi") } };
  const tracks = [];
  const set = metadata.prediction_set;
  const referenceMap = set.aliases || {};
  const mapped = new Map([...contigs].filter(([ref]) => !set.other?.includes(ref))
    .map(([ref, length]) => [referenceMap[ref] || ref, length]));
  if (set.contigs && (mapped.size !== set.contigs.length || set.contigs.some(ref => !mapped.has(ref))))
    throw new Error("prediction_reference_mismatch");
  let predictionCounts = contigs.size === 1 ? { [contigs.keys().next().value]: metadata.feature_counts.tes_prediction } : null;
  if (!predictionCounts) {
    try {
      const response = await fetch(metadata.browser_files["prediction.gff3.gz.tbi"].url, { cf: { cacheTtl: 86400, cacheEverything: true } });
      if (response.ok) {
        const { gunzipSync } = await import("node:zlib");
        const counts = tabixContigCounts(gunzipSync(new Uint8Array(await response.arrayBuffer())), mapped, metadata.feature_counts.tes_prediction);
        if (counts) predictionCounts = Object.fromEntries([...contigs.keys()].filter(ref => !set.other?.includes(ref))
          .map(ref => [ref, counts[referenceMap[ref] || ref]]));
      }
    } catch { /* Optional index statistics must not be presented as zero records. */ }
  }
  for (const [kind, file, name] of [["reference", "genes.gff3.gz", gtdbDisplayLabel(metadata.annotation.display_name)], ["prediction", "prediction.gff3.gz", "Predicted terminators"]]) {
    if (!metadata.browser_files[file]) continue;
    const trackId = kind === "reference" ? "gtdb_genes" : "gtdb_prediction";
    tracks.push({ type: "FeatureTrack", trackId, name, assemblyNames: [id], category: [kind === "prediction" ? "Predicted terminators" : "Reference annotation"],
      adapter: { type: "Gff3TabixAdapter", gffGzLocation: uri(file), index: { location: uri(file + ".tbi"), indexType: "TBI" } },
      displays: [{ type: "LinearBasicDisplay", displayId: `${trackId}_display`, height: kind === "prediction" ? 160 : 130, showLabels: false,
        ...(kind === "reference" ? { jexlFilters: ["get(feature,'type')!='region'"] } : {}),
        renderer: { type: "SvgFeatureRenderer", showLabels: false, showDescriptions: false, color1: "jexl:btedStrandColor(feature)", color2: "jexl:btedStrandColor(feature)",
          ...(kind === "prediction" ? { height: 14, labels: { name: "jexl:btedFeatureLabel(feature)" }, mouseover: "jexl:btedPredictionTooltip(feature)" } : { labels: { name: "jexl:btedAnnotationLabel(feature)" }, mouseover: "jexl:btedAnnotationTooltip(feature)" }) } }],
      metadata: { btedAbout: { kind, title: name, assembly: id, evidence: kind === "prediction" ? "Model prediction" : gtdbDisplayLabel(metadata.annotation.source_label),
        ...(kind === "prediction" ? { assay: metadata.prediction_method, prediction_run: gtdbDisplayLabel(set.run), prediction_revision: set.revision, doi_url: "https://doi.org/10.1186/s40168-026-02454-1" }
          : { annotation_source: gtdbDisplayLabel(metadata.annotation.source), annotation_type: metadata.annotation.source === "GTDB R207" ? "CDS predictions" : "Gene annotation",
            count_unit: "CDS", source_url: metadata.annotation.source === "GTDB R207" ? "https://data.gtdb.ecogenomic.org/releases/release207/207.0/" : `https://www.ncbi.nlm.nih.gov/datasets/genome/${id}/` }),
        ...(kind === "prediction" ? { record_count: metadata.feature_counts.tes_prediction }
          : metadata.annotation.cds_count > 0 ? { record_count: metadata.annotation.cds_count } : {}),
        explanation: kind === "prediction" ? "The arrowhead marks the 3′ boundary of the predicted interval." : gtdbDisplayLabel(metadata.annotation.explanation),
        gff3_url: metadata.browser_files[file].url }, btedContigCounts: kind === "prediction" ? predictionCounts : null,
        ...(kind === "prediction" && set.contigs ? { btedReferenceMap: referenceMap, btedUncovered: set.other } : {}),
        btedDownloads: kind === "prediction" ? ["prediction.bed.gz", "prediction.gff3.gz"].map(name => ({
          kind: "prediction", label: name.endsWith(".bed.gz") ? "Predicted terminators (BED)" : "Predicted terminators (GFF3)",
          url: fileUrl(name), filename: `${id}.${name}`,
        })) : [{ kind: "reference", label: "Gene annotation (GFF3)", url: fileUrl(file), filename: `${id}.${file}` }] } });
  }
  const ref = contigs.keys().next().value;
  return { configuration: btedExperimentalTheme(), plugins: [{ name: "BTEDTrackPlugin", esmUrl: new URL(BTED_PLUGIN_PATH, request.url).href }], assemblies: [{ name: id, sequence }], tracks,
    defaultSession: { name: `GTDB · ${id}`, views: [{ id: "gtdb_view", type: "LinearGenomeView", bpPerPx: 1, offsetPx: 0,
      displayedRegions: [{ refName: ref, start: 0, end: contigs.get(ref), assemblyName: id, reversed: false }],
      tracks: [{ id: "gtdb_sequence", type: "ReferenceSequenceTrack", configuration: sequence.trackId, displays: [{ type: "LinearReferenceSequenceDisplay", configuration: sequence.trackId + "-LinearReferenceSequenceDisplay", showTranslation: true, heightPreConfig: 120 }] },
        ...tracks.map(track => ({ id: track.trackId, type: "FeatureTrack", configuration: track.trackId, displays: [{ type: "LinearBasicDisplay", configuration: track.displays[0].displayId }] }))] }] },
    metadata: { collection: "gtdb", revision: metadata.revision, asset_revision: metadata.asset_revision, taxonomy: metadata.taxonomy_label } };
}

const gemOtuShards = new Map();

async function resolveGemOtu(request, env, otuId) {
  if (!/^OTU-\d+$/.test(otuId)) return null;
  let sum = 0;
  for (let i = 0; i < otuId.length; i++) sum += otuId.charCodeAt(i);
  const shard = sum % 32;
  const cacheKey = `${env.BTED_COLLECTION_REVISION || ""}:${shard}`;
  let mapping = gemOtuShards.get(cacheKey);
  if (!mapping) {
    if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") throw new Error("gem_otu_assets_unavailable");
    const response = await env.ASSETS.fetch(new Request(new URL(`/assets/gem-otus/${shard}.json`, request.url)));
    if (!response.ok) throw new Error("gem_otu_shard_unavailable");
    mapping = await response.json();
    if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)
        || !Object.keys(mapping).every(key => /^OTU-\d+$/.test(key))) {
      throw new Error("gem_otu_shard_invalid");
    }
    gemOtuShards.set(cacheKey, mapping);
  }
  return Object.hasOwn(mapping, otuId) ? mapping[otuId] : null;
}

async function collectionGenome(request, env, collection, id, action, file) {
  try {
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(id)) return json({ error: "invalid_genome_id" }, 400);
    const release = await collectionRelease(env, collection, request);
    if (!release) return json({ error: "collection_not_found" }, 404);
    const url = new URL(request.url);
    if (url.searchParams.has("url") || url.searchParams.has("revision") && url.searchParams.get("revision") !== release.reference_revision)
      return json({ error: "collection_version_changed" }, 409, { "cache-control": "no-store" });
    const lookupId = collection === "gem" ? await resolveGemOtu(request, env, id) : id;
    if (!lookupId) return json({ error: "genome_not_found" }, 404);
    if (action === "taxonomy") {
      const exists = await env.BTED_DB.prepare("SELECT genome_id FROM hf_directory_genomes WHERE version=? AND genome_id=?").bind(JSON.parse(release.summary_json).storage_version || release.version,lookupId).first();
      return exists ? json({ metadata_source: "d1", collection, genome_id: lookupId, version: release.version, ...await collectionTaxonomies(env,release,lookupId) }, 200,
        { "x-bted-metadata-source": "d1" }) : json({ error: "genome_not_found" },404);
    }
    if (collection === "gem") {
      const response = await batterApi(request, env, [null, lookupId, action, file], true);
      if (!response.ok || action === "files") return response;
      const data = await response.json();
      if (action === "config") data.metadata = { ...data.metadata, collection: "gem" };
      else applyCollectionTaxonomy(Object.assign(data, { collection_label: release.label }), await collectionTaxonomies(env,release,lookupId));
      return json(data, 200, { "cache-control": "public, max-age=60", "x-bted-metadata-source": "d1" });
    }
    if (collection === "experimental") {
      if (env.BTED_EXPERIMENTAL_V05 === "on" && await loadGenome(env,id)) {
        const target = new URL(`/api/experimental-v05/assemblies/${id}${action === "config" ? "/config" : ""}`,request.url);
        if (action && action !== "config") return json({error:"not_found"},404);
        return experimentalV05Api(new Request(target,request),env);
      }
      if (action !== "config") return json({ error: "not_found" }, 404);
      const registered = await env.BTED_DB.prepare("SELECT genome_id,predictions FROM hf_directory_genomes WHERE version=? AND genome_id=?").bind(JSON.parse(release.summary_json).storage_version || release.version, id).first();
      if (!registered) return json({ error: "genome_not_found" }, 404);
      const assembly = await env.BTED_DB.prepare("SELECT prediction_count FROM assemblies WHERE release_version=? AND accession=?").bind(CURRENT_RELEASE_VERSION,id).first();
      const combined = registered.predictions > 0 && !Number(assembly?.prediction_count);
      const response = combined ? await batterApi(request, env, [null,id,"config"],false) : await experimentalBrowserConfig(request, env, id);
      if (!response.ok) return response;
      const config = await response.json();
      if (combined && config.metadata.combined_reference_status !== "matching_sequences") throw new Error("prediction_reference_not_verified");
      config.tracks = config.tracks.filter(track => track.metadata?.btedAbout?.kind !== "augmentation");
      const ids = new Set(config.tracks.map(t => t.trackId));
      for (const view of config.defaultSession.views) view.tracks = view.tracks.filter(t => t.type === "ReferenceSequenceTrack" || ids.has(t.configuration));
      config.metadata = { ...config.metadata, collection: "experimental" };
      return json(applyPrimaryEndpointClassification(config), 200, { "cache-control": "public, max-age=60", "x-bted-metadata-source": "d1" });
    }
    if (!/^GC[AF]_\d+\.\d+$/.test(id)) return json({ error: "genome_not_found" }, 404);
    const metadata = await gtdbMetadata(env, release, id);
    if (!metadata) return json({ error: "genome_not_found" }, 404);
    if (!action) return json(applyCollectionTaxonomy(metadata, await collectionTaxonomies(env,release,id)), 200, { "cache-control": "public, max-age=60", "x-bted-metadata-source": "d1" });
    if (action === "config") return json(applyPrimaryEndpointClassification(await gtdbConfig(request, metadata)), 200, { "cache-control": "public, max-age=60", "x-bted-metadata-source": "d1" });
    const asset = metadata.browser_files[file];
    if (!asset) return json({ error: "file_not_registered" }, 404);
    if (url.searchParams.has("asset_revision") && url.searchParams.get("asset_revision") !== (asset.revision || metadata.asset_revision))
      return json({ error: "scientific_version_changed" }, 409, { "cache-control": "no-store" });
    const range = request.headers.get("range");
    if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return json({ error: "invalid_range" }, 416);
    if (file === "prediction.bed.gz" && metadata.browser_files["prediction.bed"]) {
      const bed = await fetch(metadata.browser_files["prediction.bed"].url, { cf: { cacheTtl: 86400, cacheEverything: true } });
      if (bed.status !== 200) throw new Error("prediction_bed_unavailable");
      const { gzipSync } = await import("node:zlib");
      const result = byteResponse(request, gzipSync(new Uint8Array(await bed.arrayBuffer()), { level: 1 }), range);
      result.headers.set("x-bted-revision", asset.revision);
      result.headers.set("accept-ranges", "bytes");
      if (result.ok) result.headers.set("content-type", "application/gzip");
      return result;
    }
    const upstream = await fetch(asset.url, { method: request.method, headers: range ? { range } : {}, cf: { cacheTtl: 86400, cacheEverything: true } });
    if (![200, 206].includes(upstream.status)) return json({ error: "gtdb_file_unavailable" }, upstream.status === 416 ? 416 : 503, { "cache-control": "no-store" });
    if (upstream.status === 206 && !/^bytes \d+-\d+\/\d+$/.test(upstream.headers.get("content-range") || "")) return json({ error: "upstream_range_mismatch" }, 502);
    const headers = new Headers();
    for (const key of RESPONSE_HEADERS) if (upstream.headers.has(key)) headers.set(key, upstream.headers.get(key));
    headers.set("accept-ranges", "bytes"); headers.set("cache-control", "public, max-age=86400"); headers.set("x-bted-revision", asset.revision || metadata.asset_revision);
    return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
  } catch (error) {
    if (isD1ReadLimitError(error)) throw error;
    console.error("Collection genome:", error.message);
    return json({ error: "collection_data_unavailable" }, 503, { "cache-control": "no-store" });
  }
}

async function hfMetadataRelease(env) {
  if (!/^[0-9a-f]{40}$/.test(env.BTED_METADATA_REVISION || "")) throw new Error("metadata_revision_invalid");
  const release = await cachedD1Lookup(env.BTED_DB, `hf-release:${env.BTED_METADATA_REVISION}`, () =>
    env.BTED_DB.prepare("SELECT revision, catalogue_header_json FROM hf_metadata_releases WHERE revision = ? AND status = 'ready'")
      .bind(env.BTED_METADATA_REVISION).first());
  if (!release) throw new Error("metadata_release_unavailable");
  return release;
}

async function hfGenomeMetadata(env, id) {
  if (env.BTED_RUNTIME_FIELDS === "on") {
    await runtimeRelease(env);
    return cachedD1Lookup(env.BTED_DB, `runtime-genome:${env.BTED_METADATA_REVISION}:${id}`, async () => {
      const row = await env.BTED_DB.prepare("SELECT * FROM hf_runtime_genomes WHERE genome_id = ?").bind(id).first();
      if (!row) return null;
      const files = await env.BTED_DB.prepare("SELECT file_kind,byte_size,sha256 FROM hf_runtime_files WHERE genome_key = ?").bind(row.id).all();
      return { catalogue_row: runtimeCatalogueRow(row), metadata: runtimeGenomeMetadata(row, files.results) };
    });
  }
  return cachedD1Lookup(env.BTED_DB, `hf-genome:${env.BTED_METADATA_REVISION}:${id}`, () =>
    env.BTED_DB.prepare("SELECT catalogue_row_json, metadata_json FROM hf_genome_metadata WHERE revision = ? AND genome_id = ?")
      .bind(env.BTED_METADATA_REVISION, id).first());
}

async function batterCatalogueResponse(request, env) {
  if (!env.BTED_METADATA_REVISION) {
    const response = await env.ASSETS.fetch(new Request(new URL("/assets/batter-browser.json", request.url)));
    if (!env.BTED_ANNOTATION_REVISION || !response.ok || request.method === "HEAD") return response;
    const data = await response.json();
    data.annotation_recovery = await registeredAnnotationRecovery(request, env, data.revision);
    return json(data);
  }
  try {
    const release = await hfMetadataRelease(env);
    const genomeRows = await cachedD1Lookup(env.BTED_DB, `hf-catalogue:${release.revision}`, async () => {
      const pages = [];
      for (let page = 0; ; page += 100) {
        const { results } = await env.BTED_DB.prepare("SELECT rows_json FROM hf_catalogue_pages WHERE revision = ? AND page >= ? AND page < ? ORDER BY page")
          .bind(release.revision, page, page + 100).all();
        pages.push(...results);
        if (results.length < 100) break;
      }
      if (!pages.length) throw new Error("catalogue_unavailable");
      return pages.map(row => row.rows_json.slice(1, -1)).join(',');
    });
    const fields = JSON.parse(release.catalogue_header_json);
    if (env.BTED_ANNOTATION_REVISION) fields.annotation_recovery = await registeredAnnotationRecovery(request, env, release.revision);
    const header = JSON.stringify(fields);
    const body = header.slice(0, -1) + ',"genomes":[' + genomeRows + ']}';
    return new Response(request.method === "HEAD" ? null : body, { headers: {
      "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300",
      "x-bted-metadata-source": "d1", "x-bted-revision": release.revision,
    } });
  } catch (error) {
    if (isD1ReadLimitError(error)) throw error;
    console.error("BATTER catalogue:", error.message);
    return json({ error: "catalogue_unavailable" }, 503, { "cache-control": "no-store" });
  }
}

async function batterCatalogue(request, env) {
  if (!batterCatalogues.has(env.ASSETS)) {
    const task = env.ASSETS.fetch(new Request(new URL("/assets/batter-browser.json", request.url))).then(async response => {
      if (!response.ok) throw new Error("catalogue_unavailable");
      const data = await response.json();
      if (!/^[0-9a-f]{40}$/.test(data.revision) || data.layout !== "genome-first" || !Array.isArray(data.genomes)) throw new Error("catalogue_invalid");
      return { revision: data.revision, genomes: new Map(data.genomes.map(row => [row[0], row])) };
    });
    batterCatalogues.set(env.ASSETS, task);
    task.catch(() => batterCatalogues.delete(env.ASSETS));
  }
  return batterCatalogues.get(env.ASSETS);
}

async function genomeBrowserRegistry(request, env) {
  const response = await env.ASSETS.fetch(new Request(new URL("/assets/genome-browsers.json", request.url)));
  if (!response.ok) throw new Error("genome_browser_registry_unavailable");
  return response.json();
}

async function registeredAnnotationRecovery(request, env, referenceRevision) {
  if (!env.BTED_ANNOTATION_REVISION) return null;
  const recovery = (await genomeBrowserRegistry(request, env)).annotation_recovery;
  if (!recovery || recovery.annotation_revision !== env.BTED_ANNOTATION_REVISION
      || !/^[0-9a-f]{40}$/.test(recovery.annotation_revision) || recovery.reference_revision !== referenceRevision) {
    throw new Error("annotation_supplement_revision_mismatch");
  }
  return recovery;
}

export function applyRecoveredAnnotation(metadata, recovery) {
  if (!recovery) return;
  if (recovery.reference_revision !== metadata.revision) throw new Error("annotation_supplement_revision_mismatch");
  const entry = recovery.genomes?.[metadata.genome_id];
  const indexed = metadata.annotation.status === "matched" && !metadata.annotation.recovered;
  if (!entry && !indexed) return;
  const path = `${recovery.path_prefix}/batter-${metadata.batch}/${metadata.genome_id}/annotations`;
  if (!/^[0-9a-f]{40}$/.test(recovery.annotation_revision)
      || recovery.path_prefix !== "v0.5.0/genomes" || !/^\d{3}$/.test(metadata.batch)
      || !/^[A-Za-z0-9_.-]{1,128}$/.test(metadata.genome_id)) {
    throw new Error("annotation_supplement_reference_mismatch");
  }
  const root = `https://huggingface.co/datasets/liurulong/terminator/resolve/${recovery.annotation_revision}/${path}/`;
  if (!entry) {
    // Both indexed files move together. The reference and fallback API keep their original pin.
    for (const file of ["genes.gff3.gz", "genes.gff3.gz.tbi"]) {
      if (!metadata.browser_files[file]) throw new Error("incomplete_indexed_annotation");
      metadata.browser_files[file].url = root + file;
    }
    metadata.annotation.annotation_revision = recovery.annotation_revision;
    return;
  }
  if (entry.reference_sha256 !== metadata.files["reference.fa.gz"].sha256
      || entry.file?.path !== undefined || !SHA256_PATTERN.test(entry.file?.sha256)
      || !Number.isSafeInteger(entry.file.bytes) || entry.file.bytes < 1
      || !["full", "partial"].includes(entry.coverage)
      || !Number.isSafeInteger(entry.matched_reference_contigs) || entry.matched_reference_contigs < 1
      || entry.total_reference_contigs !== metadata.reference.contigs
      || entry.matched_reference_contigs > entry.total_reference_contigs
      || !Number.isSafeInteger(entry.features) || entry.features < 1
      || (entry.coverage === "full") !== (entry.matched_reference_contigs === entry.total_reference_contigs)) {
    throw new Error("annotation_supplement_reference_mismatch");
  }
  metadata.annotation = { ...metadata.annotation, original_status: metadata.annotation.status, status: "matched",
    recovered: true, coverage: entry.coverage, matched_reference_contigs: entry.matched_reference_contigs,
    total_reference_contigs: entry.total_reference_contigs, features: entry.features,
    source_url: entry.source_url, source_annotation_type: entry.source_annotation_type,
    annotation_origin: entry.provenance?.annotation_origin,
    annotation_origin_label: ({ original_study: "Original study annotation",
      primary_database_annotation: "Primary database annotation",
      archived_primary_database_annotation: "Archived primary database annotation",
      third_party_reannotation: "Published third-party reannotation" })[entry.provenance?.annotation_origin],
    annotation_revision: recovery.annotation_revision };
  metadata.browser_files["genes.gff3"] = { ...entry.file,
    url: root + "genes.gff3",
    fallback_url: `/api/batter/${encodeURIComponent(metadata.genome_id)}/files/genes.gff3?revision=${metadata.revision}` };
}

const PINNED_HF_PATH_PATTERN = /^https:\/\/huggingface\.co\/datasets\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/resolve\/[0-9a-f]{40}\/(.+)$/;
function sameVerifiedExperimentalRef(verified, experimental, id) {
  const actual = experimental?.assemblies?.[0]?.sequence?.adapter?.fastaLocation?.uri || "";
  const expected = verified?.experimental_reference_url || "";
  if (!actual || !expected) return false;
  if (actual === expected) return true;
  const actualMatch = PINNED_HF_PATH_PATTERN.exec(actual);
  const expectedMatch = PINNED_HF_PATH_PATTERN.exec(expected);
  if (!actualMatch || !expectedMatch) return false;
  return actualMatch[1] === expectedMatch[1]
    || Boolean(id) && actualMatch[1] === `experimental/${id}/reference/reference.fa.gz`
      && expectedMatch[1].endsWith(`/${id}/reference/reference.fa.gz`);
}

export function combineGenomeTracks(config, experimental, verified, metadata) {
  const id = metadata.genome_id;
  const matching = verified?.compatible && verified.batter_reference_sha256 === metadata.files["reference.fa.gz"].sha256
    && sameVerifiedExperimentalRef(verified, experimental, id);
  config.configuration = experimental.configuration;
  config.metadata.combined_reference_status = matching ? "matching_sequences" : "separate_views";
  if (!matching) {
    config.assemblies.push(...experimental.assemblies);
    config.tracks.push(...experimental.tracks);
    config.defaultSession.views.push(...experimental.defaultSession.views);
    return predictionTracksLast(config);
  }
  const aliases = Object.entries(verified.aliases || {}).filter(([alias, ref]) => alias !== ref).map(([alias, ref]) => `${ref}\t${alias}`).join("\n");
  if (aliases) config.assemblies[0].refNameAliases = { adapter: { type: "RefNameAliasAdapter", location: { uri: "data:text/plain," + encodeURIComponent(aliases + "\n"), locationType: "UriLocation" } } };
  const tracks = experimental.tracks.filter(track => !config.tracks.some(existing => existing.metadata?.btedAbout?.kind === "reference") || track.metadata?.btedAbout?.kind !== "reference")
    .map(track => {
      const counts = track.metadata?.btedContigCounts;
      const mapped = {};
      if (counts) for (const [ref, count] of Object.entries(counts)) {
        const target = verified.aliases?.[ref] || ref;
        mapped[target] = (mapped[target] || 0) + count;
      }
      return { ...track, assemblyNames: [id], metadata: { ...track.metadata,
        ...(counts ? { btedContigCounts: mapped } : {}) } };
    });
  config.tracks.push(...tracks);
  const available = new Set(tracks.map(track => track.trackId));
  const sessionTracks = experimental.defaultSession.views.flatMap(view => view.tracks).filter(track => available.has(track.configuration));
  config.defaultSession.views[0].tracks.push(...sessionTracks);
  return predictionTracksLast(config);
}

async function batterFileBytes(url, file) {
  let response = await fetch(url, { cf: { cacheTtl: 86400, cacheEverything: true } });
  // A failed immutable-cache read must not hide a published reference index.
  if (!response.ok) {
    await response.body?.cancel();
    response = await fetch(url, { cache: "no-store" });
  }
  if (!response.ok) throw new Error(`file_origin_unavailable_${response.status}`);
  if (file.bytes > 16 * 1024 * 1024) throw new Error("file_too_large");
  const bytes = await response.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(n => n.toString(16).padStart(2, "0")).join("");
  if (bytes.byteLength !== file.bytes || hash !== file.sha256) throw new Error("file_checksum_mismatch");
  return bytes;
}

// TBI's metadata bin stores whole-reference mapped record counts, not viewport hits.
export function tabixContigCounts(bytes, contigs, expected) {
  try {
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 4;
    const uint = () => { const n = data.getUint32(offset, true); offset += 4; return n; };
    const skip = n => { offset += n; if (offset > data.byteLength) throw new Error("truncated_index"); };
    if (data.getUint32(0, true) !== 0x01494254) return null;
    const references = uint();
    skip(24);
    const nameBytes = uint();
    const names = new TextDecoder().decode(bytes.subarray(offset, offset + nameBytes)).split("\0");
    skip(nameBytes);
    if (names.pop() !== "" || names.length !== references) return null;
    const counts = new Map();
    for (const ref of names) {
      if (!contigs.has(ref) || counts.has(ref)) return null;
      const bins = uint();
      let mapped = null;
      for (let i = 0; i < bins; i++) {
        const bin = uint(), chunks = uint();
        if (bin === 37450) {
          if (chunks !== 2 || mapped !== null) return null;
          mapped = Number(data.getBigUint64(offset + 16, true));
          if (!Number.isSafeInteger(mapped) || data.getBigUint64(offset + 24, true) !== 0n) return null;
        }
        skip(chunks * 16);
      }
      skip(uint() * 8);
      if (mapped === null) return null;
      counts.set(ref, mapped);
    }
    if ([...counts.values()].reduce((sum, n) => sum + n, 0) !== expected) return null;
    return Object.fromEntries([...contigs.keys()].map(ref => [ref, counts.get(ref) || 0]));
  } catch { return null; } // Optional counts must not block an otherwise usable track.
}

export function augmentationContigCounts(text, contigs, expected) {
  const types = new Map([["augmented_terminator_span", "otu_augmentation_span"], ["rfam_training_span", "rfam_training_span"]]);
  const totals = { otu_augmentation_span: 0, rfam_training_span: 0, otu_augmentation_window: 0, rfam_training_window: 0 };
  const breakdown = Object.fromEntries([...contigs.keys()].map(ref => [ref, { otu: 0, rfam: 0 }]));
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const fields = line.split("\t"), [ref, , type] = fields;
    const start = Number(fields[3]), end = Number(fields[4]);
    if (fields.length !== 9 || !contigs.has(ref) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
        || start < 1 || end < start || end > contigs.get(ref)) return null;
    let key = types.get(type);
    if (type === "training_sequence_window" || type === "rfam_training_window") {
      const dataset = fields[8].split(";").find(attr => attr.startsWith("dataset_class="))?.slice(14);
      key = dataset === "otu_augmentation_window" || dataset === "rfam_training_window" ? dataset : null;
    }
    if (!key) return null;
    totals[key]++;
    if (type === "augmented_terminator_span") breakdown[ref].otu++;
    if (type === "rfam_training_span") breakdown[ref].rfam++;
  }
  if (Object.entries(totals).some(([key, n]) => n !== expected[key])) return null;
  return { counts: Object.fromEntries(Object.entries(breakdown).map(([ref, n]) => [ref, n.otu + n.rfam])), breakdown };
}

async function batterConfig(request, metadata, displayId = metadata.genome_id) {
  const id = metadata.genome_id;
  const uri = file => ({ uri: metadata.browser_files[file].url, locationType: "UriLocation" });
  const reference = { type: "ReferenceSequenceTrack", trackId: "batter_refseq", name: "Reference sequence",
    metadata: referenceTrackMetadata(displayId, metadata.reference.source, metadata.reference,
      { uri: uri("reference.fa.gz").uri, compressed: true }),
    adapter: { type: "BgzipFastaAdapter", fastaLocation: uri("reference.fa.gz"), faiLocation: uri("reference.fa.gz.fai"), gziLocation: uri("reference.fa.gz.gzi") } };
  const fai = new TextDecoder().decode(await batterFileBytes(uri("reference.fa.gz.fai").uri, metadata.files["reference.fa.gz.fai"]));
  const contigs = new Map(fai.trim().split(/\r?\n/).map(line => { const [ref, size] = line.split("\t"); return [ref, Number(size)]; }));
  if ([...contigs.values()].some(length => !Number.isSafeInteger(length) || length < 1)) throw new Error("reference_index_invalid");
  let ref = contigs.keys().next().value, start = 0;
  const counts = metadata.feature_counts;
  const augmented = counts.otu_augmentation_span + counts.rfam_training_span;
  let augmentationCounts = null;
  if (augmented || counts.otu_augmentation_window || counts.rfam_training_window) {
    const bytes = await batterFileBytes(uri("augmentation.gff3.gz").uri, metadata.files["augmentation.gff3.gz"]);
    // BGZF contains concatenated gzip members; Workers' DecompressionStream rejects the trailing members.
    const { gunzipSync } = await import("node:zlib");
    const text = gunzipSync(new Uint8Array(bytes)).toString("utf8");
    augmentationCounts = augmentationContigCounts(text, contigs, counts);
    const first = text.split(/\r?\n/).find(line => line && !line.startsWith("#"));
    if (!first) throw new Error("augmentation_records_missing");
    const fields = first.split("\t");
    if (fields.length !== 9 || !contigs.has(fields[0]) || Number(fields[3]) < 1 || Number(fields[4]) > contigs.get(fields[0])) throw new Error("augmentation_reference_mismatch");
    ref = fields[0]; start = Math.max(0, Number(fields[3]) - 201);
  }
  const tracks = [];
  function addTrack(trackId, name, file, renderer, height, explanation) {
    tracks.push({ type: "FeatureTrack", trackId, name, assemblyNames: [id], category: [trackId === "batter_prediction" ? "Predicted terminators" : trackId === "batter_genes" ? "Reference annotation" : "Putative terminators"],
      adapter: file.endsWith(".gff3") ? { type: "Gff3Adapter", gffLocation: uri(file) }
        : { type: "Gff3TabixAdapter", gffGzLocation: uri(file), index: { location: uri(file + ".tbi"), indexType: "TBI" } },
      displays: [{ type: "LinearBasicDisplay", displayId: trackId + "_display", height, showLabels: false, renderer: { type: "SvgFeatureRenderer", showLabels: false, ...renderer } }],
      metadata: { btedAbout: { kind: trackId === "batter_genes" ? "reference" : "augmentation", title: name, assembly: displayId, evidence: trackId === "batter_genes" ? "Reference annotation" : "BATTER training candidates (OTU-derived and Rfam-derived spans)", ...(trackId === "batter_augmentation" ? { record_count: augmented } : {}), explanation, doi_url: "https://doi.org/10.1186/s40168-026-02454-1", gff3_url: uri(file).uri },
        btedDownloads: [{ kind: trackId === "batter_genes" ? "reference" : trackId === "batter_prediction" ? "prediction" : "augmentation",
          label: trackId === "batter_genes" ? "Gene annotation (GFF3)" : name + " (GFF3)", url: uri(file).uri,
          filename: displayId + "." + file.replace(/^augmentation\./, "putative.") }] } });
  }
  if (!metadata.annotation.recovered && metadata.annotation.status === "matched" && metadata.browser_files["genes.gff3.gz"] && metadata.browser_files["genes.gff3.gz.tbi"]) {
    addTrack("batter_genes", "Reference gene annotation", "genes.gff3.gz", { showDescriptions: false, color1: "jexl:btedStrandColor(feature)", color2: "jexl:btedStrandColor(feature)" }, 130, "Gene annotation matched to this reference.");
    Object.assign(tracks.at(-1).metadata.btedAbout, { annotation_source: metadata.annotation.source,
      annotation_type: "Gene annotation", source_url: metadata.annotation.source_url });
  }
  if (metadata.annotation.recovered && metadata.browser_files["genes.gff3"]) {
    const annotation = metadata.annotation;
    const explanation = `${annotation.annotation_origin_label ? annotation.annotation_origin_label + ". " : ""}Annotation: ${annotation.matched_reference_contigs}/${annotation.total_reference_contigs} contigs${annotation.coverage === "partial" ? " (partial)" : ""}.`;
    addTrack("batter_genes", "Reference gene annotation", "genes.gff3", { showDescriptions: false, color1: "jexl:btedStrandColor(feature)", color2: "jexl:btedStrandColor(feature)" }, 130, explanation);
    tracks.at(-1).metadata.btedAbout = { kind: "reference", title: "Gene annotation", assembly: displayId,
      reference: `${displayId} · ${annotation.matched_reference_contigs}/${annotation.total_reference_contigs} contigs${annotation.coverage === "partial" ? " (partial)" : ""}`,
      evidence: annotation.source_annotation_type, annotation_origin: annotation.annotation_origin,
      annotation_source: annotation.annotation_origin_label || "Published annotation",
      annotation_type: annotation.source_annotation_type?.replace(/^published_/, "").replaceAll("_", " "),
      matched_contigs: `${annotation.matched_reference_contigs} / ${annotation.total_reference_contigs}`, count_unit: "features",
      explanation, record_count: annotation.features,
      gff3_url: uri("genes.gff3").uri, source_url: annotation.source_url };
  }
  if (augmented || counts.otu_augmentation_window || counts.rfam_training_window) {
    addTrack("batter_augmentation", "Putative terminators", "augmentation.gff3.gz", { color1: "jexl:btedAugmentationColor(feature)", color2: "jexl:btedAugmentationColor(feature)", labels: { name: "jexl:btedFeatureLabel(feature)" }, mouseover: "jexl:btedFeatureLabel(feature)", height: 14 }, 96, "BATTER data-augmentation training candidates (OTU-derived and Rfam-derived spans). Counts exclude sequence context windows.");
  }
  for (const track of tracks) {
    if (track.trackId === "batter_genes") {
      track.displays[0].jexlFilters = ["get(feature,'type')!='region'"];
      track.displays[0].renderer.labels = { name: "jexl:btedAnnotationLabel(feature)" };
      track.displays[0].renderer.mouseover = "jexl:btedAnnotationTooltip(feature)";
    }
    if (track.trackId === "batter_augmentation") {
      track.displays[0].jexlFilters = ["get(feature,'type')!='training_sequence_window' && get(feature,'type')!='rfam_training_window'"];
      track.metadata.btedContigCounts = augmentationCounts?.counts || null;
      track.metadata.btedContigBreakdown = augmentationCounts?.breakdown || null;
    }
  }
  if (counts.tes_prediction > 0) {
    addTrack("batter_prediction", "Predicted terminators", "prediction.gff3.gz", { color1: "jexl:btedStrandColor(feature)", color2: "jexl:btedStrandColor(feature)", height: 14, labels: { name: "jexl:btedFeatureLabel(feature)" }, mouseover: "jexl:btedPredictionTooltip(feature)" }, 160, "BATTER-predicted transcript 3′-end terminator regions with interval coordinates.");
    const about = tracks.at(-1).metadata.btedAbout;
    about.kind = "prediction"; about.evidence = "Model prediction"; about.record_count = counts.tes_prediction; about.assay = "BATTER";
    tracks.at(-1).metadata.btedContigCounts = null;
    try {
      const file = "prediction.gff3.gz.tbi";
      const bytes = await batterFileBytes(uri(file).uri, metadata.files[file]);
      const { gunzipSync } = await import("node:zlib");
      tracks.at(-1).metadata.btedContigCounts = tabixContigCounts(gunzipSync(new Uint8Array(bytes)), contigs, counts.tes_prediction);
    } catch { /* Missing optional index statistics leave the count unavailable, never zero. */ }
  }
  const sessionTracks = [{ id: "batter_sequence", type: "ReferenceSequenceTrack", configuration: reference.trackId, displays: [{ type: "LinearReferenceSequenceDisplay", configuration: reference.trackId + "-LinearReferenceSequenceDisplay", showTranslation: true, heightPreConfig: 120 }] },
    ...tracks.map(track => ({ id: track.trackId, type: "FeatureTrack", configuration: track.trackId, displays: [{ type: "LinearBasicDisplay", configuration: track.displays[0].displayId }] }))];
  return { configuration: btedExperimentalTheme(), plugins: [{ name: "BTEDTrackPlugin", esmUrl: new URL(BTED_PLUGIN_PATH, request.url).href }],
    assemblies: [{ name: id, displayName: displayId, sequence: reference }], tracks,
    defaultSession: { name: "BTED genome · " + displayId, views: [{ id: "batter_view", type: "LinearGenomeView", bpPerPx: 1, offsetPx: start, displayedRegions: [{ refName: ref, start: 0, end: contigs.get(ref), assemblyName: id, reversed: false }], tracks: sessionTracks }] },
    metadata: { revision: metadata.revision } };
}

function bindGemStorage(metadata, layout) {
  if (!layout || metadata.revision !== layout.gemReference) return;
  const otu = metadata.otu_id;
  if (!/^OTU-\d{1,5}$/.test(otu)) throw new Error("invalid_gem_storage_id");
  const start = Math.floor(Number(otu.slice(4)) / 1000) * 1000;
  const bucket = n => String(n).padStart(5, "0");
  const root = publicStorageRoot(layout) + `gem/${bucket(start)}-${bucket(start+999)}/${otu}/`;
  for (const [name, asset] of Object.entries(metadata.browser_files)) {
    if (name.startsWith("genes.") && metadata.annotation.annotation_revision !== layout.gemAnnotation) continue;
    const path = name.startsWith("genes.") ? "annotations/" + name
      : name.startsWith("augmentation.") ? "putative-terminators/" + name.replace("augmentation.", "putative.")
      : BATTER_FILES.get(name);
    if (!path) throw new Error("invalid_gem_storage_file");
    asset.url = root + path;
  }
}

async function batterApi(request, env, match, isolated = false) {
  const url = new URL(request.url), id = decodePath(match[1]);
  if (!id || !/^[A-Za-z0-9_.-]{1,128}$/.test(id) || url.searchParams.has("url")) return json({ error: "invalid_genome_request" }, 400);
  try {
    let catalogue, row, wrapper;
    if (env.BTED_METADATA_REVISION) {
      catalogue = await hfMetadataRelease(env);
      const stored = await hfGenomeMetadata(env, id);
      row = stored?.catalogue_row || (stored?.catalogue_row_json ? JSON.parse(stored.catalogue_row_json) : null);
      wrapper = stored?.metadata ? { genome_id: id, group: `batter-${stored.metadata.batch}`, has_prediction: true, records: { batter: structuredClone(stored.metadata) } }
        : stored ? JSON.parse(stored.metadata_json) : null;
    } else {
      catalogue = await batterCatalogue(request, env);
      row = catalogue.genomes.get(id);
    }
    if (!row) return json({ error: "genome_not_indexed" }, 404);
    if (url.searchParams.has("revision") && url.searchParams.get("revision") !== catalogue.revision) return json({ error: "revision_changed_reload_page" }, 409);
    if (!/^\d{3}$/.test(row[1])) throw new Error("catalogue_invalid_batch");
    const base = `https://huggingface.co/datasets/liurulong/terminator/resolve/${catalogue.revision}/v0.5.0/genomes/batter-${row[1]}/${encodeURIComponent(id)}/`;
    if (!wrapper) {
      const response = await fetch(base + "metadata.json", { cf: { cacheTtl: 86400, cacheEverything: true } });
      if (!response.ok) return json({ error: "genome_upload_unavailable" }, 503, { "cache-control": "no-store" });
      wrapper = await response.json();
    }
    const metadata = wrapper.records?.batter;
    if (wrapper.genome_id !== id || wrapper.group !== `batter-${row[1]}` || wrapper.has_prediction !== true
      || metadata?.genome_id !== id || metadata.batch !== row[1] || metadata.otu_id !== row[2]
      || !metadata.feature_counts || !metadata.reference || !metadata.annotation || !metadata.files) throw new Error("metadata_mismatch");
    for (const [field, column] of [["otu_augmentation_span", 5], ["otu_augmentation_window", 6], ["rfam_training_span", 7], ["rfam_training_window", 8], ["tes_prediction", 10]]) {
      const count = metadata.feature_counts[field];
      if (!Number.isSafeInteger(count) || count < 0 || count !== row[column]) throw new Error("metadata_count_mismatch");
    }
    metadata.revision = catalogue.revision;
    metadata.browser_files = {};
    for (const [file, entry] of Object.entries(metadata.files)) {
      if (!BATTER_FILES.has(file)) continue;
      if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || !SHA256_PATTERN.test(entry.sha256)) throw new Error("metadata_invalid_file");
      metadata.browser_files[file] = { ...entry, url: base + BATTER_FILES.get(file), fallback_url: `/api/batter/${encodeURIComponent(id)}/files/${file}?revision=${catalogue.revision}` };
    }
    for (const file of ["reference.fa.gz", "reference.fa.gz.fai", "reference.fa.gz.gzi"]) if (!metadata.browser_files[file]) throw new Error("reference_not_uploaded");
    if (env.BTED_ANNOTATION_REVISION) applyRecoveredAnnotation(metadata, await registeredAnnotationRecovery(request, env, catalogue.revision));
    if (env.BTED_METADATA_REVISION) bindGemStorage(metadata, env.BTED_HF_LAYOUT);
    if (match[2] === "config") {
      let config = await batterConfig(request, metadata, isolated && metadata.otu_id || id);
      const registry = await genomeBrowserRegistry(request, env);
      const path = registry.experimental?.[id];
      if (path && !isolated) {
        if (!/^\/jbrowse\/assemblies\/[A-Za-z0-9_.-]+\.config\.json$/.test(path)) throw new Error("invalid_experimental_config_path");
        const experimentalResponse = await experimentalBrowserConfig(request, env, id);
        if (!experimentalResponse.ok) throw new Error("experimental_config_unavailable");
        const verified = registry.revision === catalogue.revision ? registry.overlays?.[id] : null;
        config = combineGenomeTracks(config, await experimentalResponse.json(), verified, metadata);
        await applyConditionSignals(config, request, env, id);
      }
      return json(applyPrimaryEndpointClassification(config), 200, { "cache-control": "no-cache", "x-bted-metadata-source": env.BTED_METADATA_REVISION ? "d1" : "hf" });
    }
    if (match[2] !== "files") return json(metadata, 200, { "cache-control": "no-cache", "x-bted-metadata-source": env.BTED_METADATA_REVISION ? "d1" : "hf" });
    const file = decodePath(match[3]);
    const asset = metadata.browser_files[file];
    if (!asset) return json({ error: "file_not_registered" }, 404);
    const range = request.headers.get("range");
    if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return json({ error: "invalid_range" }, 416);
    let upstream;
    if (asset.bytes <= 512 * 1024) {
      // Small registered files reuse the verified immutable cache used by config
      // generation. Large reference and annotation files still stream upstream.
      const bytes = new Uint8Array(await batterFileBytes(asset.url, asset));
      upstream = byteResponse(request, bytes, range);
    } else {
      upstream = await fetch(asset.url, { method: request.method, headers: range ? { range } : {} });
    }
    if (![200, 206].includes(upstream.status)) return json({ error: "file_upload_unavailable" }, upstream.status === 416 ? 416 : 503, { "cache-control": "no-store" });
    const headers = new Headers();
    for (const key of RESPONSE_HEADERS) if (upstream.headers.has(key)) headers.set(key, upstream.headers.get(key));
    if (upstream.status === 206) {
      const bounds = (headers.get("content-range") || "").match(/^bytes (\d+)-(\d+)\/(\d+)$/);
      if (!bounds || Number(bounds[3]) !== asset.bytes || Number(bounds[2]) < Number(bounds[1]) || Number(headers.get("content-length")) !== Number(bounds[2]) - Number(bounds[1]) + 1) return json({ error: "upstream_range_mismatch" }, 502);
    } else if (headers.has("content-length") && Number(headers.get("content-length")) !== asset.bytes) return json({ error: "upstream_length_mismatch" }, 502);
    headers.set("accept-ranges", "bytes");
    headers.set("cache-control", "public, max-age=86400");
    headers.set("x-bted-sha256", asset.sha256);
    headers.set("x-bted-revision", catalogue.revision);
    return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
  } catch (error) {
    if (isD1ReadLimitError(error)) throw error;
    console.error("BATTER browser:", error.message);
    return json({ error: "batter_data_unavailable" }, 503, { "cache-control": "no-store" });
  }
}

// Views only, following RAPPTOR's document-load and bot filters. No IP, user
// agent, query string, visitor identifier, or individual event is persisted.
const USAGE_RETENTION_DAYS = 400;
const USAGE_RANGES = [7, 30, 90, 365, 0];
const USAGE_BOT = /bot|crawl|spider|slurp|scrape|curl|wget|python-requests|httpx|axios|okhttp|java\/|go-http|libwww|headless|phantomjs|puppeteer|playwright|lighthouse|monitor|uptime|pingdom|preview|facebookexternalhit|embedly|feedfetcher|semrush|ahrefs|archive\.org/i;

function usageDay(time = Date.now()) {
  return new Date(time).toISOString().slice(0, 10);
}

function shiftUsageDay(day, offset) {
  return usageDay(Date.parse(`${day}T00:00:00Z`) + offset * 86400000);
}

function usagePath(request) {
  const path = new URL(request.url).pathname;
  if (path === "/") return "/";
  if (["/experimental", "/gtdb", "/gem", "/data-notes"].includes(path)) return path;
  const detail = /^\/(experimental|gtdb|gem)\/([A-Za-z0-9_.-]+)$/.exec(path);
  if (!detail) return null;
  const [, collection, id] = detail;
  if (id === "genome" || id.endsWith(".html")) return null;
  if (collection === "gem" && !/^OTU-\d+$/.test(id)) return null;
  return `/${collection}/${id}`;
}

function countableUsage(request, response) {
  if (request.method !== "GET" || !usagePath(request)) return false;
  if (response.status !== 200 || !response.headers.get("content-type")?.includes("text/html")) return false;
  const headers = request.headers;
  const agent = headers.get("user-agent");
  if (!agent || agent.length < 8 || USAGE_BOT.test(agent)) return false;
  if (headers.has("range") || headers.has("next-router-prefetch") || headers.has("x-nextjs-data")) return false;
  if (/prefetch|prerender/i.test(`${headers.get("purpose") || ""} ${headers.get("sec-purpose") || ""}`)) return false;
  const destination = headers.get("sec-fetch-dest");
  return destination ? destination === "document" : Boolean(headers.get("accept")?.includes("text/html"));
}

function usageGeo(request) {
  // Only Cloudflare's trusted edge metadata; client geolocation headers are ignored.
  const cf = request.cf || {};
  const raw = typeof cf.country === "string" ? cf.country.toUpperCase() : "";
  const country = /^[A-Z]{2}$/.test(raw) && raw !== "T1" ? raw : "XX";
  const text = (value) => typeof value === "string" ? value.trim().slice(0, 64) : "";
  return { country, region: country === "XX" ? "" : text(cf.region), city: country === "XX" ? "" : text(cf.city) };
}

async function recordUsage(request, env) {
  const geo = usageGeo(request);
  const day = usageDay();
  await env.BTED_DB.batch([
    env.BTED_DB.prepare(`INSERT INTO analytics_daily_geo (day, country_code, region, city, views)
      VALUES (?, ?, ?, ?, 1) ON CONFLICT(day, country_code, region, city)
      DO UPDATE SET views = views + 1`).bind(day, geo.country, geo.region, geo.city),
    env.BTED_DB.prepare(`INSERT INTO analytics_daily_path (day, path, views)
      VALUES (?, ?, 1) ON CONFLICT(day, path) DO UPDATE SET views = views + 1`).bind(day, usagePath(request)),
  ]);
}

function usageCountryName(code) {
  const names = { HK: "Hong Kong, China", MO: "Macao, China", TW: "Taiwan, China", XX: "Unknown" };
  if (names[code]) return names[code];
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code) || code; } catch { return code; }
}

async function usageReport(env, url) {
  const value = url.searchParams.get("days") ?? "30";
  if (!USAGE_RANGES.map(String).includes(value)) return json({ error: "invalid_usage_range" }, 400, { "cache-control": "no-store" });
  const days = Number(value);
  const endDay = usageDay();
  const cutoff = shiftUsageDay(endDay, -(USAGE_RETENTION_DAYS - 1));
  const from = days ? shiftUsageDay(endDay, -(days - 1)) : cutoff;
  if (!env.BTED_DB) return json({ error: "usage_unavailable" }, 503, { "cache-control": "no-store" });
  try {
    // Apply the reporting grouping to existing and new records before ranking.
    const country = "CASE WHEN country_code = 'TW' THEN 'CN' ELSE country_code END";
    const [countryRows, cityRows, pathRows, dayRows, boundary] = await env.BTED_DB.batch([
      env.BTED_DB.prepare(`SELECT ${country} AS country_code, SUM(views) AS views FROM analytics_daily_geo
        WHERE day BETWEEN ? AND ? GROUP BY 1 ORDER BY views DESC, country_code`).bind(from, endDay),
      env.BTED_DB.prepare(`SELECT ${country} AS country_code, region, city, SUM(views) AS views FROM analytics_daily_geo
        WHERE day BETWEEN ? AND ? AND city <> '' GROUP BY 1, 2, 3
        ORDER BY views DESC, country_code, region, city LIMIT 50`).bind(from, endDay),
      env.BTED_DB.prepare(`SELECT path, SUM(views) AS views FROM analytics_daily_path
        WHERE day BETWEEN ? AND ? GROUP BY path ORDER BY views DESC, path LIMIT 30`).bind(from, endDay),
      env.BTED_DB.prepare(`SELECT day, SUM(views) AS views FROM analytics_daily_geo
        WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day`).bind(from, endDay),
      env.BTED_DB.prepare("SELECT MIN(day) AS first_day FROM analytics_daily_geo WHERE day BETWEEN ? AND ?").bind(cutoff, endDay),
    ]);
    const views = countryRows.results.reduce((sum, row) => sum + Number(row.views), 0);
    const countries = countryRows.results.map((row) => ({ code: row.country_code, name: usageCountryName(row.country_code), views: Number(row.views), share: views ? Number(row.views) / views : 0 }));
    const firstRecordedDay = boundary.results[0]?.first_day || null;
    const startDay = days ? from : firstRecordedDay || endDay;
    const byDay = new Map(dayRows.results.map((row) => [row.day, Number(row.views)]));
    const daily = [];
    for (let day = startDay; day <= endDay; day = shiftUsageDay(day, 1)) daily.push({ day, views: byDay.get(day) || 0 });
    return json({ rangeDays: days, startDay, endDay, firstRecordedDay, retentionDays: USAGE_RETENTION_DAYS,
      totals: { views, countries: countries.filter((row) => row.code !== "XX").length, activeDays: daily.filter((row) => row.views > 0).length },
      countries, cities: cityRows.results.map((row) => ({ countryCode: row.country_code, countryName: usageCountryName(row.country_code), region: row.region, city: row.city, views: Number(row.views) })),
      paths: pathRows.results.map((row) => ({ path: row.path, views: Number(row.views) })), daily,
    }, 200, { "cache-control": "public, max-age=60" });
  } catch (error) {
    if (isD1ReadLimitError(error)) throw error;
    return json({ error: "usage_unavailable" }, 503, { "cache-control": "no-store" });
  }
}

async function purgeUsage(env, time) {
  if (!env.BTED_DB) return;
  const cutoff = shiftUsageDay(usageDay(time), -(USAGE_RETENTION_DAYS - 1));
  await env.BTED_DB.batch([
    env.BTED_DB.prepare("DELETE FROM analytics_daily_geo WHERE day < ?").bind(cutoff),
    env.BTED_DB.prepare("DELETE FROM analytics_daily_path WHERE day < ?").bind(cutoff),
  ]);
}

const AI_BOT_UA = /\b(?:GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-Web|Claude-SearchBot|Claude-User|anthropic-ai|PerplexityBot|Perplexity-User|Google-Extended|GoogleOther|Google-CloudVertexBot|Bytespider|CCBot|Meta-ExternalAgent|Meta-ExternalFetcher|FacebookBot|Amazonbot|Applebot-Extended|Diffbot|cohere-ai|YouBot|DeepSeekBot|MistralAI-User|DuckAssistBot|img2dataset|Omgilibot|Timpibot)\b/i;
const AUTOMATED_API_UA = /bot|crawl|spider|slurp|scrape|curl|wget|python-requests|python-urllib|aiohttp|httpx|axios|okhttp|java\/|go-http|libwww|node-fetch|undici|scrapy|headless|phantomjs|puppeteer|playwright|selenium|postman|insomnia|httpie/i;
const ALLOWED_WEB_ORIGINS = new Set(["https://bted.xulab.science", "https://bted.1052596411.workers.dev"]);

function isRetiredLegacyApi(pathname) {
  return ["/api/stats", "/api/catalogue", "/api/sources", "/api/assemblies", "/api/endpoints"].includes(pathname)
    || /^\/api\/(?:endpoints|assemblies)\/[^/]+$/.test(pathname);
}

function isDirectFileApi(pathname) {
  return pathname.startsWith("/api/assets/")
    || pathname.startsWith("/api/remote-data/")
    || pathname === "/api/experimental-v05/files"
    || /^\/api\/collections\/(?:gtdb|experimental|gem)\/[^/]+\/files\/[^/]+$/.test(pathname)
    || /^\/api\/batter\/[^/]+\/files\/[^/]+$/.test(pathname)
    || /^\/api\/assemblies\/GCF_\d+\.\d+\/metadata\.tsv$/.test(pathname);
}

function hasAllowedOriginHeader(request, url) {
  const allowed = new Set([...ALLOWED_WEB_ORIGINS, url.origin]);
  for (const headerName of ["origin", "referer"]) {
    const value = request.headers.get(headerName);
    if (!value) continue;
    try {
      if (allowed.has(new URL(value).origin)) return true;
    } catch { /* ignore malformed Origin/Referer */ }
  }
  return false;
}

function blockAutomatedRequest(request, env = {}) {
  const url = new URL(request.url);
  const path = url.pathname;
  const ua = (request.headers.get("user-agent") || "").trim();
  const robotsHeaders = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };
  if (env.BTED_API_BROWSER_GUARD === "on" && path.startsWith("/api/") && path !== "/api/health") {
    if (AI_BOT_UA.test(ua)) return json({ error: "automated_access_blocked" }, 403, robotsHeaders);
    if (ua.length < 8 || AUTOMATED_API_UA.test(ua)) {
      return json({ error: "automated_access_blocked" }, 403, robotsHeaders);
    }
    const secFetchSite = (request.headers.get("sec-fetch-site") || "").trim().toLowerCase();
    const secFetchMode = (request.headers.get("sec-fetch-mode") || "").trim().toLowerCase();
    if (secFetchSite && !["same-origin", "same-site", "none"].includes(secFetchSite)) {
      return json({ error: "browser_origin_required" }, 403, robotsHeaders);
    }
    const sameOrigin = secFetchSite === "same-origin" || hasAllowedOriginHeader(request, url);
    const directBrowserDownload = isDirectFileApi(path) && secFetchSite === "none" && secFetchMode === "navigate";
    if (!sameOrigin && !directBrowserDownload) {
      return json({ error: "browser_origin_required" }, 403, robotsHeaders);
    }
  }
  return null;
}

function withRobotsHeader(url, response, env) {
  if (env.BTED_API_BROWSER_GUARD === "off" && response.status !== 410) return response;
  if (url.pathname === "/robots.txt" || response.headers.has("x-robots-tag")) return response;
  const isNoIndexPath = url.pathname.startsWith("/api/")
    || /^\/(?:gtdb|gem|experimental|genomes|jbrowse)(?:\/|$)/.test(url.pathname);
  if (!isNoIndexPath) return response;
  const headers = new Headers(response.headers);
  headers.set("x-robots-tag", "noindex, nofollow");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function publicCacheParameters(url) {
  const path = url.pathname;
  if (path === "/api/usage") return ["days"];
  if (path === "/api/stats") return ["release_version"];
  if (["/api/catalogue", "/api/assemblies"].includes(path)) return ["release_version", "page", "page_size", "assembly_accession", "species", "q"];
  if (path === "/api/sources") return ["release_version", "page", "page_size", "source_id", "species", "assay_family", "release_status", "evidence_class", "assembly_accession", "q"];
  if (path === "/api/endpoints") return ["release_version", "page", "page_size", "source_id", "assembly_accession", "contig_accession", "sample_id", "strand", "evidence_class", "position_min", "position_max", "gene_or_locus", "q", "sort", "order"];
  if (/^\/api\/collections(?:\/[^/]+(?:\/[^/]+(?:\/(?:config|taxonomy))?)?)?$/.test(path)) return ["revision", "url"];
  if (/^\/api\/experimental-v05\/assemblies(?:\/[^/]+(?:\/config)?)?$/.test(path)) return [];
  if (/^\/jbrowse\/assemblies\/[^/]+\.config\.json$/.test(path)) return ["source_id"];
  if (/^\/api\/(?:sources|assemblies|endpoints)\/[^/]+(?:\/(?:page-metadata|jbrowse-config))?$/.test(path)) return ["release_version", "source_id"];
  return null;
}

async function cachedPublicApi(request, ctx, load, env = {}) {
  const url = new URL(request.url);
  // Retired aggregate and unused scan endpoints must bypass even previously cached responses.
  if (["/api/genome-directory", "/api/site-summary"].includes(url.pathname)) return json(
    { error: "endpoint_retired", collections: "/api/collections" }, 410, { "cache-control": "no-store" });
  if (isRetiredLegacyApi(url.pathname)) return json(
    { error: "endpoint_retired" }, 410, { "cache-control": "no-store" });
  const experimentalConfig = /^\/jbrowse\/assemblies\/GCF_\d+\.\d+\.config\.json$/.test(url.pathname);
  const directory = /^\/api\/collections\/(gtdb|experimental|gem)\/directory$/.test(url.pathname);
  let directoryParams, directoryVersion;
  if (directory) { try { directoryParams = directoryQuery(url).query; } catch { return load(); } }
  const collectionDirectory = /^\/api\/collections\/(gtdb|experimental|gem)\/directory$/.exec(url.pathname);
  if (collectionDirectory) {
    try {
      const release = await collectionRelease(env, collectionDirectory[1], request, ctx);
      if (!release || directoryParams.v !== release.version) return json({ error: "directory_version_changed" }, 409, { "cache-control": "no-store" });
      directoryVersion = directoryCacheVersion(release.version, JSON.parse(release.summary_json), collectionDirectory[1], env);
    } catch (error) {
      if (isD1ReadLimitError(error)) throw error;
      return json({ error: "directory_unavailable" }, 503, { "cache-control": "no-store" });
    }
  }
  const fixedMetadata = /^[0-9a-f]{40}$/.test(env.BTED_METADATA_REVISION || "") &&
    (url.pathname === "/api/batter-catalogue" || /^\/api\/batter\/[A-Za-z0-9_.-]{1,128}(?:\/config)?$/.test(url.pathname));
  // Validate before a normalized cache key can hide an invalid request.
  if (fixedMetadata && url.pathname !== "/api/batter-catalogue" &&
      (url.searchParams.has("url") || url.searchParams.has("revision") && url.searchParams.get("revision") !== env.BTED_METADATA_REVISION)) return load();
  const catalogue = url.pathname === "/api/batter-catalogue";
  const pinnedCatalogue = fixedMetadata && catalogue && url.searchParams.get("v") === "1"
    && url.searchParams.get("revision") === env.BTED_METADATA_REVISION
    && url.searchParams.get("annotation") === (env.BTED_ANNOTATION_REVISION || "original");
  const liveStudies = /^\/api\/assemblies\/[^/]+\/page-metadata$/.test(url.pathname);
  const experimentalBatterConfig = /^\/api\/batter\/GCF_\d+\.\d+\/config$/.test(url.pathname);
  const collectionApi = !directory && /^\/api\/collections(?:\/(gtdb|experimental|gem)(?:\/[A-Za-z0-9_.-]+(?:\/(config|taxonomy))?)?)?$/.test(url.pathname);
  const extensionMetadata = /^\/api\/experimental-v05\/assemblies(?:\/[^/]+(?:\/config)?)?$/.test(url.pathname);
  const ttl = extensionMetadata ? 60 : liveStudies || url.pathname === "/api/collections" || collectionDirectory?.[1] === "experimental" ? 60 : experimentalConfig || experimentalBatterConfig ? 300 : directory ? 604800 : collectionApi ? 300 : fixedMetadata ? (catalogue ? 604800 : 86400) : url.pathname === "/api/usage" ? 60
    : url.pathname === "/api/batter-catalogue" ? 300
    : /^\/api\/(stats|catalogue|sources|assemblies|endpoints)(\/[^/]+(\/jbrowse-config)?)?$/.test(url.pathname) ? 300 : 0;
  const cache = globalThis.caches?.default;
  if (!ttl || request.method !== "GET" || request.headers.has("range") || !cache) return load();
  const keyUrl = new URL(url);
  if (directory) {
    keyUrl.search = "";
    if (directoryVersion !== directoryParams.v) keyUrl.searchParams.set("__directory_version", directoryVersion);
    for (const [key, value] of Object.entries(directoryParams)) if (value) keyUrl.searchParams.set(key, String(value));
  }
  if (fixedMetadata) keyUrl.search = "";
  else if (!directory) {
    const parameters = publicCacheParameters(url);
    if (parameters) {
      keyUrl.search = "";
      for (const name of parameters) for (const value of url.searchParams.getAll(name)) keyUrl.searchParams.append(name, value);
      if (url.pathname === "/api/usage" && !keyUrl.searchParams.has("days")) keyUrl.searchParams.set("days", "30");
    }
  }
  keyUrl.searchParams.set("__bted_cache", collectionApi ? `collections-v5-signal-count:${env.BTED_COLLECTION_REVISION}:${BTED_PLUGIN_PATH}:${env.BTED_HF_LAYOUT ? `${env.BTED_HF_LAYOUT.repo || DEFAULT_PUBLIC_HF_REPO}@${env.BTED_HF_LAYOUT.revision || ""}` : ""}` : directory ? `directory:${env.BTED_COLLECTION_REVISION || ""}:${env.BTED_METADATA_REVISION || ""}:${env.BTED_ANNOTATION_REVISION || "original"}` : catalogue
    ? `catalogue-v1:${CURRENT_RELEASE_VERSION}:${env.BTED_METADATA_REVISION || "hf"}:${env.BTED_ANNOTATION_REVISION || "original"}`
    : `public-api-20261031-shared-experimental:${CURRENT_RELEASE_VERSION}:${env.BTED_METADATA_REVISION || "hf"}:${env.BTED_ANNOTATION_REVISION || "original"}:${env.BTED_RUNTIME_FIELDS || "legacy"}:${BTED_PLUGIN_PATH}:${env.BTED_COLLECTION_REVISION || ""}:${env.BTED_REFERENCE_PROJECTIONS || "off"}:${env.BTED_HF_LAYOUT ? `${env.BTED_HF_LAYOUT.repo || DEFAULT_PUBLIC_HF_REPO}@${env.BTED_HF_LAYOUT.revision || ""}` : ""}`);
  keyUrl.searchParams.sort();
  const key = new Request(keyUrl);
  const cacheControl = `public, max-age=${pinnedCatalogue ? 31536000 : Math.min(ttl, 60)}, s-maxage=${ttl}${pinnedCatalogue ? ", immutable" : ""}`;
  try {
    const hit = await cache.match(key);
    if (hit) {
      const headers = new Headers(hit.headers); headers.set("x-bted-cache", "HIT");
      headers.set("cache-control", cacheControl);
      return new Response(hit.body, { status: hit.status, headers });
    }
  } catch { /* Cache failures must not block the public API. */ }
  const response = await load();
  if (response.status !== 200 || !response.headers.get("content-type")?.startsWith("application/json")
      || /no-store|private/i.test(response.headers.get("cache-control") || "")) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", cacheControl);
  headers.set("x-bted-cache", "MISS");
  const cached = new Response(response.body, { status: response.status, headers });
  const task = cache.put(key, cached.clone()).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(task); else await task;
  return cached;
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(purgeUsage(env, controller.scheduledTime));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const blocked = blockAutomatedRequest(request, env);
    if (blocked) return blocked;
    try { return withRobotsHeader(url, await cachedPublicApi(request, ctx, () => routeRequest(request, env, ctx), env), env); }
    catch (error) {
      if (!isD1ReadLimitError(error)) throw error;
      return withRobotsHeader(url, json({error:"d1_read_limit_exceeded",message:"Database read allowance exhausted. Retry after the daily reset at 00:00 UTC."},
        503, {"cache-control":"no-store"}), env);
    }
  },
};

async function routeRequest(request, env, ctx) {
    const url = new URL(request.url);
    // Independent v0.5.0 extension: preserve frozen legacy release and in-flight GTDB.
    if (url.pathname.startsWith("/api/experimental-v05/") && env.BTED_EXPERIMENTAL_V05 === "on") return experimentalV05Api(request, env);
    if (env.BTED_D1_ONLY === "on" && !env.BTED_METADATA_REVISION &&
        (url.pathname === "/api/batter-catalogue" || url.pathname.startsWith("/api/batter/"))) {
      return json({ error: "d1_metadata_not_configured" }, 503, { "cache-control": "no-store" });
    }
    if (!["GET", "HEAD"].includes(request.method)) return json({ error: "method_not_allowed" }, 405, { allow: "GET, HEAD" });
    if (env.BTED_CURATED_METADATA === "on" && ["/assets/experimental-metadata.tsv", "/assets/experimental-publications.tsv"].includes(url.pathname)) {
      const body = publicMetadataTsv(await curatedExport(env, url.pathname.slice(8)), env);
      return new Response(request.method === "HEAD" ? null : body, {headers: {
        "content-type": "text/tab-separated-values; charset=utf-8", "cache-control": "public, max-age=60"
      }});
    }
    if (url.pathname.startsWith("/downloads/v0.2.0/")) return retiredReleaseResponse("v0.2.0");
    if (!url.pathname.startsWith("/api/")) {
      if (["/assets/genome-directory.json", "/assets/home.js", "/llms.txt", "/api-guide.md"].includes(url.pathname)) {
        return new Response("Retired asset", {
          status: 410,
          headers: { "cache-control": "public, max-age=3600", "x-robots-tag": "noindex, nofollow" },
        });
      }
      if (!url.pathname.startsWith("/jbrowse/")) {
        if (url.pathname.endsWith(".html") || (url.pathname.length > 1 && url.pathname.endsWith("/"))) {
          return new Response("Not found", { status: 404 });
        }
        if (/^\/(?:genomes|methodology|about|sources|catalog|browser|accession-range-demo|assemblies|records)(?:\/|$)/.test(url.pathname)) {
          return new Response("Not found", { status: 404 });
        }
      }
      if (url.pathname === DATA_RELEASE_MANIFEST_PATH && env.BTED_D1_ONLY === "on") {
        try {
          const { releaseVersion, assets } = await fixedDataReleaseManifest(env, request);
          return json({ releaseVersion, assets }, 200, { "cache-control": "public, max-age=60", "x-bted-metadata-source": "d1" });
        }
        catch (error) { return dataReleaseErrorResponse(error); }
      }
      const experimentalConfig = /^\/jbrowse\/assemblies\/(GCF_\d+\.\d+)\.config\.json$/.exec(url.pathname);
      if (experimentalConfig) return experimentalBrowserConfig(request, env, experimentalConfig[1]);
      let assetRequest = request;
      const collectionPage = /^\/(gtdb|gem|experimental)\/([A-Za-z0-9_.-]+)$/.exec(url.pathname);
      if (collectionPage) {
        const [, collection, rawId] = collectionPage;
        if (rawId === "genome") return new Response("Not found", { status: 404 });
        try {
          const lookupId = collection === "gem" ? await resolveGemOtu(request, env, rawId) : rawId;
          if (!lookupId) return new Response("Genome not found in this collection.", { status: 404 });
          const release = await collectionRelease(env, collection, request, ctx);
          const visible = collection === "experimental" && env.BTED_REFERENCE_PROJECTIONS === "on"
            ? " AND NOT EXISTS (SELECT 1 FROM bted_reference_projections WHERE active=1 AND source_accession=genome_id)" : "";
          const exists = release && await env.BTED_DB.prepare("SELECT genome_id FROM hf_directory_genomes WHERE version=? AND genome_id=?" + visible).bind(JSON.parse(release.summary_json).storage_version || release.version, lookupId).first();
          if (!exists) return new Response("Genome not found in this collection.", { status: 404 });
          const target = new URL(request.url); target.pathname = `/${collection}/genome`;
          assetRequest = new Request(target, request);
        } catch (error) {
          if (isD1ReadLimitError(error)) throw error;
          return new Response("Collection temporarily unavailable.", { status: 503 });
        }
      }
      const response = await staticAsset(assetRequest, env);
      if (env.BTED_ANALYTICS === "on" && env.BTED_DB && ctx && countableUsage(request, response)) {
        ctx.waitUntil(recordUsage(request, env).catch(() => console.error("BTED usage write failed")));
      }
      return response;
    }
    if (url.pathname === "/api/usage") return usageReport(env, url);
    if (url.pathname === "/api/collections") return collectionSummary(env, request, ctx);
    const collectionDirectory = /^\/api\/collections\/(gtdb|experimental|gem)\/directory$/.exec(url.pathname);
    if (collectionDirectory) return genomeDirectory(request, env, ctx, collectionDirectory[1]);
    const collectionGenomeMatch = /^\/api\/collections\/(gtdb|experimental|gem)\/([^/]+)(?:\/(config|files|taxonomy)(?:\/([^/]+))?)?$/.exec(url.pathname);
    if (collectionGenomeMatch) return collectionGenome(request, env, collectionGenomeMatch[1], collectionGenomeMatch[2], collectionGenomeMatch[3], collectionGenomeMatch[4]);
    if (url.pathname === "/api/batter-catalogue") return batterCatalogueResponse(request, env);
    const batterMatch = url.pathname.match(/^\/api\/batter\/([^/]+)(?:\/(config|files)(?:\/([^/]+))?)?$/);
    if (batterMatch) return batterApi(request, env, batterMatch);
    if (isRetiredLegacyApi(url.pathname)) return json({ error: "endpoint_retired" }, 410, { "cache-control": "no-store" });
    const requestedRelease = url.searchParams.get("release_version");
    if (requestedRelease === "v0.2.0") {
      return retiredReleaseResponse(requestedRelease);
    }
    if (requestedRelease && requestedRelease !== CURRENT_RELEASE_VERSION) {
      return json({ error: "release_not_found", release_version: requestedRelease }, 404);
    }
    const selected = await withRelease(env, url);
    if (url.pathname === "/api/health") {
      if (!selected) return json({status:"error",error:"release_not_loaded"},503);
      const releaseInfo = releasePayload(selected.release);
      if (env.BTED_HF_LAYOUT?.revision) releaseInfo.status = "published";
      const payload={status:"ok",deployment:"cloudflare-worker-d1",release:releaseInfo};
      if (env.BTED_EXPERIMENTAL_V05 === "on") {
        const collection=await collectionRelease(env,"experimental",request,ctx);
        const summary=JSON.parse(collection.summary_json);
        payload.experimental_release={
          release_version:summary.scientific_release,
          hf_revision:env.BTED_HF_LAYOUT?.revision || summary.experimental_extension_revision,
          ...(env.BTED_HF_LAYOUT?.repo ? { hf_repo: env.BTED_HF_LAYOUT.repo } : {}),
        };
      }
      return json(payload);
    }
    if (!selected) return json({ error: "release_not_found" }, 404);
    const pageMetadataMatch = url.pathname.match(/^\/api\/assemblies\/(GCF_\d+\.\d+)\/(page-metadata|metadata\.tsv)$/);
    if (pageMetadataMatch) {
      try {
        const data = await experimentalPageMetadata(env, selected.release, pageMetadataMatch[1], request);
        if (!data) return json({ error: "assembly_not_found" }, 404);
        const metadataFile = data.downloads.find(file => file.path === `${pageMetadataMatch[1]}/metadata.tsv`);
        if (metadataFile) metadataFile.bytes = new TextEncoder().encode(experimentalMetadataTsv(data)).length;
        return pageMetadataMatch[2] === "page-metadata"
          ? json(data, 200, { "x-bted-metadata-source": "d1" })
          : new Response(request.method === "HEAD" ? null : experimentalMetadataTsv(data), { headers: {
            "content-type": "text/tab-separated-values; charset=utf-8",
            "content-disposition": `attachment; filename="BTED-Experimental-${pageMetadataMatch[1]}-metadata.tsv"`,
            "cache-control": "no-store",
            "x-bted-metadata-source": "d1" } });
      } catch (error) {
        console.error("Experimental metadata query failed", error.message);
        return json({ error: "experimental_metadata_unavailable" }, 503, { "cache-control": "no-store" });
      }
    }
    if (url.pathname === "/api/stats") return stats(env, selected.release, request);
    if (url.pathname === "/api/catalogue") return catalogue(env, selected.release, url, request);
    if (url.pathname === "/api/sources") return sourcesList(request, env, selected.release, url);
    if (url.pathname === "/api/assemblies") return assembliesList(env, selected.release, url);
    if (url.pathname === "/api/endpoints") return endpointsList(env, selected.release, url);
    const assetPrefix = url.pathname.startsWith("/api/assets/") ? "/api/assets/" : url.pathname.startsWith("/api/remote-data/") ? "/api/remote-data/" : null;
    if (assetPrefix) {
      const assetKey = decodePath(url.pathname.slice(assetPrefix.length));
      return assetKey ? proxyAsset(request, env, selected.release, assetKey) : json({ error: "invalid_asset_key" }, 400);
    }
    const assemblyMatch = url.pathname.match(/^\/api\/assemblies\/([^/]+)(?:\/jbrowse-config)?$/);
    if (assemblyMatch) {
      const accession = decodePath(assemblyMatch[1]);
      if (!accession) return json({ error: "invalid_assembly_accession" }, 400);
      if (url.pathname.endsWith("/jbrowse-config")) return jbrowseConfig(request, env, selected.release, accession, url.searchParams.get("source_id"));
      const payload = await assemblyPayload(request, env, selected.release, accession);
      if (payload instanceof Response) return payload;
      return payload ? json(payload) : json({ error: "assembly_not_found", accession }, 404);
    }
    const sourceMatch = url.pathname.match(/^\/api\/sources\/([^/]+)$/);
    if (sourceMatch) {
      const sourceId = decodePath(sourceMatch[1]);
      const payload = sourceId ? await sourcePayload(request, env, selected.release, sourceId) : null;
      if (payload instanceof Response) return payload;
      return payload ? json(payload) : json({ error: "source_not_found", source_id: sourceId }, 404);
    }
    const endpointMatch = url.pathname.match(/^\/api\/endpoints\/([^/]+)$/);
    if (endpointMatch) {
      const endId = decodePath(endpointMatch[1]);
      return endId ? endpointDetail(env, selected.release, endId) : json({ error: "invalid_endpoint_id" }, 400);
    }
    return json({ error: "not_found" }, 404);
}
