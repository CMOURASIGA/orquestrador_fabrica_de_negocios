const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const root=path.resolve(__dirname,'..'), runtime=path.resolve(process.env.FDN_RUNTIME_CACHE||path.join(root,'dist/runtime/pyodide'));
const {loadPyodide}=require(path.join(runtime,'pyodide.js'));
(async()=>{
 const py=await loadPyodide({indexURL:runtime+'/'});
 await py.loadPackage(['sqlite3','ssl','hashlib','lzma']);
 py.FS.mkdirTree('/fdn-engine');
 for(const f of JSON.parse(fs.readFileSync(path.join(root,'engine/manifest.json'),'utf8')))py.FS.writeFile('/fdn-engine/'+f,fs.readFileSync(path.join(root,'engine',f)));
 const snapshots=[];let calls=0;
 py.globals.set('testPersist',x=>snapshots.push(x));
 py.globals.set('testTransport',(body,key,timeout)=>{
   assert.equal(key,'sk-fixture-not-real');assert.ok(timeout>0);calls++;
   assert.ok(snapshots.length>1);assert.ok(!snapshots.at(-1).includes(key));
   const req=JSON.parse(body);assert.equal(req.store,false);
   return JSON.stringify({result:{status:'completed',model:'gpt-6.1-terra',id:'mock',usage:{input_tokens:10,output_tokens:5},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({resposta:'Orientação de teste. Resposta consultiva fictícia, sem aprovação.',projeto:{nome:'',objetivo:''}})}]}]}});
 });
 py.runPython("import sys;sys.path.insert(0,'/fdn-engine');import browser_runtime as fdn; fdn.persist_callback=testPersist;fdn.transport_callback=testTransport;fdn.init()");
 const call=(op,body={},admin=false)=>{py.globals.set('req',JSON.stringify(body));py.globals.set('op',op);py.globals.set('admin',admin);return JSON.parse(py.runPython('fdn.call(op,req,admin)'))};
 assert.equal(call('agent_profiles').length,13);
 assert.deepEqual(call('projects'),[]);
 const project=call('new',{title:'Projeto fictício',objective:'Melhorar atendimento',source:'Fonte fictícia'}).id;
 assert.equal(call('projects')[0].id,project);
 assert.throws(()=>call('provider_status'));
 assert.equal(call('provider_status',{},true).authorized,false);
 const cid=call('chat_new',{agent_profile:'story'}).id;
 assert.throws(()=>call('chat_send',{chat_id:cid,message:'Ajude a escrever uma história',authorize:true,model:'gpt-6.1-terra'}));
 assert.equal(calls,0);
 call('ui_provider_session',{operation:'configure',authorize:true,external_consent:true,api_key:'sk-fixture-not-real',budget_usd:'5'});
 const job=call('chat_send',{chat_id:cid,message:'Ajude a estruturar uma apresentação fictícia.',authorize:true,model:'gpt-6.1-terra'}).job;
 assert.equal(call('job',{job}).state,'executando');
 const jobs=JSON.parse(py.runPython('fdn.run_pending()'));
 assert.equal(jobs[job].state,'concluida',jobs[job].error);assert.equal(calls,1);
 assert.equal(call('chat_detail',{chat_id:cid}).messages.length,2);
 assert.ok(call('provider_status',{},true).completed_calls===1);
 assert.ok(!snapshots.at(-1).includes('sk-fixture-not-real'));
 py.runPython(`
import processos
def graph(kind):
    n=lambda i,t:dict(id=i,type=t,name=i,role='Equipe',evidence='Fonte')
    e=lambda a,b,l='':dict(**{'from':a,'to':b,'label':l})
    nodes=[n('S','start'),n('T','task'),n('E','end')]
    edges=[e('S','T'),e('T','E')]
    if kind==1:edges.append(e('E','T'))
    if kind==2:nodes.append(n('U','task'));edges.extend([e('T','U'),e('U','E')])
    if kind==3:nodes[1]['type']='decision';nodes.append(n('U','task'));edges.extend([e('T','U'),e('U','E')])
    if kind==4:
        nodes.extend([n('D','decision'),n('U','task')]);edges=[e('S','D'),e('D','T','sim'),e('D','E','não'),e('T','U'),e('U','T')]
    return dict(title='Teste',mode='AS IS',nodes=nodes,edges=edges)
processos.validate(graph(0))
for i in range(1,5):
    try:processos.validate(graph(i))
    except ValueError:pass
    else:raise AssertionError('Grafo inválido aceito: '+str(i))
`);
 // reload the stored image in the same runtime under a new database directory
 py.globals.set('saved',snapshots.at(-1));py.runPython("fdn.s.DB=fdn.Path('/fdn-reload/piloto.sqlite3');fdn.LEDGER=fdn.s.DB.parent/'openai-usage-rec03.jsonl';fdn.s.os.environ.pop('OPENAI_API_KEY',None);fdn.s.os.environ.pop('FDN_REC03_EXTERNAL_CONSENT',None);fdn.last_snapshot=None;fdn.init(saved)");
 assert.equal(call('projects')[0].id,project);assert.equal(call('chat_detail',{chat_id:cid}).messages.length,2);
 assert.equal(call('provider_status',{},true).authorized,false);assert.equal(call('provider_status',{},true).completed_calls,1);
 console.log('PASS: original engine in WebAssembly, 13 profiles, creation, consent, queue, simulated transport, persisted ledger, restore, and 4 BPMN negative tests.');
})().catch(e=>{console.error(e.message);process.exitCode=1});
