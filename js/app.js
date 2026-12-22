/* Fábrica de Negócios — versão online (localStorage + chave de IA só na sessão).
   Hierarquia aprovada: orquestrador é a tela principal; tudo nasce na conversa.
   Início = alertas. Clientes = consulta automática. Projetos em cards.
   Conversas isoladas por projeto/etapa avulsa. Whitelabel da empresa usuária. */
(function () {
  'use strict';
  var C = window.FDNCore;
  var LS_KEY = 'fdn-online-v1';
  var apiKey = '', aiAuthorized = false, sessionBudget = 0, sessionSpent = 0; // só em memória: nunca salva, nunca hardcoded

  var DEFAULT_BRAND = { name: 'Consult Services Tecnologia', sub: 'Fábrica de Negócios', logo: 'logo-consult.png', c1: '#032953', c2: '#5B90C6', c3: '#7CA9D3' };
  var state = load() || { clients: [], projects: [], conversations: [], brand: Object.assign({}, DEFAULT_BRAND), model: 'gpt-6.1-terra', usage: [], seeded: false };
  var view = { name: 'orchestrator' }; // orchestrator|home|clients|projects|project|newproject|agents|settings
  var orch = { convId: null, mode: null, flow: null };
  var busy = false, activeRun = false, activeModeler = null, navOpen = false;
  state.projects.forEach(function(p){p.stages.forEach(function(s){if(s.state==='executando')s.state=s.doc?'entregue':'pendente';});});
  function pStage(p,n){return C.projectStage(p,n)}

  function load() { try { return JSON.parse(localStorage.getItem(LS_KEY)); } catch (e) { return null; } }
  function save() { try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { alert('localStorage cheio ou indisponível: ' + e.message); } }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmtDate(ts) { return ts ? new Date(ts).toLocaleDateString('pt-BR') : '—'; }
  function clientById(id) { return state.clients.filter(function (c) { return c.id === id; })[0]; }
  function projectById(id) { return state.projects.filter(function (p) { return p.id === id; })[0]; }
  function convById(id) { return state.conversations.filter(function (c) { return c.id === id; })[0]; }

  function seed() {
    if (state.seeded) return; state.seeded = true;
    var cli = { id: C.uid('cli'), name: 'ServiceMax Assistência Técnica Ltda.', segment: 'Assistência técnica', createdAt: Date.now(), source: 'exemplo' };
    var proj = newProject(cli.id, 'ServiceMax 360', 'Compreender e diagnosticar a operação de atendimento, modelar processos atual e futuro, definir responsabilidades e indicadores e avaliar alternativas e um MVP navegável para a diretoria.', 'fabrica');
    proj.example = true;
    state.clients.push(cli); state.projects.push(proj); save();
  }
  function newProject(clientId, name, objective, kind, stageN) {
    return { id: C.uid('prj'), clientId: clientId, name: name, objective: objective || '', kind: kind || 'fabrica', workflowVersion:2, createdAt: Date.now(), updatedAt: Date.now(), status: 'em_andamento', priority: 'normal',
      stages: C.STAGES.map(function (s) { return { n: s.n, state: (kind === 'etapa' && s.n !== stageN) ? 'fora_do_escopo' : 'pendente', doc: null, history: [] }; }),
      processes: {} };
  }
  function acceptedCount(p) { return p.stages.filter(function (s) { return s.state === 'aceita'; }).length; }
  function scopeCount(p) { return p.stages.filter(function (s) { return s.state !== 'fora_do_escopo'; }).length; }
  function pendingStage(p) { return p.stages.filter(function (s) { return s.state === 'entregue'; })[0] || null; }
  function nextStage(p) { return p.stages.filter(function (s) { return s.state === 'pendente'; })[0] || null; }

  /* ---------------- IA (OpenAI Responses API, chave da sessão) ---------------- */
  function recordUsage(kind, usage) {
    if (!usage) return;
    sessionSpent += ((usage.input_tokens||0)*1+(usage.output_tokens||0)*5)/1000000;
    state.usage.push({ at: Date.now(), kind: kind, input: usage.input_tokens || 0, output: usage.output_tokens || 0 });
    save();
  }
  function aiCall(system, user, schema, kind) {
    if (!aiAuthorized || !apiKey) return Promise.reject(new Error('Informe sua chave de IA em Configurações (fica só nesta sessão).'));
    if(sessionBudget>0 && sessionSpent>=sessionBudget)return Promise.reject(new Error('Limite estimado da sessão atingido. Ajuste em Configurações.'));
    var body = { model: state.model, store: false, input: [{ role: 'system', content: system }, { role: 'user', content: user }] };
    if (schema) body.text = { format: { type: 'json_schema', name: 'fdn', strict: true, schema: schema } };
    return fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status)); return j; }); })
      .then(function (j) {
        recordUsage(kind || 'conversa', j.usage);
        var text = j.output_text || (j.output || []).map(function (o) { return (o.content || []).map(function (c) { return c.text || ''; }).join(''); }).join('');
        if (!text) throw new Error('Resposta vazia da IA.');
        return schema ? JSON.parse(text) : text;
      });
  }
  var GRAPH_SCHEMA = { type: 'object', additionalProperties: false, properties: {
    title: { type: 'string' }, mode: { type: 'string', enum: ['AS IS', 'TO BE'] },
    nodes: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { id: { type: 'string' }, type: { type: 'string', enum: ['start', 'task', 'decision', 'end'] }, name: { type: 'string' }, role: { type: 'string' }, evidence: { type: 'string' } }, required: ['id', 'type', 'name', 'role', 'evidence'] } },
    edges: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to', 'label'] } } },
    required: ['title', 'mode', 'nodes', 'edges'] };
  var DOC_SCHEMA = { type: 'object', additionalProperties: false, properties: { body: { type: 'string' } }, required: ['body'] };
  var DOC_GRAPH_SCHEMA = { type: 'object', additionalProperties: false, properties: { body: { type: 'string' }, graph: GRAPH_SCHEMA }, required: ['body', 'graph'] };
  var JEV_SCHEMA = { type: 'object', additionalProperties: false, properties: {
    criterios: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { criterio: { type: 'string' }, estado: { type: 'string', enum: ['atendido', 'observacao', 'falha'] }, detalhe: { type: 'string' } }, required: ['criterio', 'estado', 'detalhe'] } },
    parecer: { type: 'string' } }, required: ['criterios', 'parecer'] };

  function projectContext(p) {
    var cli = clientById(p.clientId);
    var parts = ['Cliente: ' + (cli ? cli.name : '—'), 'Projeto: ' + p.name, 'Objetivo: ' + p.objective];
    p.stages.forEach(function (s) {
      if (s.state === 'aceita' && s.doc) parts.push('\n--- Etapa ' + s.n + ' ACEITA (' + pStage(p,s.n).title + ') ---\n' + s.doc.body.slice(0, 6000));
    });
    if (p.processes['TO BE']) parts.push('TO BE proposto (JSON): '+JSON.stringify(p.processes['TO BE'].graph));
    if (p.processes['AS IS']) parts.push('\nAS IS validado (JSON): ' + JSON.stringify(p.processes['AS IS'].graph));
    return parts.join('\n');
  }

  /* Executa uma etapa: especialista → validação local → JEV → aguarda aceite humano.
     Etapa 6/3 (processo): grafo normalizado + validação estrutural + laço de reparo. */
  var MATRIX_SCHEMA={type:'object',additionalProperties:false,properties:{linhas:{type:'array',items:{type:'object',additionalProperties:false,properties:{id:{type:'string'},R:{type:'string'},A:{type:'string'},C:{type:'array',items:{type:'string'}},I:{type:'array',items:{type:'string'}},controle:{type:'string'},responsavel_controle:{type:'string'},evidencia_esperada:{type:'string'},criterio:{type:'string'},escalonamento:{type:'string'}},required:['id','R','A','C','I','controle','responsavel_controle','evidencia_esperada','criterio','escalonamento']}}},required:['linhas']};
  function dependenciesReady(p,n){return p.kind==='etapa'||p.stages.slice(0,n-1).every(s=>s.state==='aceita'||s.state==='fora_do_escopo');}
  function saveVersion(p,slot,stage,body,graph,matrix,sourceGraph){
    var old=slot.doc;if(old)slot.history.push(old);
    slot.doc={version:old?old.version+1:1,body:body,graph:graph||null,matrix:matrix||null,sourceGraph:sourceGraph||null,checks:C.validateDocument(stage,{body:body}),jev:null,createdAt:Date.now(),agent:stage.agent};
    slot.state='entregue';p.updatedAt=Date.now();
  }
  function runStage(p,n){
    var stage=pStage(p,n),slot=p.stages[n-1];if(activeRun||!dependenciesReady(p,n)||slot.state==='fora_do_escopo')return;
    if(stage.manual&&p.workflowVersion===2){var proc=p.processes[stage.manual];if(!proc||C.validateGraph(proc.graph,stage.manual,stage.manual==='TO BE'&&p.processes['AS IS']?p.processes['AS IS'].graph:null).length){alert('É necessário um fluxo estruturalmente válido.');return;}var note=prompt('Registre a validação humana do '+stage.manual+', evidências, confirmações e pendências.');if(!note||!note.trim())return;saveVersion(p,slot,stage,stage.sections.map(x=>'## '+x+'\n'+note).join('\n\n'),null,null,C.graphSignature(proc.graph));slot.doc.checks=[{label:'Registro humano',state:'atendido',detail:note}];save();render();return;}
    if(!apiKey||!aiAuthorized){alert('Autorize a sessão de IA em Configurações.');return;}
    if(!confirm('Autoriza executar o especialista com processamento externo pago?'))return;
    var oldState=slot.state;activeRun=true;slot.state='executando';save();render();
    var isGov=p.workflowVersion===2&&p.kind!=='etapa'&&stage.key==='governance',proc=p.processes['TO BE'];
    var schema=stage.process?DOC_GRAPH_SCHEMA:DOC_SCHEMA,base=stage.process==='TO BE'&&p.processes['AS IS']?p.processes['AS IS'].graph:null;
    function produce(feedback){
      if(isGov){if(!proc||p.stages[5].state!=='aceita')return Promise.reject(new Error('Aceite a proposta TO BE antes da governança.'));
        return aiCall('Especialista em Governança. Proponha RACI, controles, evidências, critérios e escalonamento para cada atividade/decisão do TO BE. Use somente papéis permitidos, sem inventar. A definir quando desconhecido. C/I não podem duplicar R/A. '+(feedback||''),projectContext(p)+'\nPapéis permitidos: '+JSON.stringify(C.governanceRoles(proc.graph))+'\nNós: '+JSON.stringify(C.governanceNodes(proc.graph)),MATRIX_SCHEMA,'governanca').then(out=>{var errs=C.validateGovernance(proc.graph,out.linhas);return errs.length?{retry:errs.join('; ')}:{body:C.governanceMarkdown(proc.graph,out.linhas),matrix:out.linhas,sourceGraph:C.graphSignature(proc.graph)};});
      }
      return aiCall(C.stagePrompt(stage),projectContext(p)+(feedback?'\nCorrija: '+feedback:''),schema,'etapa').then(out=>{var graph=null,errs=[];if(stage.process){try{graph=C.normalizeGraph(out.graph,stage.process);errs=C.validateGraph(graph,stage.process,base);}catch(e){errs=[e.message];}}return errs.length?{retry:errs.join('; ')}:{body:out.body,graph:graph};});
    }
    return produce().then(r=>r.retry?produce(r.retry):r).then(r=>r.retry?produce(r.retry):r).then(r=>{
      if(r.retry)throw Error(r.retry);if(r.sourceGraph&&r.sourceGraph!==C.graphSignature(p.processes['TO BE'].graph))throw Error('O TO BE mudou durante a execução.');
      saveVersion(p,slot,stage,r.body,r.graph,r.matrix,r.sourceGraph);
      if(r.graph){var previous=p.processes[stage.process];p.processes[stage.process]={graph:r.graph,validated:false,at:Date.now(),version:(previous?.version||0)+1,history:previous?[...(previous.history||[]),{graph:previous.graph,validated:previous.validated,at:previous.at,version:previous.version||1,bpmnXml:previous.bpmnXml}]:[]};}
    }).catch(e=>{slot.state=oldState;alert('Etapa não executada: '+e.message);}).finally(()=>{activeRun=false;save();render();});
  }
  function runJev(p,slot,stage){
    if(activeRun||!slot.doc||!apiKey||!aiAuthorized){alert('Autorize a sessão de IA em Configurações.');return;}
    if(stage.key==='governance'&&p.workflowVersion===2&&p.kind!=='etapa'&&!C.governanceReady(p,slot)){alert('Prepare a matriz para o TO BE vigente antes do JEV.');return;}
    var doc=slot.doc,audit=slot.state==='aceita';
    if(!confirm((audit?'Executar auditoria posterior ao aceite? ':'Avaliar este entregável com JEV? ')+'Processamento externo pago.'))return;
    activeRun=true;render();
    return aiCall(C.jevPrompt(stage),'Fontes:\n'+projectContext(p)+'\nDocumento a avaliar:\n'+doc.body,JEV_SCHEMA,'jev').then(j=>{
      if(j.criterios.length!==stage.criteria.length||stage.criteria.some(c=>j.criterios.filter(k=>C.norm(k.criterio)===C.norm(c)).length!==1))throw Error('O JEV não retornou todos os critérios; nenhuma avaliação foi registrada.');
      if(doc.jev)(doc.reviewHistory||(doc.reviewHistory=[])).push(doc.jev);
      doc.jev={fonte:'ia',criterios:j.criterios,parecer:j.parecer,atencao:j.criterios.filter(c=>c.estado!=='atendido').length,auditAfterAcceptance:audit,at:Date.now(),version:doc.version};
      view.dtab='qual';
    }).catch(e=>alert('JEV não concluído: '+e.message)).finally(()=>{activeRun=false;save();render();});
  }

  /* ---------------- renderização ---------------- */
  var app = document.getElementById('app');
  function applyBrand() {
    var b = state.brand, r = document.documentElement.style;
    r.setProperty('--brand', b.c1); r.setProperty('--brand2', b.c2); r.setProperty('--brand3', b.c3);
    document.title = b.name + ' — Fábrica de Negócios';
  }
  function navBtn(name, label) { return '<button data-nav="' + name + '" class="' + (view.name === name || (name === 'projects' && view.name === 'project') ? 'active' : '') + '"><span>' + label + '</span></button>'; }
  function navHtml() {
    var pend = state.projects.filter(function (p) { return pendingStage(p); }).length;
    function item(name, label, count) { return '<button data-nav="' + name + '" class="' + (view.name === name || (name === 'projects' && view.name === 'project') ? 'active' : '') + '"><span>' + label + '</span>' + (count !== null ? '<span class="count">' + count + '</span>' : '') + '</button>'; }
    return '<nav class="nav"><div class="navsec">Tela principal</div>' + item('orchestrator', '💬 Orquestrador', null) + '<div class="navsec">Consulta e controle</div>' + item('home', 'Início · alertas', pend) + item('clients', 'Clientes', state.clients.length) + item('projects', 'Projetos', state.projects.length) + item('agents', 'Agentes', 12) + item('settings', 'Configurações', null) + '</nav>';
  }
  function render() {
    applyBrand();
    document.documentElement.classList.toggle('dark',state.theme==='dark');
    var b = state.brand;
    var html = '<header class="topbar"><button class="btn secondary" id="menuToggle" aria-label="Menu">☰</button><strong>Fábrica de Negócios</strong><span class="tool-space"></span><span class="small muted">Sessão · US$ '+sessionSpent.toFixed(4)+'</span><button class="btn secondary" id="themeToggle" aria-label="Alternar tema">'+(state.theme==='dark'?'☀':'☾')+'</button></header><div class="layout '+(navOpen?'nav-open':'')+'"><aside class="sidebar"><div class="brandbox">' +
      '<div class="logocard">' + (b.logo ? '<img src="' + esc(b.logo) + '" alt="Logo da empresa">' : '<span class="monogram">' + esc(b.name.slice(0,2).toUpperCase()) + '</span>') + '</div>' +
      '<div class="bname">' + esc(b.name) + '</div><div class="bsub"><b>Fábrica de Negócios</b> · consultoria assistida por IA</div></div>' +
      navHtml() +
      '<div class="credit">Produto Consult Services Tecnologia</div></aside><main class="main" id="main"></main></div>';
    app.innerHTML = html;
    app.querySelector('#menuToggle').onclick=()=>{navOpen=!navOpen;app.querySelector('.layout').classList.toggle('nav-open',navOpen)};app.querySelector('#themeToggle').onclick=()=>{state.theme=state.theme==='dark'?'light':'dark';save();render()};
    app.querySelectorAll('[data-nav]').forEach(function (el) { el.onclick = function () { navOpen=false;view = { name: el.dataset.nav }; render(); }; });
    ({ orchestrator: vOrchestrator, home: vHome, clients: vClients, projects: vProjects, project: vProject, newproject: vNewProject, agents: vAgents, settings: vSettings }[view.name] || vOrchestrator)(document.getElementById('main'));
  }
  function md(t) { // markdown mínimo e seguro
    var lines = esc(t).split('\n'), out = [], inList = false;
    lines.forEach(function (l) {
      if (/^##\s/.test(l)) { if (inList) { out.push('</ul>'); inList = false; } out.push('<h2>' + l.replace(/^##\s/, '') + '</h2>'); }
      else if (/^#\s/.test(l)) out.push('<h2>' + l.replace(/^#\s/, '') + '</h2>');
      else if (/^\s*[-*]\s/.test(l)) { if (!inList) { out.push('<ul>'); inList = true; } out.push('<li>' + l.replace(/^\s*[-*]\s/, '') + '</li>'); }
      else if (l.trim()) { if (inList) { out.push('</ul>'); inList = false; } out.push('<p>' + l + '</p>'); }
    });
    if (inList) out.push('</ul>');
    return out.join('').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }
  function download(name, content, type) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type: type || 'text/plain' })); a.download = name; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 500);
  }

  /* ---------- Orquestrador (tela principal) ---------- */
  function orchConv() {
    if (!orch.convId || !convById(orch.convId)) {
      var c = { id: C.uid('conv'), kind: 'orquestrador', title: 'Conversa com o orquestrador', createdAt: Date.now(), messages: [{ role: 'assistant', who: 'Orquestrador', text: 'Tudo começa aqui. Me diga o que chegou: um cliente novo para rodar a fábrica completa, um projeto novo ou só uma etapa — eu crio cliente e projeto a partir desta conversa e aciono os especialistas. Cada entrega passa pela validação JEV e pelo seu aceite.' }] };
      state.conversations.push(c); orch.convId = c.id; save();
    }
    return convById(orch.convId);
  }
  function startAgent(agent){var c={id:C.uid('conv'),kind:'agente',agent:agent,title:agent.agent+' · '+agent.role,createdAt:Date.now(),messages:[{role:'assistant',who:agent.agent,text:'Como posso ajudar com '+agent.deliverable+'? Descreva a necessidade. Esta conversa não cria projeto.'}]};state.conversations.push(c);orch.convId=c.id;orch.flow=null;save();view={name:'orchestrator'};render();}
  function agents(){return C.STAGES.filter(s=>!s.manual).concat([{agent:'Laura',role:'Storytelling',deliverable:'Narrativa executiva',scope:'Construir narrativa com base no contexto'},{agent:'Proposta comercial',role:'Proposta comercial',deliverable:'Proposta comercial',scope:'Estruturar proposta sem pressupor preço ou aceite'},{agent:'Status Report',role:'Status Report',deliverable:'Relatório de situação',scope:'Consolidar situação e evidências'},{agent:'JEV',role:'Orientação de qualidade',deliverable:'Orientação consultiva',scope:'Examinar criticamente conteúdo; sem aceite automático'}]);}
  function vOrchestrator(main) {
    var conv = orchConv();
    var pend = state.projects.map(function (p) { var s = pendingStage(p); return s ? { p: p, s: s } : null; }).filter(Boolean);
    main.innerHTML = '<h1>'+esc(conv.kind==='agente'?conv.title:'Orquestrador')+'</h1><p class="muted">Trabalhe com a Fábrica completa ou diretamente com um agente.</p>' +
      (pend.length ? '<div class="alert">⏳ ' + pend.map(function (x) { return 'Etapa ' + x.s.n + ' do projeto <b>' + esc(x.p.name) + '</b> aguarda seu aceite'; }).join(' · ') + '</div>' : '') +
      '<div class="quick">' +
      '<button class="primary" data-q="fabrica">Novo cliente · fábrica completa<small>As 12 etapas, da descoberta à entrega final</small></button>' +
      '<button data-q="projeto">Novo projeto<small>Para um cliente que já existe ou um novo</small></button>' +
      '<button data-q="etapa">Trabalhar com um agente<small>Conversa independente, sem criar projeto</small></button>' +
      '<button data-q="retomar">Retomar o que espera você<small>Pendências e aceites em aberto</small></button></div>' +
      '<div id="stagePicker"></div>' +
      '<div class="card chatwrap"><div class="msgs" id="msgs"></div>' +
      '<div class="composer"><textarea id="inp" placeholder="Fale com o orquestrador… Ex.: chegou um cliente novo, uma clínica com agenda no papel"></textarea><button class="btn" id="send">Enviar</button></div>' +
      '<div class="conversation-tools"><label for="convList">Conversas recentes</label><select id="convList">' + state.conversations.map(function (c) { return '<option value="' + c.id + '"' + (c.id === conv.id ? ' selected' : '') + '>' + esc(c.title) + ' · ' + fmtDate(c.createdAt) + '</option>'; }).join('') + '</select><button class="btn secondary" id="newConv">+ Nova conversa</button></div></div>';
    paintMsgs(conv);
    main.querySelector('#newConv').onclick=function(){orch.convId=null;orch.flow=null;render()};
    main.querySelectorAll('[data-q]').forEach(function (el) { el.onclick = function () { quick(el.dataset.q, main); }; });
    main.querySelector('#send').onclick = function () { sendOrch(main); };
    main.querySelector('#inp').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendOrch(main); } });
    main.querySelector('#convList').onchange = function (e) {
      var c = convById(e.target.value);if(!c)return;
      if (c.kind === 'projeto' || c.kind === 'etapa') { view = { name: 'project', id: c.projectId, tab: 'conversa', convId: c.id }; render(); }
      else { orch.convId = c.id; orch.flow = null; render(); }
    };
  }
  function paintMsgs(conv) {
    var box = document.getElementById('msgs'); if (!box) return;
    box.innerHTML = conv.messages.map(function (m) { return '<div class="msg ' + (m.role === 'user' ? 'user' : '') + '"><div class="who">' + esc(m.who || (m.role === 'user' ? 'Você' : 'Orquestrador')) + '</div>' + esc(m.text) + '</div>'; }).join('');
    box.scrollTop = box.scrollHeight;
  }
  function pushMsg(conv, role, text, who) { conv.messages.push({ role: role, text: text, who: who }); save(); if((view.name==='orchestrator'&&orch.convId===conv.id)||(view.name==='project'&&view.id===conv.projectId&&view.tab==='conversa'&&(!view.convId||view.convId===conv.id)))paintMsgs(conv); }
  function quick(kind, main) {
    var conv = orchConv();
    if(conv.kind==='agente'&&kind!=='etapa'){orch.convId=null;orch.flow=null;conv=orchConv();}
    if(kind==='etapa'){
      var list=agents(), el=document.createElement('dialog');el.className='agent-dialog';el.innerHTML='<h2>Trabalhar com um agente</h2><input type="search" placeholder="Buscar agente, AS IS, TO BE, Storytelling..." aria-label="Buscar agente"><div class="stagegrid">'+list.map((a,i)=>'<button class="stageopt" data-agent="'+i+'"><b>'+esc(a.agent)+' · '+esc(a.role)+'</b><br>'+esc(a.deliverable)+'</button>').join('')+'</div><button class="btn secondary" data-close>Cancelar</button>';
      document.body.append(el);el.showModal();el.querySelector('input').oninput=e=>el.querySelectorAll('[data-agent]').forEach(b=>b.hidden=!C.norm(b.textContent).includes(C.norm(e.target.value)));el.querySelectorAll('[data-agent]').forEach(b=>b.onclick=()=>{el.close();startAgent(list[+b.dataset.agent]);});el.querySelector('[data-close]').onclick=()=>el.close();el.onclose=()=>el.remove();return;
    }
    if (kind === 'retomar') {
      var pend = state.projects.map(function (p) { var s = pendingStage(p); return s ? '• Etapa ' + s.n + ' (' + pStage(p,s.n).title + ') do projeto ' + p.name + ' aguarda seu aceite.' : null; }).filter(Boolean);
      pushMsg(conv, 'user', 'Quero retomar o que espera por mim.');
      pushMsg(conv, 'assistant', pend.length ? pend.join('\n') + '\nAbra o projeto em Projetos para avaliar e aceitar.' : 'Nada aguardando seu aceite agora. Quer começar um cliente novo?');
      return;
    }
    orch.flow = { kind: kind, step: 'cliente' };
    pushMsg(conv, 'user', kind === 'fabrica' ? 'Chegou um cliente novo, quero a fábrica completa.' : 'Quero abrir um projeto novo.');
    pushMsg(conv, 'assistant', 'Perfeito. Qual é a empresa (cliente) e qual é a dor principal que chegou até você?');
  }
  function sendOrch(main) {
    var inp = main.querySelector('#inp'), text = inp.value.trim(); if (!text || busy) return;
    inp.value = ''; var conv = orchConv(); pushMsg(conv, 'user', text);
    if (orch.flow && orch.flow.step === 'cliente') {
      orch.flow.clientText = text; orch.flow.step = 'objetivo';
      pushMsg(conv, 'assistant', 'Anotado. E qual é o objetivo da entrega final para esse cliente? (o que precisa estar resolvido ao final)');
      return;
    }
    if (orch.flow && orch.flow.step === 'objetivo') {
      var f = orch.flow; orch.flow = null;
      var cli = state.clients.filter(function (c) { return C.norm(f.clientText).indexOf(C.norm(c.name)) >= 0; })[0];
      if (!cli) { cli = { id: C.uid('cli'), name: f.clientText.split(/[,.—-]/)[0].trim().slice(0, 80) || 'Cliente novo', segment: '', createdAt: Date.now(), source: 'orquestrador' }; state.clients.push(cli); }
      var proj = newProject(cli.id, cli.name, text, f.kind === 'etapa' ? 'etapa' : 'fabrica', f.stageN);
      state.projects.push(proj);
      var pc = { id: C.uid('conv'), kind: f.kind === 'etapa' ? 'etapa' : 'projeto', projectId: proj.id, stageN: f.stageN || null, title: (f.kind === 'etapa' ? 'Etapa ' + f.stageN + ' · ' : 'Projeto · ') + proj.name, createdAt: Date.now(), messages: [{ role: 'assistant', who: 'Orquestrador', text: 'Cliente e projeto criados a partir desta conversa. Contexto isolado: esta conversa só conhece este projeto.' }] };
      state.conversations.push(pc); save();
      pushMsg(conv, 'assistant', 'Criei o cliente ' + cli.name + ' e o projeto ' + proj.name + (f.kind === 'etapa' ? ' (etapa única ' + f.stageN + ')' : ' com as 12 etapas') + '. Abrindo o projeto para você executar a primeira etapa — lembre: cada entrega passa pela JEV e pelo seu aceite.');
      setTimeout(function () { view = { name: 'project', id: proj.id, tab: 'etapas' }; render(); }, 600);
      return;
    }
    busy = true;
    var hist = conv.messages.slice(-12).map(function (m) { return (m.role === 'user' ? 'Usuário: ' : 'Orquestrador: ') + m.text; }).join('\n');
    aiCall(conv.kind==='agente'?'Você é '+conv.agent.agent+', '+conv.agent.role+'. '+conv.agent.scope+'. Não invente fatos, use as fontes da conversa. Não crie projeto nem presuma aprovação.':C.ORCHESTRATOR_PROMPT, hist, null, conv.kind==='agente'?'agente':'orquestrador')
      .then(function (t) { pushMsg(conv, 'assistant', t, conv.agent?.agent); })
      .catch(function (e) { pushMsg(conv, 'assistant', 'Não consegui falar com a IA: ' + e.message + ' Você ainda pode usar os botões acima para criar cliente/projeto/etapa — a criação é local.'); })
      .then(function () { busy = false; });
  }

  /* ---------- Início (só alertas) ---------- */
  function vHome(main) {
    var alerts = [];
    state.projects.forEach(function (p) {
      var s = pendingStage(p); if (s) alerts.push({ warn: true, text: 'Etapa ' + s.n + ' (' + pStage(p,s.n).title + ') do projeto <b>' + esc(p.name) + '</b> aguarda seu aceite.', pid: p.id });
      var nx = nextStage(p); if (!s && nx && acceptedCount(p) > 0) alerts.push({ text: 'Projeto <b>' + esc(p.name) + '</b>: próxima etapa é a ' + nx.n + ' (' + pStage(p,nx.n).title + ').', pid: p.id });
    });
    if (!apiKey) alerts.push({ warn: true, text: 'Chave de IA não informada nesta sessão — configure em Configurações para executar etapas.' });
    main.innerHTML = '<h1>Início</h1><p class="muted">Só alertas e pendências. O trabalho começa na conversa com o orquestrador.</p>' +
      '<div class="kpis"><div class="kpi"><b>' + state.clients.length + '</b><span>clientes</span></div>' +
      '<div class="kpi"><b>' + state.projects.length + '</b><span>projetos</span></div>' +
      '<div class="kpi"><b>' + state.projects.reduce(function (a, p) { return a + (pendingStage(p) ? 1 : 0); }, 0) + '</b><span>aceites aguardando</span></div></div>' +
      (alerts.length ? alerts.map(function (a) { return '<div class="alert' + (a.warn ? '' : ' ok') + '">' + a.text + (a.pid ? ' <button class="btn secondary" data-open="' + a.pid + '">Abrir projeto</button>' : '') + '</div>'; }).join('') : '<div class="alert ok">Nenhuma pendência. Tudo em dia.</div>');
    main.querySelectorAll('[data-open]').forEach(function (el) { el.onclick = function () { view = { name: 'project', id: el.dataset.open, tab: 'etapas' }; render(); }; });
  }

  /* ---------- Clientes (consulta automática) ---------- */
  function vClients(main) {
    main.innerHTML = '<h1>Clientes</h1><p class="muted">Alimentados automaticamente pela conversa com o orquestrador. Aqui é consulta.</p>' +
      '<div class="toolbar"><input class="grow" id="q" placeholder="Buscar cliente…"><select id="f"><option value="">Todos</option><option value="ativo">Com projeto ativo</option><option value="sem">Sem projeto</option></select></div><div class="grid cards" id="list"></div>';
    var draw = function () {
      var q = C.norm(main.querySelector('#q').value), f = main.querySelector('#f').value;
      var list = state.clients.filter(function (c) {
        var ps = state.projects.filter(function (p) { return p.clientId === c.id; });
        if (q && C.norm(c.name + ' ' + (c.segment || '')).indexOf(q) < 0) return false;
        if (f === 'ativo' && !ps.length) return false; if (f === 'sem' && ps.length) return false;
        return true;
      });
      main.querySelector('#list').innerHTML = list.length ? list.map(function (c) {
        var ps = state.projects.filter(function (p) { return p.clientId === c.id; });
        var pend = ps.some(function (p) { return pendingStage(p); });
        return '<div class="card pcard agentcard"><div class="agenthead"><div class="avatar">' + esc(c.name.charAt(0)) + '</div><div class="seals">' + (pend ? '<span class="chip warn">Aceite pendente</span>' : '<span class="chip ok">Em dia</span>') + '<span class="chip">' + ps.length + ' projeto(s)</span></div>' +
          '<h3>' + esc(c.name) + '</h3><div class="muted small">' + esc(c.segment || 'Segmento não informado') + '<br>Desde ' + fmtDate(c.createdAt) + ' · origem: ' + esc(c.source || 'orquestrador') + '</div>' +
          '<div class="foot"><span class="chip brand">' + esc(c.name.split(' ')[0].toUpperCase().slice(0, 4)) + '</span>' +
          (ps.length ? '<button class="btn secondary" data-open="' + ps[0].id + '">Abrir projeto</button>' : '') + '</div></div>';
      }).join('') : '<p class="muted">Nenhum cliente encontrado. Clientes nascem na conversa com o orquestrador.</p>';
      main.querySelectorAll('[data-open]').forEach(function (el) { el.onclick = function () { view = { name: 'project', id: el.dataset.open, tab: 'etapas' }; render(); }; });
    };
    main.querySelector('#q').oninput = draw; main.querySelector('#f').onchange = draw; draw();
  }

  /* ---------- Projetos (cards) ---------- */
  function projectCard(p) {
    var cli = clientById(p.clientId), s = pendingStage(p), done = acceptedCount(p), total = scopeCount(p);
    var pct = total ? Math.round(done / total * 100) : 0;
    return '<div class="card pcard agentcard"><div class="agenthead"><div class="avatar">' + esc(p.name.charAt(0)) + '</div><div class="seals">' +
      (s ? '<span class="chip warn">Etapa ' + s.n + ' aguarda aceite</span>' : '<span class="chip ok">Em andamento</span>') +
      '<span class="chip">' + (p.kind === 'etapa' ? 'Etapa única' : 'Fábrica completa') + '</span>' +
      '<span class="chip">Prioridade ' + esc(p.priority) + '</span></div>' +
      '<h3>' + esc(p.name) + '</h3><div class="muted small">' + esc(cli ? cli.name : '') + '<br>' + esc((p.objective || '').slice(0, 140)) + '</div>' +
      '<div class="progress"><i style="width:' + pct + '%"></i></div><div class="small muted">' + done + ' de ' + total + ' etapas aceitas · ' + pct + '%</div>' +
      '<div class="foot"><span class="small muted">Atualizado ' + fmtDate(p.updatedAt) + '</span><button class="btn" data-open="' + p.id + '">Abrir</button></div></div>';
  }
  function vProjects(main) {
    main.innerHTML = '<h1>Projetos</h1><div class="toolbar"><button class="btn green" id="new">+ Novo projeto</button>' +
      '<input class="grow" id="q" placeholder="Buscar projeto ou cliente…">' +
      '<select id="f"><option value="">Todos os status</option><option value="aceite">Aguardando aceite</option><option value="andamento">Em andamento</option><option value="fabrica">Fábrica completa</option><option value="etapa">Etapa única</option></select></div>' +
      '<div class="grid cards" id="list"></div>';
    var draw = function () {
      var q = C.norm(main.querySelector('#q').value), f = main.querySelector('#f').value;
      var list = state.projects.filter(function (p) {
        var cli = clientById(p.clientId);
        if (q && C.norm(p.name + ' ' + (cli ? cli.name : '')).indexOf(q) < 0) return false;
        if (f === 'aceite' && !pendingStage(p)) return false;
        if (f === 'andamento' && pendingStage(p)) return false;
        if ((f === 'fabrica' || f === 'etapa') && p.kind !== f) return false;
        return true;
      });
      main.querySelector('#list').innerHTML = list.length ? list.map(projectCard).join('') : '<p class="muted">Nenhum projeto. Comece pela conversa com o orquestrador.</p>';
      main.querySelectorAll('[data-open]').forEach(function (el) { el.onclick = function () { view = { name: 'project', id: el.dataset.open, tab: 'etapas' }; render(); }; });
    };
    main.querySelector('#new').onclick = function () { view = { name: 'newproject' }; render(); };
    main.querySelector('#q').oninput = draw; main.querySelector('#f').onchange = draw; draw();
  }
  function vNewProject(main) {
    main.innerHTML = '<h1>Novo projeto</h1><p class="muted">Tela só de criação. O caminho principal continua sendo a conversa com o orquestrador.</p>' +
      '<div class="card" style="max-width:640px"><label>Cliente (existente ou novo)</label><input id="cli" list="clis" placeholder="Nome da empresa"><datalist id="clis">' +
      state.clients.map(function (c) { return '<option value="' + esc(c.name) + '">'; }).join('') + '</datalist>' +
      '<label>Nome do projeto</label><input id="name" placeholder="Ex.: Clínica Vida Plena — agenda digital">' +
      '<label>Objetivo / dor principal</label><textarea id="obj" rows="4"></textarea>' +
      '<label>Tipo</label><select id="kind"><option value="fabrica">Fábrica completa (12 etapas)</option><option value="etapa">Etapa única</option></select>' +
      '<div id="stageWrap" style="display:none"><label>Etapa</label><select id="stage">' + C.STAGES.map(function (s) { return '<option value="' + s.n + '">Etapa ' + s.n + ' · ' + esc(s.title) + ' (' + esc(s.agent) + ')</option>'; }).join('') + '</select></div>' +
      '<div class="toolbar"><button class="btn green" id="create">Criar projeto</button><button class="btn secondary" id="cancel">Cancelar</button></div></div>';
    main.querySelector('#kind').onchange = function (e) { main.querySelector('#stageWrap').style.display = e.target.value === 'etapa' ? '' : 'none'; };
    main.querySelector('#cancel').onclick = function () { view = { name: 'projects' }; render(); };
    main.querySelector('#create').onclick = function () {
      var cliName = main.querySelector('#cli').value.trim(), name = main.querySelector('#name').value.trim();
      if (!cliName || !name) { alert('Informe cliente e nome do projeto.'); return; }
      var cli = state.clients.filter(function (c) { return C.norm(c.name) === C.norm(cliName); })[0];
      if (!cli) { cli = { id: C.uid('cli'), name: cliName, segment: '', createdAt: Date.now(), source: 'novo projeto' }; state.clients.push(cli); }
      var kind = main.querySelector('#kind').value;
      var p = newProject(cli.id, name, main.querySelector('#obj').value.trim(), kind, +main.querySelector('#stage').value);
      state.projects.push(p); save();
      view = { name: 'project', id: p.id, tab: 'etapas' }; render();
    };
  }

  /* ---------- Projeto (etapas/conversa/entregáveis/processos) ---------- */
  function vProject(main) {
    var p = projectById(view.id); if (!p) { view = { name: 'projects' }; render(); return; }
    var cli = clientById(p.clientId), tab = view.tab || 'etapas';
    if(tab==='etapas'&&view.stageN){tabStages(main,p);return;}
    var done = acceptedCount(p), total = scopeCount(p), pct = total ? Math.round(done / total * 100) : 0;
    main.innerHTML = '<button class="btn secondary" id="back">← Todos os projetos</button>' +
      '<h1 style="margin-top:14px">' + esc(p.name) + '</h1><p class="muted">' + esc(cli ? cli.name : '') + ' · ' + esc(p.objective || '') + '</p>' +
      '<div class="progress"><i style="width:' + pct + '%"></i></div><p class="small muted">' + done + ' de ' + total + ' etapas aceitas · ' + pct + '%</p>' +
      '<div class="tabs">' + [['etapas', 'Etapas'], ['conversa', 'Conversa'], ['entregaveis', 'Entregáveis'], ['processos', 'Processos']].map(function (t) { return '<button data-tab="' + t[0] + '" class="' + (tab === t[0] ? 'active' : '') + '">' + t[1] + '</button>'; }).join('') + '</div><div id="tabBody"></div>';
    main.querySelector('#back').onclick = function () { view = { name: 'projects' }; render(); };
    main.querySelectorAll('[data-tab]').forEach(function (el) { el.onclick = function () { view.tab = el.dataset.tab; render(); }; });
    var body = main.querySelector('#tabBody');if(p.workflowVersion!==2){var note=document.createElement('p');note.className='alert';note.textContent='Planejamento anterior: documentos e aceites preservados na ordem original. Novos projetos usam as etapas atualizadas.';main.insertBefore(note,body);}
    if (tab === 'etapas') tabStages(body, p);
    else if (tab === 'conversa') tabChat(body, p);
    else if (tab === 'entregaveis') tabDeliverables(body, p);
    else tabProcesses(body, p);
  }
  function stateChip(st) {
    return { pendente: '<span class="chip">Pendente</span>', executando: '<span class="chip brand">Executando…</span>', entregue: '<span class="chip warn">Aguarda seu aceite</span>', aceita: '<span class="chip ok">Aceita</span>', fora_do_escopo: '<span class="chip">Fora do escopo</span>' }[st] || st;
  }
  function tabStages(body,p){
    var sel=view.stageN,slot=p.stages[sel-1];
    if(!slot){
      body.innerHTML='<div class="grid cards plan-grid">'+p.stages.map(s=>{var st=pStage(p,s.n);return '<button class="step plan-tile" data-stage="'+s.n+'"><div class="muted small">ETAPA '+String(s.n).padStart(2,'0')+'</div><h3>'+esc(st.title)+'</h3><p class="small muted">'+esc(st.agent)+' · '+esc(st.deliverable)+'</p>'+stateChip(s.state)+'</button>';}).join('')+'</div>';
      body.querySelectorAll('[data-stage]').forEach(b=>b.onclick=()=>{view.stageN=+b.dataset.stage;view.dtab=null;render()});return;
    }
    var stage=pStage(p,sel),doc=slot.doc,gov=stage.key==='governance'&&p.workflowVersion===2&&p.kind!=='etapa',ready=gov&&C.governanceReady(p,slot),proc=p.processes['TO BE'];
    var flowMode=stage.process||stage.manual,flow=flowMode&&p.processes[flowMode],manual=stage.manual&&p.workflowVersion===2;
    var tabs=(gov?['raci','controls','decisions']:flow?['flow']:[]).concat(['doc','qual','hist']),names={raci:'Matriz RACI',controls:'Controles',decisions:'Decisões e alçadas',flow:'Fluxo '+flowMode,doc:'Documento',qual:'Qualidade',hist:'Histórico'};
    var dt=view.dtab&&tabs.includes(view.dtab)?view.dtab:tabs[0],disabled=activeRun||!doc||(gov&&!ready);
    body.innerHTML='<button class="btn secondary" id="backPlan">← Voltar ao projeto</button><section class="card stage-heading"><div class="stage-title"><div><div class="muted small">ETAPA '+String(sel).padStart(2,'0')+' DE 12</div><h1>'+esc(stage.title)+'</h1><p class="muted">'+esc(stage.role)+(doc?' · Versão '+doc.version:'')+'</p></div>'+stateChip(slot.state)+'</div>'+(doc&&!doc.jev?'<p class="muted small">Ainda não há parecer JEV para esta versão.</p>':'')+'</section>'+
      '<div class="tabs stage-tabs">'+tabs.map(t=>'<button data-dtab="'+t+'" class="'+(dt===t?'active':'')+'">'+names[t]+'</button>').join('')+'<div class="review-actions"><button class="btn" id="quickJev" '+(disabled?'disabled':'')+'>'+(slot.state==='aceita'?'Executar auditoria JEV':doc?.jev?'Reavaliar com JEV':'Avaliar com JEV')+'</button><button class="btn secondary" id="openDecision">Decisão e qualidade</button></div></div>'+
      '<section class="card delivery-pane" id="docBody"></section><dialog class="decision-drawer"><div class="drawer-head"><h2>Decisão e qualidade</h2><button class="btn secondary" id="closeDecision">Fechar</button></div><div class="drawer-content">'+stateChip(slot.state)+'<p class="muted">'+(gov&&!ready?'Prepare a matriz vinculada ao TO BE antes da avaliação.':doc?.jev?'Parecer disponível. O aceite permanece humano.':'Ainda sem parecer de qualidade. A decisão é humana.')+'</p>'+
      (slot.state==='entregue'?'<button class="btn" id="accept" '+(!C.canApprove(p,slot,stage)||activeRun?'disabled':'')+'>Avaliar e aprovar</button>':'')+
      (doc?'<button class="btn" id="drawerJev" '+(disabled?'disabled':'')+'>'+(slot.state==='aceita'?'Executar auditoria JEV':'Avaliar com JEV')+'</button><button class="btn secondary" id="seeQuality">Consultar qualidade</button><button class="btn secondary" id="seeHistory">Consultar histórico</button>':'')+'</div></dialog>'+
      '<div class="card toolbar delivery-footer">'+(doc?'<button class="btn secondary" id="export">Exportar documento</button>':'')+(slot.state!=='fora_do_escopo'&&slot.state!=='executando'?'<button class="btn '+(doc?'secondary':'')+'" id="run" '+(!dependenciesReady(p,sel)||activeRun||slot.state==='aceita'?'disabled':'')+'>'+(manual?'Registrar validação humana':gov&&!ready?'Preparar matriz com IA':doc?'Solicitar revisão':'Executar com '+esc(stage.agent))+'</button>':'')+'</div>';
    var q=id=>body.querySelector('#'+id),drawer=body.querySelector('dialog'),pane=q('docBody');
    q('backPlan').onclick=()=>{view.stageN=null;view.dtab=null;render()};
    q('openDecision').onclick=()=>drawer.showModal();q('closeDecision').onclick=()=>drawer.close();
    drawer.onclick=e=>{if(e.target===drawer&&e.clientX<drawer.getBoundingClientRect().left)drawer.close()};
    body.querySelectorAll('[data-dtab]').forEach(b=>b.onclick=()=>{view.dtab=b.dataset.dtab;render()});
    q('quickJev').onclick=()=>runJev(p,slot,stage);
    if(q('drawerJev'))q('drawerJev').onclick=()=>{drawer.close();runJev(p,slot,stage)};
    if(q('seeQuality'))q('seeQuality').onclick=()=>{drawer.close();view.dtab='qual';render()};
    if(q('seeHistory'))q('seeHistory').onclick=()=>{drawer.close();view.dtab='hist';render()};
    if(q('run'))q('run').onclick=()=>runStage(p,sel);
    if(q('export'))q('export').onclick=()=>download('etapa-'+sel+'-v'+doc.version+'.md',doc.body);
    if(q('accept'))q('accept').onclick=()=>{
      if(!C.canApprove(p,slot,stage))return;
      if(manual&&(!flow||doc.sourceGraph!==C.graphSignature(flow.graph))){alert('Fluxo alterado; registre nova validação.');return;}
      if(flow&&stage.process&&C.validateGraph(flow.graph,flowMode,flowMode==='TO BE'&&p.processes['AS IS']?p.processes['AS IS'].graph:null).length){alert('Fluxo inválido.');return;}
      var note=prompt((doc.jev?.fonte==='ia'?'Justifique seu aceite.':'Sem parecer JEV de IA. Registre revisão humana integral e a justificativa do aceite.'));if(!note||!note.trim())return;
      doc.approval={note:note.trim(),at:Date.now(),jev:doc.jev?.fonte==='ia'?doc.jev.at:null};slot.state='aceita';slot.acceptedAt=Date.now();p.updatedAt=Date.now();
      if(flow&&(manual||p.workflowVersion!==2||p.kind==='etapa'))flow.validated=true;
      drawer.close();save();render();
    };
    if(gov&&['raci','controls','decisions'].includes(dt)){
      if(!ready){pane.innerHTML='<h2>'+names[dt]+'</h2><div class="alert">A matriz RACI, os controles e as decisões ainda não foram estruturados para o TO BE vigente.</div><button class="btn" id="prepareMatrix" '+(!dependenciesReady(p,sel)||activeRun||slot.state==='aceita'?'disabled':'')+'>Preparar matriz com IA</button>';q('prepareMatrix').onclick=()=>runStage(p,sel);return;}
      var t=C.governanceRows(proc.graph,doc.matrix,dt),gaps=doc.matrix.filter(r=>r.A==='A definir').length;
      pane.innerHTML='<h2>'+names[dt]+'</h2><p class="muted">Matriz vinculada ao TO BE · '+doc.matrix.length+' atividades e decisões · '+gaps+' atribuições A a definir</p><div class="toolbar governance-tools"><button class="btn secondary" id="csv">Exportar CSV</button>'+(slot.state!=='aceita'?'<button class="btn" id="editMatrix">Editar matriz</button>':'')+'</div>'+(dt==='raci'?'<p class="small muted">R executa · A responde · C consultado · I informado. Deslize a tabela para navegar.</p>':'')+'<div class="matrix-scroll" tabindex="0"><table class="matrix '+dt+'" style="min-width:'+(dt==='raci'?Math.max(800,260+(t.head.length-1)*110):980)+'px"><thead><tr>'+t.head.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+t.rows.map(row=>'<tr>'+row.map((v,i)=>i===0?'<th scope="row">'+esc(v)+'</th>':'<td class="'+(v==='A definir'?'gap':'')+'" data-label="'+esc(t.head[i])+'">'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
      q('csv').onclick=()=>download('governanca-'+dt+'-v'+doc.version+'.csv',C.toCSV(t),'text/csv');
      if(q('editMatrix'))q('editMatrix').onclick=()=>editGovernance(p,slot,stage,proc);
      return;
    }
    if(!doc){pane.innerHTML='<p class="muted">Nenhuma entrega ainda nesta etapa.</p>';return;}
    if(dt==='flow'&&flow){renderFlowPane(pane,p,flowMode);return;}
    if(dt==='doc'){pane.innerHTML='<h2>Documento integral</h2><div class="doc">'+md(doc.body)+'</div>';return;}
    if(dt==='qual'){
      var j=doc.jev;pane.innerHTML='<h2>Avaliação de qualidade</h2>'+(j?'<div class="kpis"><div class="kpi"><b>'+j.criterios.length+'</b><span>Critérios avaliados</span></div><div class="kpi"><b>'+j.criterios.filter(c=>c.estado==='atendido').length+'</b><span>Atendidos</span></div><div class="kpi"><b>'+j.atencao+'</b><span>Pontos de atenção</span></div></div><h3>'+(j.fonte==='ia'?'JEV · '+(j.atencao?'Requer atenção':'Favorável'):'Conferência estrutural local (não é parecer JEV)')+'</h3>'+(j.auditAfterAcceptance?'<div class="alert">Auditoria posterior ao aceite. A decisão registrada permanece.</div>':'')+j.criterios.map(c=>'<details class="quality-detail"><summary>'+esc(c.criterio)+' · '+esc(c.estado)+'</summary><p>'+esc(c.detalhe)+'</p></details>').join('')+'<p>'+esc(j.parecer)+'</p><button class="btn secondary" id="exportJev">Exportar parecer JEV</button>':'<p class="muted">Nenhum parecer JEV registrado para esta versão.</p>')+'<h3>Verificações locais</h3>'+doc.checks.map(c=>'<p class="small">'+esc(c.label)+' · '+esc(c.state)+' · '+esc(c.detail)+'</p>').join('')+(doc.approval?'<p class="alert ok">Aceite humano: '+esc(doc.approval.note)+'</p>':'');
      if(q('exportJev'))q('exportJev').onclick=()=>download('jev-etapa-'+sel+'-v'+doc.version+'.md','# Parecer JEV · v'+doc.version+'\n'+j.parecer+'\n'+j.criterios.map(c=>'- '+c.criterio+': '+c.estado+' · '+c.detalhe).join('\n'));return;
    }
    pane.innerHTML='<h2>Histórico e rastreabilidade</h2>'+[doc,...slot.history.slice().reverse()].map((v,i)=>'<details class="quality-detail" '+(!i?'open':'')+'><summary>Versão '+v.version+(!i?' · Atual':'')+' · '+fmtDate(v.createdAt)+(v.approval?' · Aprovada':'')+'</summary><div class="doc">'+md(v.body)+'</div>'+(v.approval?'<p>Justificativa: '+esc(v.approval.note)+'</p>':'')+(v.jev?'<p>JEV: '+esc(v.jev.parecer)+'</p>':'')+(v.reviewHistory||[]).map(j=>'<p>Parecer anterior: '+esc(j.parecer)+'</p>').join('')+'</details>').join('');
  }
  function editGovernance(p,slot,stage,proc){
    var doc=slot.doc,m=JSON.parse(JSON.stringify(doc.matrix)),roles=C.governanceRoles(proc.graph),dialog=document.createElement('dialog');dialog.className='agent-dialog';
    dialog.innerHTML='<h2>Editar matriz de governança</h2>'+m.map((r,i)=>'<details class="quality-detail"><summary>'+esc(C.governanceNodes(proc.graph).find(n=>n.id===r.id).name)+'</summary><div class="grid matrix-editor">'+['R','A','C','I','responsavel_controle'].map(k=>'<label>'+k+'<select data-i="'+i+'" data-k="'+k+'" '+(['C','I'].includes(k)?'multiple':'')+'>'+roles.map(x=>'<option '+((Array.isArray(r[k])?r[k].includes(x):r[k]===x)?'selected':'')+'>'+esc(x)+'</option>').join('')+'</select></label>').join('')+['controle','evidencia_esperada','criterio','escalonamento'].map(k=>'<label>'+k.replaceAll('_',' ')+'<textarea data-i="'+i+'" data-k="'+k+'">'+esc(r[k])+'</textarea></label>').join('')+'</div></details>').join('')+'<label>Justificativa<input id="matrixNote"></label><div class="toolbar"><button class="btn" id="saveMatrix">Salvar nova versão</button><button class="btn secondary" id="cancelMatrix">Cancelar</button></div>';
    document.body.append(dialog);dialog.showModal();dialog.onclose=()=>dialog.remove();dialog.querySelector('#cancelMatrix').onclick=()=>dialog.close();
    dialog.querySelector('#saveMatrix').onclick=()=>{dialog.querySelectorAll('[data-k]').forEach(e=>m[+e.dataset.i][e.dataset.k]=e.multiple?[...e.selectedOptions].map(o=>o.value):e.value);var note=dialog.querySelector('#matrixNote').value.trim(),errors=C.validateGovernance(proc.graph,m);if(!note||errors.length){alert(errors.join('; ')||'Informe a justificativa.');return;}if(slot.doc!==doc||slot.state==='aceita'||!C.governanceReady(p,slot)){alert('Versão não está mais vigente.');return;}saveVersion(p,slot,stage,C.governanceMarkdown(proc.graph,m),null,m,C.graphSignature(proc.graph));slot.doc.revisionNote=note;dialog.close();save();render();};
  }
  function flowSvg(g) {
    var perRow = 4, W = 190, H = 86;
    var rows = Math.ceil(g.nodes.length / perRow);
    var pos = {};
    g.nodes.forEach(function (n, i) { var row = Math.floor(i / perRow), col = row % 2 ? perRow - 1 - (i % perRow) : i % perRow; pos[n.id] = { x: 20 + col * (W + 40), y: 20 + row * (H + 50) }; });
    var shapes = g.nodes.map(function (n) {
      var p = pos[n.id], fill = n.type === 'task' ? '#eaf2fa' : '#fff', stroke = 'var(--brand2)';
      var label = esc(n.name).replace(/(.{26})/g, '$1\n').split('\n').slice(0, 3).map(function (l, i) { return '<tspan x="' + (p.x + W / 2) + '" dy="' + (i ? 14 : 0) + '">' + l + '</tspan>'; }).join('');
      var shape = n.type === 'decision'
        ? '<polygon points="' + (p.x + W / 2) + ',' + p.y + ' ' + (p.x + W) + ',' + (p.y + H / 2) + ' ' + (p.x + W / 2) + ',' + (p.y + H) + ' ' + p.x + ',' + (p.y + H / 2) + '" fill="#fff7e6" stroke="#b45309"/>'
        : (n.type === 'task' ? '<rect x="' + p.x + '" y="' + p.y + '" width="' + W + '" height="' + H + '" rx="12" fill="' + fill + '" stroke="' + stroke + '"/>'
          : '<circle cx="' + (p.x + W / 2) + '" cy="' + (p.y + H / 2) + '" r="30" fill="#fff" stroke="' + stroke + '" stroke-width="' + (n.type === 'end' ? 4 : 2) + '"/>');
      return shape + '<text x="' + (p.x + W / 2) + '" y="' + (p.y + H / 2 - 8) + '" text-anchor="middle" font-size="12" fill="#16283c">' + label + '</text>' +
        (n.role ? '<text x="' + (p.x + W / 2) + '" y="' + (p.y + H - 8) + '" text-anchor="middle" font-size="11" fill="#5c7186">' + esc(n.role) + '</text>' : '');
    }).join('');
    var edges = g.edges.map(function (e) {
      var a = pos[e.from], b = pos[e.to]; if (!a || !b) return '';
      return '<line x1="' + (a.x + W / 2) + '" y1="' + (a.y + H / 2) + '" x2="' + (b.x + W / 2) + '" y2="' + (b.y + H / 2) + '" stroke="#5B90C6" stroke-width="2" marker-end="url(#arr)"/>' +
        (e.label ? '<text x="' + ((a.x + b.x) / 2 + W / 2) + '" y="' + ((a.y + b.y) / 2 + H / 2 - 6) + '" text-anchor="middle" font-size="11" fill="#b45309">' + esc(e.label) + '</text>' : '');
    }).join('');
    return '<svg class="flow" viewBox="0 0 ' + (perRow * (W + 40) + 20) + ' ' + (rows * (H + 50) + 20) + '"><defs><marker id="arr" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto"><path d="M0,0 L8,3 L0,6 z" fill="#5B90C6"/></marker></defs>' + edges + shapes + '</svg>';
  }
  function tabChat(body, p) {
    var convs = state.conversations.filter(function (c) { return c.projectId === p.id; });
    if (!convs.length) {
      var c0 = { id: C.uid('conv'), kind: 'projeto', projectId: p.id, title: 'Projeto · ' + p.name, createdAt: Date.now(), messages: [{ role: 'assistant', who: 'Orquestrador', text: 'Conversa deste projeto: ela sabe o cliente, o projeto e as etapas aceitas — e nada de outros projetos. Para começar algo novo, use a conversa principal.' }] };
      state.conversations.push(c0); convs = [c0]; save();
    }
    var conv = convById(view.convId) && convById(view.convId).projectId === p.id ? convById(view.convId) : convs[0];
    body.innerHTML = '<div class="card chatwrap"><div class="msgs" id="msgs"></div>' +
      '<div class="composer"><textarea id="inp" placeholder="Pergunte ou peça uma entrega deste projeto…"></textarea><button class="btn" id="send">Enviar</button></div>' +
      '<label>Conversas deste projeto</label><select id="convList">' + convs.map(function (c) { return '<option value="' + c.id + '"' + (c.id === conv.id ? ' selected' : '') + '>' + esc(c.title) + ' · ' + fmtDate(c.createdAt) + '</option>'; }).join('') + '</select></div>';
    paintMsgs(conv);
    body.querySelector('#convList').onchange = function (e) { view.convId = e.target.value; render(); };
    var send = function () {
      var inp = body.querySelector('#inp'), text = inp.value.trim(); if (!text || busy) return; inp.value = '';
      pushMsg(conv, 'user', text); busy = true;
      aiCall(C.ORCHESTRATOR_PROMPT, 'Contexto isolado do projeto:\n' + projectContext(p) + '\n\nConversa:\n' + conv.messages.slice(-10).map(function (m) { return (m.role === 'user' ? 'Usuário: ' : 'Orquestrador: ') + m.text; }).join('\n'), null, 'conversa')
        .then(function (t) { pushMsg(conv, 'assistant', t); })
        .catch(function (e) { pushMsg(conv, 'assistant', 'Não consegui falar com a IA: ' + e.message); })
        .then(function () { busy = false; });
    };
    body.querySelector('#send').onclick = send;
    body.querySelector('#inp').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  }
  function tabDeliverables(body, p) {
    var docs = p.stages.filter(function (s) { return s.doc; });
    body.innerHTML = docs.length ? '<div class="grid cards">' + docs.map(function (s) {
      var st = pStage(p,s.n);
      return '<div class="card pcard agentcard"><div class="agenthead"><div class="avatar">' + esc(st.agent.charAt(0)) + '</div><div class="seals">' + stateChip(s.state) + '<span class="chip">v' + s.doc.version + '</span></div><h3>Etapa ' + s.n + ' · ' + esc(st.deliverable) + '</h3>' +
        '<div class="muted small">' + esc(st.agent) + ' · ' + fmtDate(s.doc.createdAt) + ' · JEV: ' + (s.doc.jev?s.doc.jev.atencao:'não avaliado') + ' ponto(s) de atenção</div>' +
        '<div class="foot"><button class="btn secondary" data-go="' + s.n + '">Abrir</button><button class="btn secondary" data-exp="' + s.n + '">Exportar .md</button></div></div>';
    }).join('') + '</div>' : '<p class="muted">Nenhum entregável ainda. Execute uma etapa para gerar a primeira entrega.</p>';
    body.querySelectorAll('[data-go]').forEach(function (el) { el.onclick = function () { view.tab = 'etapas'; view.stageN = +el.dataset.go; render(); }; });
    body.querySelectorAll('[data-exp]').forEach(function (el) { el.onclick = function () { var s = p.stages[+el.dataset.exp - 1]; download(p.name.replace(/\s+/g, '-') + '-etapa-' + s.n + '.md', '# ' + pStage(p,s.n).title + '\n\n' + s.doc.body + '\n\n---\nProduto Consult Services Tecnologia'); }; });
  }
  function renderFlowPane(body,p,mode){
    var proc=p.processes[mode];if(!proc){body.innerHTML='<p class="muted">Nenhum fluxo '+mode+' ainda.</p>';return;}
    var compare=view.compare&&p.processes['AS IS']&&p.processes['TO BE'],views=compare?['AS IS','TO BE']:[mode];
    body.innerHTML='<div class="toolbar flow-tools"><button class="btn secondary" data-flow-mode="AS IS">AS IS</button><button class="btn secondary" data-flow-mode="TO BE">TO BE</button><button class="btn secondary" id="compare" '+(!p.processes['AS IS']||!p.processes['TO BE']?'disabled':'')+'>Comparar</button><span class="tool-space"></span><button class="btn secondary" id="zoomMinus">−</button><span id="zoomValue">90%</span><button class="btn secondary" id="zoomPlus">+</button><button class="btn secondary" id="fitFlow">Ajustar</button><button class="btn secondary" id="expandFlow">Expandir desenho</button><button class="btn" id="editBpmn">Abrir editor visual</button><button class="btn secondary" id="expBpmn">Exportar BPMN</button><button class="btn secondary" id="expJson">Exportar JSON</button></div><p class="small muted">Arraste para navegar. Ctrl + roda para ampliar. Use a pinça em telas sensíveis ao toque.</p><div class="flow-grid '+(compare?'compare':'')+'">'+views.map(m=>'<section><h3>'+m+' · versão '+(p.processes[m].version||1)+'</h3><div class="flow-viewport" tabindex="0">'+flowSvg(p.processes[m].graph)+'</div><details><summary>Ler atividades e conexões</summary><ol>'+p.processes[m].graph.nodes.map(n=>'<li>'+esc(n.name)+'<small> · '+esc(n.role)+'</small><ul>'+p.processes[m].graph.edges.filter(e=>e.from===n.id).map(e=>'<li>'+esc(e.label||'Continuidade')+' → '+esc(p.processes[m].graph.nodes.find(x=>x.id===e.to)?.name||e.to)+'</li>').join('')+'</ul></li>').join('')+'</ol></details></section>').join('')+'</div>';
    var zoom=.9,ports=[...body.querySelectorAll('.flow-viewport')],q=id=>body.querySelector('#'+id);
    function setZoom(v){zoom=Math.max(.2,Math.min(3,v));ports.forEach(port=>{var svg=port.querySelector('svg');svg.style.width=(svg.viewBox.baseVal.width*zoom)+'px';svg.style.maxWidth='none'});q('zoomValue').textContent=Math.round(zoom*100)+'%';}
    setZoom(.9);ports.forEach(port=>{var drag=null,pointers=new Map(),distance=0;port.onpointerdown=e=>{port.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);if(pointers.size===2){var a=[...pointers.values()];distance=Math.hypot(a[0][0]-a[1][0],a[0][1]-a[1][1]);}else drag=[e.clientX,e.clientY,port.scrollLeft,port.scrollTop];};port.onpointermove=e=>{if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,[e.clientX,e.clientY]);if(pointers.size===2){var a=[...pointers.values()],d=Math.hypot(a[0][0]-a[1][0],a[0][1]-a[1][1]);if(distance)setZoom(zoom*d/distance);distance=d;}else if(drag){port.scrollLeft=drag[2]+drag[0]-e.clientX;port.scrollTop=drag[3]+drag[1]-e.clientY;}};port.onpointerup=port.onpointercancel=e=>{pointers.delete(e.pointerId);drag=null;distance=0};port.addEventListener('wheel',e=>{if(e.ctrlKey||e.metaKey){e.preventDefault();setZoom(zoom*(e.deltaY<0?1.12:.89));}},{passive:false});});
    q('zoomMinus').onclick=()=>setZoom(zoom/1.2);q('zoomPlus').onclick=()=>setZoom(zoom*1.2);q('fitFlow').onclick=()=>setZoom(Math.min(...ports.map(port=>Math.min(port.clientWidth/port.querySelector('svg').viewBox.baseVal.width,port.clientHeight/port.querySelector('svg').viewBox.baseVal.height))));
    q('expandFlow').onclick=()=>{var on=body.classList.toggle('flow-expanded');q('expandFlow').textContent=on?'Voltar à entrega':'Expandir desenho'};
    q('compare').onclick=()=>{view.compare=!compare;renderFlowPane(body,p,mode)};
    body.querySelectorAll('[data-flow-mode]').forEach(b=>b.onclick=()=>{view.compare=false;renderFlowPane(body,p,b.dataset.flowMode)});
    q('expBpmn').onclick=()=>download(mode.replace(' ','-')+'.bpmn',proc.bpmnXml||C.toBpmnXml(proc.graph),'application/xml');
    q('expJson').onclick=()=>download(mode.replace(' ','-')+'.json',JSON.stringify(proc.graph,null,2),'application/json');
    q('editBpmn').onclick=()=>openBpmnEditor(p,mode,proc);
  }
  function openBpmnEditor(p,mode,proc){
    if(!window.BpmnJS){alert('Editor BPMN não carregou.');return;}
    var stage=p.stages.find(s=>pStage(p,s.n).process===mode),st=pStage(p,stage.n);
    if(stage.state==='aceita'||p.stages.slice(stage.n).some(s=>s.state==='aceita')){alert('O fluxo pertence a uma entrega aprovada. Preserve sua rastreabilidade; edição de versão aprovada exige reabertura controlada.');return;}
    var dlg=document.createElement('dialog');dlg.className='bpmn-dialog';dlg.innerHTML='<div class="toolbar"><h2>Editor visual · '+mode+'</h2><span class="tool-space"></span><button class="btn secondary" id="editorFit">Ajustar à tela</button><button class="btn secondary" id="editorZoom">Início legível</button><button class="btn" id="editorSave">Salvar versão</button><button class="btn secondary" id="editorClose">Voltar à entrega</button></div><div id="bpmnCanvas"></div><p class="small muted">Edite tarefas, decisões, início, fim e conexões. As atividades novas precisam de papel: informe no nome no formato Atividade [Papel].</p>';
    document.body.append(dlg);dlg.showModal();var modeler=new window.BpmnJS({container:dlg.querySelector('#bpmnCanvas')});activeModeler=modeler;
    dlg.onclose=()=>{modeler.destroy();activeModeler=null;dlg.remove()};dlg.querySelector('#editorClose').onclick=()=>dlg.close();
    modeler.importXML(proc.bpmnXml||C.toBpmnXml(proc.graph)).then(()=>modeler.get('canvas').zoom(.9)).catch(e=>alert(e.message));
    dlg.querySelector('#editorFit').onclick=()=>modeler.get('canvas').zoom('fit-viewport');dlg.querySelector('#editorZoom').onclick=()=>modeler.get('canvas').zoom(.9);
    dlg.querySelector('#editorSave').onclick=async()=>{try{
      var r=await modeler.saveXML({format:true}),xml=new DOMParser().parseFromString(r.xml,'application/xml'),old=new Map(proc.graph.nodes.map(n=>[n.id,n])),type={startEvent:'start',endEvent:'end',task:'task',userTask:'task',serviceTask:'task',exclusiveGateway:'decision'},root=xml.getElementsByTagNameNS('*','process')[0];
      if(!root)throw Error('Processo ausente.');var nodes=[],edges=[];
      for(var e of root.children){var k=e.localName,id=e.getAttribute('id'),name=e.getAttribute('name')||'',prior=old.get(id),role=prior?.role||'',match=name.match(/\s*\[([^\]]+)\]\s*$/);if(match){role=match[1];name=name.slice(0,match.index);}if(type[k])nodes.push({id:id,type:type[k],name:name,role:role,evidence:prior?.evidence||'Alteração humana proposta'});else if(k==='sequenceFlow')edges.push({from:e.getAttribute('sourceRef'),to:e.getAttribute('targetRef'),label:name});else if(!['documentation','extensionElements','laneSet'].includes(k))throw Error('Elemento não suportado: '+k);}
      var g={title:proc.graph.title,mode:mode,nodes:nodes,edges:edges},errors=C.validateGraph(g,mode,mode==='TO BE'&&p.processes['AS IS']?p.processes['AS IS'].graph:null);if(errors.length)throw Error(errors.join('; '));
      var note=prompt('Justifique esta nova versão do processo.');if(!note||!note.trim())return;
      proc.history=(proc.history||[]).concat({graph:proc.graph,bpmnXml:proc.bpmnXml,version:proc.version||1,at:proc.at,validated:proc.validated});proc.graph=g;proc.bpmnXml=r.xml;proc.version=(proc.version||1)+1;proc.validated=false;proc.at=Date.now();
      if(stage.doc){saveVersion(p,stage,st,stage.doc.body+'\n\n## Revisão humana do fluxo\n'+note+'\n\n'+g.nodes.map(n=>'- '+n.name+' · '+n.role).join('\n'),g);stage.doc.revisionNote=note;}
      dlg.close();save();render();
    }catch(e){alert('Não foi salvo: '+e.message)}};
  }
  function tabProcesses(body,p){var mode=view.procMode||'AS IS';body.innerHTML='<div class="tabs"><button id="asis">AS IS</button><button id="tobe">TO BE</button></div><section class="card" id="flowArea"></section>';body.querySelector('#asis').onclick=()=>{view.procMode='AS IS';render()};body.querySelector('#tobe').onclick=()=>{view.procMode='TO BE';render()};renderFlowPane(body.querySelector('#flowArea'),p,mode);}
  /* ---------- Agentes ---------- */
  function vAgents(main) {
    main.innerHTML = '<h1>Agentes da Fábrica</h1><p class="muted">Um agente nomeado por etapa, com entregável próprio. Todos passam pela validação JEV e pelo seu aceite.</p>' +
      '<div class="alert ok"><b>Orquestrador</b> coordena a fábrica inteira: recebe o cliente novo, monta o plano, aciona cada agente na ordem certa e traz as entregas para o seu aceite. <button class="btn" id="talkOrch">Falar com o orquestrador</button></div>' +
      '<div class="grid cards agentgrid">' + agents().map(function (s,i) {
        return '<div class="card pcard agentcard"><div class="agenthead"><div class="avatar">' + esc(s.agent.charAt(0)) + '</div><div class="agentid"><h3>' + esc(s.agent) + '</h3><div class="muted small">Etapa ' + s.n + ' · especialista</div></div><span class="chip brand">Etapa ' + s.n + ' de 12</span></div>' +
          '<div><b>' + esc(s.title||s.role) + '</b><div class="muted small">' + esc(s.role) + '</div></div>' +
          '<div class="delivers"><span>Entrega</span>' + esc(s.deliverable) + '</div>' +
          '<div class="foot"><span class="small muted">' + (s.criteria?.length||0) + ' critérios JEV</span><button class="btn" data-run="' + i + '">Trabalhar com agente</button></div></div>';
      }).join('') + '</div><p class="small muted">A conversa independente não cria nem altera um projeto.</p>';
    main.querySelector('#talkOrch').onclick = function () { view = { name: 'orchestrator' }; render(); };
    main.querySelectorAll('[data-run]').forEach(function (el) { el.onclick = function () { startAgent(agents()[+el.dataset.run]); }; });
  }

  /* ---------- Configurações: chave, modelo, uso de IA, whitelabel ---------- */
  function extractColors(img, cb) {
    var cv = document.createElement('canvas'); cv.width = cv.height = 64;
    var ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0, 64, 64);
    var data; try { data = ctx.getImageData(0, 0, 64, 64).data; } catch (e) { cb(null); return; }
    var buckets = {};
    for (var i = 0; i < data.length; i += 4) {
      var r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a < 200) continue;
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx > 242 && mn > 242) continue; if (mx < 18) continue;
      var key = [r >> 5, g >> 5, b >> 5].join(',');
      buckets[key] = buckets[key] || { n: 0, r: 0, g: 0, b: 0, sat: mx - mn };
      var bk = buckets[key]; bk.n++; bk.r += r; bk.g += g; bk.b += b;
    }
    var list = Object.keys(buckets).map(function (k) { var b = buckets[k]; return { n: b.n, sat: b.sat, hex: '#' + [b.r / b.n, b.g / b.n, b.b / b.n].map(function (v) { return Math.round(v).toString(16).padStart(2, '0'); }).join('') }; })
      .sort(function (a, b) { return (b.n * (1 + b.sat / 128)) - (a.n * (1 + a.sat / 128)); });
    cb(list.slice(0, 3).map(function (x) { return x.hex; }));
  }
  function usageChart() {
    var days = [], today = new Date(); today.setHours(0, 0, 0, 0);
    for (var i = 6; i >= 0; i--) { var d = new Date(today - i * 864e5); days.push({ label: d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }), from: +d, to: +d + 864e5, tokens: 0 }); }
    var byKind = {};
    state.usage.forEach(function (u) {
      days.forEach(function (d) { if (u.at >= d.from && u.at < d.to) d.tokens += u.input + u.output; });
      byKind[u.kind] = (byKind[u.kind] || 0) + u.input + u.output;
    });
    var max = Math.max.apply(null, days.map(function (d) { return d.tokens; }).concat([1]));
    return '<div class="bars">' + days.map(function (d) { return '<div class="bar"><b>' + (d.tokens ? d.tokens.toLocaleString('pt-BR') : '') + '</b><i style="height:' + Math.round(d.tokens / max * 110) + 'px"></i><span>' + d.label + '</span></div>'; }).join('') + '</div>' +
      '<table class="plain">' + Object.keys(byKind).map(function (k) { return '<tr><td>' + esc(k) + '</td><td>' + byKind[k].toLocaleString('pt-BR') + ' tokens</td></tr>'; }).join('') + '</table>' +
      '<p class="small muted">Tokens registrados localmente por chamada. Custo real depende do seu plano na OpenAI.</p>';
  }
  var BRAND_EXAMPLES = [
    { name: 'Vetor Energia', sub: 'Fábrica de Negócios', logo: '', c1: '#7a2e0e', c2: '#e07b39', c3: '#f2b183' },
    { name: 'Nimbus Tecnologia', sub: 'Fábrica de Negócios', logo: '', c1: '#3b1d6e', c2: '#7c4dff', c3: '#b39ddb' },
    { name: 'Atlas Advocacia', sub: 'Fábrica de Negócios', logo: '', c1: '#123524', c2: '#2e7d5b', c3: '#8fc1a9' }
  ];
  function vSettings(main) {
    var b = state.brand;
    main.innerHTML = '<h1>Configurações</h1><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(330px,1fr))">' +
      '<div class="card"><h2>Chave de IA (sessão)</h2><p class="small muted">Sua chave fica só na memória desta sessão: nunca é salva no navegador nem vai para o código publicado. Ao fechar a aba, ela some.</p>' +
      '<label>Chave OpenAI</label><input type="password" id="key" placeholder="sk-…" value="' + (apiKey ? '••••••••' : '') + '">' +
      '<label>Modelo</label><input id="model" value="' + esc(state.model) + '">' +
      '<label>Limite estimado local (USD; 0 = sem limite)</label><input type="number" min="0" id="budget" value="'+sessionBudget+'"><label><input type="checkbox" id="authorize" '+(aiAuthorized?'checked':'')+'> Autorizo processamento externo pago durante esta sessão.</label><div class="toolbar"><button class="btn" id="saveKey">Usar nesta sessão</button><span class="chip ' + (aiAuthorized ? 'ok' : 'warn') + '">' + (aiAuthorized ? 'Sessão autorizada' : 'IA não autorizada') + '</span></div></div>' +
      '<div class="card"><h2>Uso de IA · últimos 7 dias</h2>' + usageChart() + '</div>' +
      '<div class="card"><h2>Whitelabel — marca da sua empresa</h2><p class="small muted">Envie a logo da empresa que usa o sistema: as cores são extraídas dela e o frontend inteiro assume a marca. A Consult fica só no crédito pequeno no canto inferior.</p>' +
      '<div class="brandpreview">' + (b.logo ? '<img src="' + esc(b.logo) + '" alt="Logo da empresa">' : '') + '<div><b>' + esc(b.name) + '</b><div class="small muted">' + esc(b.sub) + '</div><div class="swatches"><i style="background:' + b.c1 + '"></i><i style="background:' + b.c2 + '"></i><i style="background:' + b.c3 + '"></i></div></div></div>' + '<label>Nome exibido</label><input id="bname" value="' + esc(b.name) + '">' +
      '<label>Logo (PNG/JPG/WebP, até ~350 KB)</label><input type="file" id="blogo" accept="image/png,image/jpeg,image/webp">' +
      '<label>Cor principal</label><input type="color" id="c1" value="' + b.c1 + '">' +
      '<label>Cor secundária</label><input type="color" id="c2" value="' + b.c2 + '">' +
      '<label>Cor de apoio</label><input type="color" id="c3" value="' + b.c3 + '">' +
      '<div class="toolbar"><button class="btn" id="applyBrand">Aplicar marca</button><button class="btn secondary" id="resetBrand">Restaurar Consult</button></div>' +
      '<h3>Ver a transformação (exemplos fictícios)</h3><div class="toolbar">' + BRAND_EXAMPLES.map(function (x, i) { return '<button class="btn secondary" data-ex="' + i + '">' + esc(x.name) + '</button>'; }).join('') + '</div></div>' +
      '<div class="card"><h2>Dados locais</h2><p class="small muted">Tudo fica no localStorage deste navegador/máquina (fase de validação). Faça backup exportando.</p>' +
      '<div class="toolbar"><button class="btn secondary" id="endSession">Encerrar sessão de IA</button><button class="btn secondary" id="expData">Exportar backup (.json)</button><label class="btn secondary">Importar backup<input type="file" id="importData" accept="application/json" hidden></label><button class="btn danger" id="wipe">Apagar dados locais</button></div></div></div>';
    main.querySelector('#saveKey').onclick = function () {
      var v = main.querySelector('#key').value.trim();
      if (v && v.indexOf('•') < 0) apiKey = v;
      aiAuthorized=!!apiKey&&main.querySelector('#authorize').checked;sessionBudget=Math.max(0,Number(main.querySelector('#budget').value)||0);state.model = main.querySelector('#model').value.trim() || state.model; save(); render();
      alert(aiAuthorized?'Sessão de IA autorizada.':'IA não autorizada.');
    };
    main.querySelector('#blogo').onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      if (f.size > 350 * 1024) { alert('Logo acima de ~350 KB; reduza o arquivo.'); return; }
      var rd = new FileReader();
      rd.onload = function () {
        var img = new Image();
        img.onload = function () {
          extractColors(img, function (cols) {
            state.brand.logo = rd.result;
            if (cols && cols[0]) state.brand.c1 = cols[0];
            if (cols && cols[1]) state.brand.c2 = cols[1];
            if (cols && cols[2]) state.brand.c3 = cols[2];
            save(); render(); alert('Logo aplicada e cores extraídas: ' + (cols || []).join(' '));
          });
        };
        img.src = rd.result;
      };
      rd.readAsDataURL(f);
    };
    main.querySelector('#applyBrand').onclick = function () {
      state.brand.name = main.querySelector('#bname').value.trim() || state.brand.name;
      state.brand.c1 = main.querySelector('#c1').value; state.brand.c2 = main.querySelector('#c2').value; state.brand.c3 = main.querySelector('#c3').value;
      save(); render();
    };
    main.querySelector('#resetBrand').onclick = function () { state.brand = Object.assign({}, DEFAULT_BRAND); save(); render(); };
    main.querySelectorAll('[data-ex]').forEach(function (el) { el.onclick = function () { state.brand = Object.assign({}, BRAND_EXAMPLES[+el.dataset.ex]); save(); render(); }; });
    main.querySelector('#endSession').onclick=()=>{apiKey='';aiAuthorized=false;render();};
    main.querySelector('#importData').onchange=async e=>{try{if(activeRun)throw Error('Aguarde a execução.');var incoming=JSON.parse(await e.target.files[0].text());if(!Array.isArray(incoming.projects)||!Array.isArray(incoming.clients)||!Array.isArray(incoming.conversations)||!Array.isArray(incoming.usage)||!incoming.brand||incoming.projects.some(p=>!Array.isArray(p.stages)||p.stages.length!==12))throw Error('Backup incompatível');if(!confirm('Substituir os dados locais? Exporte o backup atual primeiro.'))return;state=incoming;orch.convId=null;orch.flow=null;save();render();}catch(e){alert(e.message);}};
    main.querySelector('#expData').onclick = function () { download('fdn-backup.json', JSON.stringify(state, null, 2), 'application/json'); };
    main.querySelector('#wipe').onclick = function () { if (confirm('Apagar todos os dados locais da Fábrica neste navegador?')) { localStorage.removeItem(LS_KEY); location.reload(); } };
  }

  seed();
  render();
})();
