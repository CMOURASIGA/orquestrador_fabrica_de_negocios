/* Browser integration layer; original UI and engine stay authoritative. */
(() => {
  'use strict';
  const KEY='fdn-online-engine-v1', LEGACY='fdn-online-v1';
  let worker, seq=0, active=null, lastBackup='', stopped=false, admin=false;
  let resolveReady,rejectReady,ready=new Promise((res,rej)=>{resolveReady=res;rejectReady=rej});
  const jobs=new Map(), requests=new Map(), cache=new Map(), inflight=new Map();
  const readOps=new Set(['projects','chats','chat_detail','detail','ui_session','processing_status','chat_settings','models','agent_profiles','competencies','provider_status']);
  const notice=(message,error=false)=>{
    let e=document.getElementById('fdn-runtime-notice');
    if(!e){e=document.createElement('div');e.id='fdn-runtime-notice';e.setAttribute('role','status');Object.assign(e.style,{position:'fixed',zIndex:'10000',bottom:'12px',left:'50%',transform:'translateX(-50%)',maxWidth:'min(720px,92vw)',background:'#fff',color:'#12365a',border:'1px solid #a9bed4',padding:'12px 18px',borderRadius:'10px',boxShadow:'0 3px 15px #0002'});document.body.append(e);}
    e.textContent=message;if(error)e.style.borderColor='#b3261e';
  };
  const clearNotice=()=>document.getElementById('fdn-runtime-notice')?.remove();
  function fail(error) {
    stopped=true;worker?.terminate();
    rejectReady(Error(error));for(const r of requests.values())r.reject(Error(error));requests.clear();
    notice(error+' O último backup confirmado foi preservado. Recarregue para retomar.',true);
  }
  function launch(){
    stopCheck();
    worker=new Worker('/runtime/worker.js');
    worker.onmessage=({data:m})=>{
      if(m.type==='persist'){
        const flag=new Int32Array(m.flag);
        lastBackup=m.raw;
        try{localStorage.setItem(KEY,m.raw);Atomics.store(flag,0,1);}
        catch(e){Atomics.store(flag,0,-1);notice('Limite de armazenamento atingido. A gravação não foi confirmada.',true);const b=document.createElement('button');b.textContent='Exportar cópia de emergência';b.onclick=backup;document.getElementById('fdn-runtime-notice').append(b);}
        Atomics.notify(flag,0);return;
      }
      if(m.type==='ready'){resolveReady();clearNotice();return;}
      if(m.type==='fatal'){fail(m.error);return;}
      if(m.type==='progress'){jobs.set(m.value.job,m.value.state);active=m.value.job;return;}
      if(m.type==='jobs'){
        for(const [k,v] of Object.entries(m.jobs))jobs.set(k,v);active=null;cache.clear();return;
      }
      if(m.type==='result'){
        const r=requests.get(m.id);if(!r)return; requests.delete(m.id);
        if(m.error){r.reject(Error(m.error));return;}
        if(m.value?.job&&r.path!=='job'){active=m.value.job;jobs.set(active,{state:'executando',created:new Date().toISOString()});}
        if(readOps.has(r.path))cache.set(r.key,m.value);
        r.resolve(m.value);
      }
    };
    worker.onerror=()=>fail('Falha ao iniciar ou executar o motor da Fábrica.');
    worker.postMessage({type:'init',raw:localStorage.getItem(KEY)||''});
  }
  function stopCheck(){if(stopped)throw Error('Motor interrompido. Recarregue a página.');}
  async function start(){
    notice('Inicializando a Fábrica de Negócios no navegador...');
    if(!navigator.locks||!crossOriginIsolated||typeof SharedArrayBuffer==='undefined')return fail('O navegador não oferece o isolamento necessário para a base local.');
    // Never permit two tabs to overwrite each other's database snapshots.
    await navigator.locks.request(KEY,{ifAvailable:true},async lock=>{
      if(!lock){fail('A Fábrica já está aberta em outra aba deste navegador.');return;}
      try{launch();await new Promise(()=>{});}catch(e){fail(e.message);}
    });
  }
  async function call(path,body={}){
    await ready;stopCheck();
    if(path==='job'&&jobs.has(body.job))return jobs.get(body.job);
    if(['job_cancel','jev_cancel','lab_cancel'].includes(path)&&active){
      if(path==='job_cancel'&&body.job!==active)throw Error('Execução não está ativa.');
      // Interrupt the dedicated worker; do not falsely claim remote cancellation.
      if(!confirm('Interromper o processamento local? O provedor pode concluir e cobrar uma chamada já enviada. Reabra a sessão de IA após recarregar.'))throw Error('Cancelamento não confirmado.');
      fail('Processamento local interrompido. As reservas de consumo já confirmadas permanecem registradas.');return {requested:true};
    }
    const key=path+':'+JSON.stringify(body);
    if(active&&readOps.has(path)&&cache.has(key))return cache.get(key);
    if(active&&readOps.has(path)&&inflight.has(key))return inflight.get(key);
    if(active&&!readOps.has(path))throw Error('Aguarde a execução atual antes de alterar os dados.');
    const promise=new Promise((resolve,reject)=>{const id=++seq;requests.set(id,{resolve,reject,path,key});worker.postMessage({type:'rpc',id,path,body,admin});});
    if(readOps.has(path))inflight.set(key,promise);
    try{return await promise;}finally{inflight.delete(key);}
  }
  function download(name,data){
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500);
  }
  function backup(){
    const raw=lastBackup||localStorage.getItem(KEY);if(!raw)throw Error('Nenhuma base disponível.');
    download('fdn-backup-online.json',raw);
  }
  function oldBackup(){
    const raw=localStorage.getItem(LEGACY);if(!raw)throw Error('Não há dados da versão anterior.');
    download('fdn-backup-versao-anterior.json',raw);
  }
  async function restore(){
    await ready;stopCheck();
    if(active)throw Error('Aguarde a execução.');
    const input=document.createElement('input');input.type='file';input.accept='.json,application/json';
    input.onchange=async()=>{try{
      if(!input.files[0])return;
      const raw=await input.files[0].text();if(raw.length>5*1024*1024)throw Error('Backup muito grande.');
      const info=await new Promise((resolve,reject)=>{const id=++seq;requests.set(id,{resolve,reject,path:'validate-backup'});worker.postMessage({type:'validate-backup',id,raw});});
      if(active)throw Error('Aguarde a execução.');
      if(!confirm('Restaurar '+info.projects+' projeto(s) do backup? A base atual será exportada antes da substituição.'))return;
      backup();localStorage.setItem(KEY,raw);location.reload();
    }catch(e){alert(e.message)}};
    input.click();
  }
  function openAdmin(){admin=true;return true;}
  window.FDNBrowser={call,backup,restore,oldBackup,openAdmin,hasLegacy:()=>!!localStorage.getItem(LEGACY)};
  window.addEventListener('DOMContentLoaded',()=>start().catch(e=>fail(e.message)),{once:true});
})();
