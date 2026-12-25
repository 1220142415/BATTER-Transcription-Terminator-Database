import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import test from 'node:test';

const source=readFileSync(new URL('../jbrowse-plugin/src/plugin.js',import.meta.url),'utf8');
const plugin=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const pinned='https://huggingface.co/datasets/liurulong/terminator/resolve/'+'a'.repeat(40)+'/v0.5.0/';
const location={origin:'https://bted.test',href:'https://bted.test/jbrowse/index.html',search:''};

test('joint TPE calls use the same interval glyph without changing their source',()=>{
  for(const source of ['RNIE,batter','RNIE%2Cbatter']) {
    const feature={get:key=>({source,type:'predicted_terminator_region',prediction_method:'RNIE,batter'}[key])};
    assert.equal(plugin.isBtedScientificFeature(feature),true);
    assert.equal(feature.get('source'),source);
  }
  assert.equal(plugin.isBtedScientificFeature({get:key=>({source:'RNIE',type:'predicted_terminator_region'}[key])}),false);
});

test('Term-seq BTED and SEnd-seq R13 endpoints select the same flag glyph',()=>{
  for(const strand of ['+','-']) {
    let reference;
    for(const source of ['BTED','BATTER_S1_002','BTED_TERM_33460557','BTED_TERM_35357499',
      'R13_Ecoli_2019','N07_LAbrini_2026']) {
      const feature={get:key=>({source,type:'RNA_3prime_end',strand}[key])};
      assert.equal(plugin.isBtedScientificFeature(feature),true,`${source} ${strand}`);
      const paths=[],ctx={beginPath(){},moveTo(x,y){this.current=[x,y]},lineTo(x,y){paths.push([x,y])},
        closePath(){},fill(){},stroke(){}};
      plugin.drawBtedScientificFeature({ctx,feature,featureLayout:{x:10,y:0,width:1,height:14},reversed:false,canvasWidth:100});
      assert.equal(ctx.fillStyle,strand==='+'?'#0f766e':'#be123c');
      if(reference)assert.deepEqual(paths,reference,`${source} ${strand} matches the established flag geometry`);
      else reference=paths;
    }
  }
});

test('track download addresses include registered GTDB, experimental and recovered annotation layouts',()=>{
  globalThis.window={location};
  try {
    for(const path of ['GTDB-TES-predictions/genomes/0000/GCA_000173095.1/predictions/prediction.gff3.gz',
      'genomes/experimental-only/GCF_040166795.1/predictions/BATTER-TPE-20261104/prediction.bed',
      'genomes/experimental-only/GCF_040166795.1/studies/PMID_123/merged/endpoints.gff3',
      'genomes/batter-000/GCA_002697665.1/annotations/genes.gff3',
      'genomes/batter-000/GCF_000006605.1/annotations/genes.gff3.gz',
      'genomes/batter-000/GCA_002697665.1/annotations/recovered/genes.gff3']) {
      assert.equal(plugin.downloadUrl(pinned+path),pinned+path);
      assert.equal(plugin.downloadUrl((pinned+path).replace('a'.repeat(40),'main')),'');
    }
    assert.equal(plugin.downloadUrl('https://example.test/private'),'');
  } finally {delete globalThis.window;}
});

test('prediction menu downloads whole files; regional endpoint downloads decode BGZF through JBrowse',async()=>{
  const originalFetch=globalThis.fetch,originalDocument=globalThis.document,originalWindow=globalThis.window;
  let extend,dialog,lastBlob,closed=0,unzipCalls=0;
  const errors=[],calls=[];
  const gff='##gff-version 3\nref\tBTED\tRNA_3prime_end\t10\t10\t.\t+\t.\tID=keep\n';
  const outside='ref\tBTED\tRNA_3prime_end\t30\t30\t.\t+\t.\tID=outside\n';
  const bytes=Buffer.concat([gzipSync(gff),gzipSync(outside),gzipSync('')]);
  globalThis.fetch=async(url,init)=>{calls.push({url,init});return new Response(bytes);};
  globalThis.document={body:{append(){}},createElement:()=>({style:{},click(){},remove(){}})};
  globalThis.window={location,setTimeout(){},parent:{}};
  const create=URL.createObjectURL,revoke=URL.revokeObjectURL;
  URL.createObjectURL=blob=>{lastBlob=blob;return 'blob:test';};URL.revokeObjectURL=()=>{};
  const h=(tag,props,...children)=>({tag,props:props||{},children});
  const pm={jbrequire(name){
    if(name==='react')return {createElement:h,useState:value=>[value,next=>{if(typeof next==='string')errors.push(next);}]};
    if(name==='@jbrowse/core/configuration')return {readConfObject:x=>x,getConf:(x,key)=>x[key]};
    if(name==='@jbrowse/core/util')return {
      getContainingTrack:display=>display.track,
      getContainingView:()=>({displayedRegions:[{assemblyName:'test'}],width:10,roundedDynamicBlocks:[{refName:'ref',start:9,end:19}]}),
      getRpcSessionId:()=> 'test',
      getSession:()=>({rpcManager:{async call(id,method,{region}) {
        assert.equal(method,'CoreGetSequence');
        assert.deepEqual(region,{assemblyName:'test',refName:'ref',start:9,end:19});
        return 'ACGTACGTAA';
      }},queueDialog:factory=>{dialog=factory(()=>{closed++;});}}),
      fetchAndMaybeUnzipText:async handle=>{unzipCalls++;return gunzipSync(await handle.readFile()).toString();},
    };
    if(name==='@jbrowse/core/ui')return {Dialog(){}};
    if(name.endsWith('/FeatureRendererType'))return {default:class{}};
    throw Error(name);
  },jexl:{addFunction(){}},addAdapterType(){},addGlyphType(){},addRendererType(){},
  addToExtensionPoint(name,callback){if(name==='Core-extendPluggableElement')extend=callback;}};
  function menu(kind) {
    const display={track:{configuration:{metadata:{btedAbout:{kind}}},metadata:{btedDownloads:[{
      kind,label:kind,filename:kind==='sequence'?'test.fa.gz':'test.gff3.gz',url:'https://bted.test/api/registered.gff3.gz'}]}},
      activeFilters:()=>[],trackMenuItems:()=>[]};
    let views;
    extend({name:kind==='sequence'?'LinearReferenceSequenceDisplay':'LinearBasicDisplay',stateModel:{extend(fn){views=fn(display).views;return this;}}});
    return views.trackMenuItems();
  }
  function nodes(tree) {return [tree,...(tree?.children||[]).flat(Infinity).filter(x=>x&&typeof x==='object').flatMap(nodes)];}
  try {
    new plugin.default().install(pm);
    const prediction=menu('prediction').find(x=>x.label==='Download track data');
    assert(prediction,'Prediction tracks must expose their registered downloads');
    prediction.onClick();
    const whole=nodes(dialog[0](dialog[1])).find(n=>n.tag==='button'&&n.children.includes('Full file'));
    await whole.props.onClick();
    assert.equal(closed,1);assert.deepEqual(Buffer.from(await lastBlob.arrayBuffer()),bytes);
    menu('endpoint').find(x=>x.label==='Download track data').onClick();
    const visible=nodes(dialog[0](dialog[1])).find(n=>n.tag==='button'&&n.children.includes('Visible region'));
    await visible.props.onClick();
    assert.equal(closed,2,errors.join('; '));assert.equal(unzipCalls,1);
    const text=await lastBlob.text();assert.match(text,/ID=keep/);assert.doesNotMatch(text,/ID=outside/);
    for (const kind of ['sequence','reference']) {
      for (const action of ['Full file','Visible region']) {
        menu(kind).find(x=>x.label==='Download track data').onClick();
        const button=nodes(dialog[0](dialog[1])).find(n=>n.tag==='button'&&n.children.includes(action));
        assert.equal(button.props.disabled,false);
        await button.props.onClick();
        if (action==='Full file') assert.deepEqual(Buffer.from(await lastBlob.arrayBuffer()),bytes);
        else if (kind==='sequence') assert.equal(await lastBlob.text(),'>ref:10-19\nACGTACGTAA\n');
        else assert.equal(await lastBlob.text(),text);
      }
    }
    assert.equal(closed,6,errors.join('; '));
    assert(calls.every(call=>call.init.referrerPolicy==='no-referrer'));
  } finally {
    globalThis.fetch=originalFetch;globalThis.document=originalDocument;globalThis.window=originalWindow;
    URL.createObjectURL=create;URL.revokeObjectURL=revoke;
  }
});
