'use strict';
let py, runtime, ready = false;
const RUNTIME = '/runtime/pyodide/';
function persist(raw) {
  const flag = new Int32Array(new SharedArrayBuffer(4));
  postMessage({type:'persist',raw,flag:flag.buffer});
  if (Atomics.wait(flag,0,0,15000)==='timed-out' || Atomics.load(flag,0)!==1) throw Error('LocalStorage não confirmou a gravação');
}
function transport(body,key,timeout) {
  // The original Python adapter owns the schema, authorization, reservation and result.
  // A bounded synchronous XHR is allowed only here, in the dedicated worker.
  try {
    const xhr=new XMLHttpRequest();
    xhr.open('POST','https://api.openai.com/v1/responses',false);
    xhr.timeout=Math.max(1, Math.round(timeout*1000));
    xhr.setRequestHeader('Authorization','Bearer '+key);
    xhr.setRequestHeader('Content-Type','application/json');
    xhr.send(body);
    if(xhr.status!==200)return JSON.stringify({error:'http_'+xhr.status});
    if(xhr.responseText.length>8000000)return JSON.stringify({error:'resposta_excede_limite'});
    return JSON.stringify({result:JSON.parse(xhr.responseText)});
  } catch(e) {return JSON.stringify({error:e.name==='TimeoutError'?'prazo_chamada':'conexao_ou_resposta_invalida'});}
}
async function init(raw) {
  if(!self.crossOriginIsolated || typeof SharedArrayBuffer==='undefined')throw Error('Este navegador não permite o isolamento necessário para gravar a base com segurança.');
  importScripts(RUNTIME+'pyodide.js');
  py=await loadPyodide({indexURL:RUNTIME});
  await py.loadPackage(['sqlite3','ssl','hashlib','lzma']);
  const files=await (await fetch('/engine/manifest.json')).json();
  py.FS.mkdirTree('/fdn-engine');
  await Promise.all(files.map(async f=>{
    const r=await fetch('/engine/'+f);if(!r.ok)throw Error('Motor incompleto: '+f);
    py.FS.writeFile('/fdn-engine/'+f,await r.text());
  }));
  py.globals.set('fdn_persist',persist);
  py.globals.set('fdn_transport',transport);
  py.globals.set('fdn_progress',raw=>postMessage({type:'progress',value:JSON.parse(raw)}));
  py.globals.set('fdn_raw',raw||'');
  py.runPython("import sys; sys.path.insert(0,'/fdn-engine'); import browser_runtime as fdn; fdn.persist_callback=fdn_persist; fdn.transport_callback=fdn_transport; fdn.progress_callback=fdn_progress; fdn.init(fdn_raw)");
  runtime=py.globals.get('fdn');ready=true;
}
self.onmessage=async ({data:m})=>{
  try {
    if(m.type==='init'){await init(m.raw);postMessage({type:'ready'});return;}
    if(!ready)throw Error('Motor ainda não iniciado');
    if(m.type==='validate-backup'){postMessage({type:'result',id:m.id,value:JSON.parse(runtime.validate_backup(m.raw))});return;}
    if(m.type==='rpc'){
      const value=JSON.parse(runtime.call(m.path,JSON.stringify(m.body||{}),!!m.admin));
      postMessage({type:'result',id:m.id,value});
      if(value&&value.job&&m.path!=='job'){
        postMessage({type:'progress',value:{job:value.job,state:{state:'executando',created:new Date().toISOString()}}});
        setTimeout(()=>{try{const jobs=JSON.parse(runtime.run_pending()||'{}');postMessage({type:'jobs',jobs});}catch(e){postMessage({type:'fatal',error:String(e.message||e)});}},0);
      }
    }
  } catch(e) {
    const error=String(e.message||e).split('\n').filter(Boolean).at(-1)||'Falha no motor local';
    postMessage({type:m.type==='init'?'fatal':'result',id:m.id,error});
  }
};
