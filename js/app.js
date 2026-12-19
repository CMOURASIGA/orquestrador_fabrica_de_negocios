/* Fábrica de Negócios — versão online (localStorage + chave de IA só na sessão).
   Hierarquia aprovada: orquestrador é a tela principal; tudo nasce na conversa.
   Início = alertas. Clientes = consulta automática. Projetos em cards.
   Conversas isoladas por projeto/etapa avulsa. Whitelabel da empresa usuária. */
(function () {
  'use strict';
  var C = window.FDNCore;
  var LS_KEY = 'fdn-online-v1';
  var apiKey = ''; // só em memória: nunca salva, nunca hardcoded

  var DEFAULT_BRAND = { name: 'Consult Services Tecnologia', sub: 'Fábrica de Negócios', logo: 'logo-consult.png', c1: '#032953', c2: '#5B90C6', c3: '#7CA9D3' };
  var state = load() || { clients: [], projects: [], conversations: [], brand: Object.assign({}, DEFAULT_BRAND), model: 'gpt-6.1-terra', usage: [], seeded: false };
  var view = { name: 'orchestrator' }; // orchestrator|home|clients|projects|project|newproject|agents|settings
  var orch = { convId: null, mode: null, flow: null };
  var busy = false;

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
    return { id: C.uid('prj'), clientId: clientId, name: name, objective: objective || '', kind: kind || 'fabrica', createdAt: Date.now(), updatedAt: Date.now(), status: 'em_andamento', priority: 'normal',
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
    state.usage.push({ at: Date.now(), kind: kind, input: usage.input_tokens || 0, output: usage.output_tokens || 0 });
    save();
  }
  function aiCall(system, user, schema, kind) {
    if (!apiKey) return Promise.reject(new Error('Informe sua chave de IA em Configurações (fica só nesta sessão).'));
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
      if (s.state === 'aceita' && s.doc) parts.push('\n--- Etapa ' + s.n + ' ACEITA (' + C.stageByN(s.n).title + ') ---\n' + s.doc.body.slice(0, 6000));
    });
    if (p.processes['AS IS']) parts.push('\nAS IS validado (JSON): ' + JSON.stringify(p.processes['AS IS'].graph));
    return parts.join('\n');
  }

  /* Executa uma etapa: especialista → validação local → JEV → aguarda aceite humano.
     Etapa 6/3 (processo): grafo normalizado + validação estrutural + laço de reparo. */
  function runStage(p, stageN) {
    var stage = C.stageByN(stageN), slot = p.stages[stageN - 1];
    slot.state = 'executando'; save(); render();
    var schema = stage.process ? DOC_GRAPH_SCHEMA : DOC_SCHEMA;
    var base = stage.process === 'TO BE' && p.processes['AS IS'] ? p.processes['AS IS'].graph : null;
    var attempt = function (feedback) {
      var user = projectContext(p) + (feedback ? '\n\nCORREÇÃO OBRIGATÓRIA da tentativa anterior: ' + feedback + '\nEntregue o documento e o grafo completos e corrigidos.' : '');
      return aiCall(C.stagePrompt(stage), user, schema, 'etapa').then(function (out) {
        var graph = null, errors = [];
        if (stage.process) {
          try { graph = C.normalizeGraph(out.graph, stage.process); errors = C.validateGraph(graph, stage.process, base); }
          catch (e) { errors = [e.message]; }
        }
        if (errors.length) return { retry: errors.join(' ') };
        return { body: out.body, graph: graph };
      });
    };
    var chain = attempt(null).then(function (r) { return r.retry ? attempt(r.retry) : r; })
      .then(function (r) { return r.retry ? attempt(r.retry) : r; });
    return chain.then(function (r) {
      if (r.retry) throw new Error('O fluxo ' + stage.process + ' não fechou após reparos: ' + r.retry);
      var checks = C.validateDocument(stage, { body: r.body });
      var jevP = aiCall(C.jevPrompt(stage), 'Documento:\n' + r.body, JEV_SCHEMA, 'jev')
        .then(function (j) { return { fonte: 'ia', criterios: j.criterios, parecer: j.parecer, atencao: j.criterios.filter(function (c) { return c.estado !== 'atendido'; }).length }; })
        .catch(function () { return C.jevLocal(stage, { body: r.body }, checks); });
      return jevP.then(function (jev) {
        var version = (slot.doc ? slot.doc.version : 0) + 1;
        if (slot.doc) slot.history.push(slot.doc);
        slot.doc = { version: version, body: r.body, graph: r.graph, checks: checks, jev: jev, createdAt: Date.now(), agent: stage.agent };
        slot.state = 'entregue'; p.updatedAt = Date.now();
        if (r.graph) p.processes[stage.process] = { graph: r.graph, validated: false, at: Date.now() };
        save(); render();
      });
    }).catch(function (e) { slot.state = 'pendente'; save(); render(); alert('Etapa ' + stageN + ' não executada: ' + e.message); });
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
    var b = state.brand;
    var html = '<div class="layout"><aside class="sidebar"><div class="brandbox">' +
      '<div class="logocard">' + (b.logo ? '<img src="' + b.logo + '" alt="Logo da empresa">' : '<span class="monogram">' + esc(b.name.slice(0,2).toUpperCase()) + '</span>') + '</div>' +
      '<div class="bname">' + esc(b.name) + '</div><div class="bsub"><b>Fábrica de Negócios</b> · consultoria assistida por IA</div></div>' +
      navHtml() +
      '<div class="credit">Produto Consult Services Tecnologia</div></aside><main class="main" id="main"></main></div>';
    app.innerHTML = html;
    app.querySelectorAll('[data-nav]').forEach(function (el) { el.onclick = function () { view = { name: el.dataset.nav }; render(); }; });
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
  function vOrchestrator(main) {
    var conv = orchConv();
    var pend = state.projects.map(function (p) { var s = pendingStage(p); return s ? { p: p, s: s } : null; }).filter(Boolean);
    main.innerHTML = '<h1>Orquestrador</h1><p class="muted">Tela principal: cliente, projeto, fábrica completa ou etapa única nascem nesta conversa.</p>' +
      (pend.length ? '<div class="alert">⏳ ' + pend.map(function (x) { return 'Etapa ' + x.s.n + ' do projeto <b>' + esc(x.p.name) + '</b> aguarda seu aceite'; }).join(' · ') + '</div>' : '') +
      '<div class="quick">' +
      '<button class="primary" data-q="fabrica">Novo cliente · fábrica completa<small>As 12 etapas, da descoberta à entrega final</small></button>' +
      '<button data-q="projeto">Novo projeto<small>Para um cliente que já existe ou um novo</small></button>' +
      '<button data-q="etapa">Etapa única<small>Uma entrega só, sem abrir o projeto todo</small></button>' +
      '<button data-q="retomar">Retomar o que espera você<small>Pendências e aceites em aberto</small></button></div>' +
      '<div id="stagePicker"></div>' +
      '<div class="card chatwrap"><div class="msgs" id="msgs"></div>' +
      '<div class="composer"><textarea id="inp" placeholder="Fale com o orquestrador… Ex.: chegou um cliente novo, uma clínica com agenda no papel"></textarea><button class="btn" id="send">Enviar</button></div>' +
      '<label>Conversas existentes</label><select id="convList">' + state.conversations.map(function (c) { return '<option value="' + c.id + '"' + (c.id === conv.id ? ' selected' : '') + '>' + esc(c.title) + ' · ' + fmtDate(c.createdAt) + '</option>'; }).join('') + '</select></div>';
    paintMsgs(conv);
    main.querySelectorAll('[data-q]').forEach(function (el) { el.onclick = function () { quick(el.dataset.q, main); }; });
    main.querySelector('#send').onclick = function () { sendOrch(main); };
    main.querySelector('#inp').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendOrch(main); } });
    main.querySelector('#convList').onchange = function (e) {
      var c = convById(e.target.value);
      if (c.kind === 'projeto' || c.kind === 'etapa') { view = { name: 'project', id: c.projectId, tab: 'conversa', convId: c.id }; render(); }
      else { orch.convId = c.id; orch.flow = null; render(); }
    };
  }
  function paintMsgs(conv) {
    var box = document.getElementById('msgs'); if (!box) return;
    box.innerHTML = conv.messages.map(function (m) { return '<div class="msg ' + (m.role === 'user' ? 'user' : '') + '"><div class="who">' + esc(m.who || (m.role === 'user' ? 'Você' : 'Orquestrador')) + '</div>' + esc(m.text) + '</div>'; }).join('');
    box.scrollTop = box.scrollHeight;
  }
  function pushMsg(conv, role, text, who) { conv.messages.push({ role: role, text: text, who: who }); save(); paintMsgs(conv); }
  function quick(kind, main) {
    var conv = orchConv();
    if (kind === 'etapa') {
      main.querySelector('#stagePicker').innerHTML = '<div class="card"><h2>Qual etapa você precisa?</h2><p class="muted small">Escolha pela entrega — você não precisa saber o nome.</p><div class="stagegrid">' +
        C.STAGES.map(function (s) { return '<button class="stageopt" data-stage="' + s.n + '"><b>Etapa ' + s.n + ' · ' + esc(s.agent) + '</b><br>' + esc(s.title) + '<br><span class="muted small">Entrega: ' + esc(s.deliverable) + '</span></button>'; }).join('') + '</div></div>';
      main.querySelectorAll('[data-stage]').forEach(function (el) { el.onclick = function () {
        orch.flow = { kind: 'etapa', stageN: +el.dataset.stage, step: 'cliente' };
        pushMsg(conv, 'user', 'Preciso rodar só a etapa ' + el.dataset.stage + ' (' + C.stageByN(+el.dataset.stage).title + ').');
        pushMsg(conv, 'assistant', 'Etapa única com ' + C.stageByN(+el.dataset.stage).agent + ', sem abrir a fábrica toda. Para qual cliente é? Me diga o nome da empresa e, em uma frase, a necessidade.');
        render();
      }; });
      return;
    }
    if (kind === 'retomar') {
      var pend = state.projects.map(function (p) { var s = pendingStage(p); return s ? '• Etapa ' + s.n + ' (' + C.stageByN(s.n).title + ') do projeto ' + p.name + ' aguarda seu aceite.' : null; }).filter(Boolean);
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
    aiCall(C.ORCHESTRATOR_PROMPT, hist, null, 'orquestrador')
      .then(function (t) { pushMsg(conv, 'assistant', t); })
      .catch(function (e) { pushMsg(conv, 'assistant', 'Não consegui falar com a IA: ' + e.message + ' Você ainda pode usar os botões acima para criar cliente/projeto/etapa — a criação é local.'); })
      .then(function () { busy = false; });
  }

  /* ---------- Início (só alertas) ---------- */
  function vHome(main) {
    var alerts = [];
    state.projects.forEach(function (p) {
      var s = pendingStage(p); if (s) alerts.push({ warn: true, text: 'Etapa ' + s.n + ' (' + C.stageByN(s.n).title + ') do projeto <b>' + esc(p.name) + '</b> aguarda seu aceite.', pid: p.id });
      var nx = nextStage(p); if (!s && nx && acceptedCount(p) > 0) alerts.push({ text: 'Projeto <b>' + esc(p.name) + '</b>: próxima etapa é a ' + nx.n + ' (' + C.stageByN(nx.n).title + ').', pid: p.id });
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
        return '<div class="card pcard agentcard"><div class="agenthead"><div class="avatar">' + esc(s.agent.charAt(0)) + '</div><div class="seals">' + (pend ? '<span class="chip warn">Aceite pendente</span>' : '<span class="chip ok">Em dia</span>') + '<span class="chip">' + ps.length + ' projeto(s)</span></div>' +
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
    return '<div class="card pcard agentcard"><div class="agenthead"><div class="avatar">' + esc(s.agent.charAt(0)) + '</div><div class="seals">' +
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
    var done = acceptedCount(p), total = scopeCount(p), pct = total ? Math.round(done / total * 100) : 0;
    main.innerHTML = '<button class="btn secondary" id="back">← Todos os projetos</button>' +
      '<h1 style="margin-top:14px">' + esc(p.name) + '</h1><p class="muted">' + esc(cli ? cli.name : '') + ' · ' + esc(p.objective || '') + '</p>' +
      '<div class="progress"><i style="width:' + pct + '%"></i></div><p class="small muted">' + done + ' de ' + total + ' etapas aceitas · ' + pct + '%</p>' +
      '<div class="tabs">' + [['etapas', 'Etapas'], ['conversa', 'Conversa'], ['entregaveis', 'Entregáveis'], ['processos', 'Processos']].map(function (t) { return '<button data-tab="' + t[0] + '" class="' + (tab === t[0] ? 'active' : '') + '">' + t[1] + '</button>'; }).join('') + '</div><div id="tabBody"></div>';
    main.querySelector('#back').onclick = function () { view = { name: 'projects' }; render(); };
    main.querySelectorAll('[data-tab]').forEach(function (el) { el.onclick = function () { view.tab = el.dataset.tab; render(); }; });
    var body = main.querySelector('#tabBody');
    if (tab === 'etapas') tabStages(body, p);
    else if (tab === 'conversa') tabChat(body, p);
    else if (tab === 'entregaveis') tabDeliverables(body, p);
    else tabProcesses(body, p);
  }
  function stateChip(st) {
    return { pendente: '<span class="chip">Pendente</span>', executando: '<span class="chip brand">Executando…</span>', entregue: '<span class="chip warn">Aguarda seu aceite</span>', aceita: '<span class="chip ok">Aceita</span>', fora_do_escopo: '<span class="chip">Fora do escopo</span>' }[st] || st;
  }
  function tabStages(body, p) {
    var sel = view.stageN || (pendingStage(p) || nextStage(p) || p.stages[0]).n;
    var stage = C.stageByN(sel), slot = p.stages[sel - 1];
    var prevOk = sel === 1 || p.kind === 'etapa' || p.stages[sel - 2].state === 'aceita' || p.stages[sel - 2].state === 'fora_do_escopo';
    body.innerHTML = '<div class="cols"><div class="steplist">' + p.stages.map(function (s) {
        var st = C.stageByN(s.n);
        return '<button class="step ' + (s.n === sel ? 'active' : '') + '" data-stage="' + s.n + '"><div class="t">Etapa ' + s.n + ' · ' + esc(st.title) + '</div><div class="d">' + esc(st.agent) + ' — ' + esc(st.role) + '<br>Entrega: ' + esc(st.deliverable) + '</div><div style="margin-top:6px">' + stateChip(s.state) + '</div></button>';
      }).join('') + '</div>' +
      '<div class="card"><h2>Etapa ' + sel + ' de 12 — ' + esc(stage.title) + '</h2><p class="muted small">' + esc(stage.agent) + ' · ' + esc(stage.role) + ' · Entregável: ' + esc(stage.deliverable) + '</p>' +
      (slot.doc ? '<div class="tabs"><button data-dtab="doc" class="' + ((view.dtab || 'doc') === 'doc' ? 'active' : '') + '">Documento</button><button data-dtab="qual" class="' + (view.dtab === 'qual' ? 'active' : '') + '">Qualidade (JEV)</button><button data-dtab="hist" class="' + (view.dtab === 'hist' ? 'active' : '') + '">Histórico</button></div><div id="docBody"></div>'
        : '<p class="muted">Nenhuma entrega ainda nesta etapa.</p>') + '</div>' +
      '<div class="card"><h2>Aceite humano</h2><p class="small muted">A IA propõe e documenta; a JEV valida; o aceite de cada entrega é sempre seu.</p>' +
      (slot.state === 'entregue' ? '<button class="btn green" id="accept" style="width:100%">✓ Aceitar entrega (v' + slot.doc.version + ')</button><button class="btn secondary" id="redo" style="width:100%;margin-top:8px">Pedir revisão ao especialista</button>'
        : slot.state === 'aceita' ? '<div class="alert ok">Etapa aceita por você.</div><button class="btn secondary" id="redo" style="width:100%">Reexecutar (nova versão)</button>'
        : slot.state === 'fora_do_escopo' ? '<p class="muted small">Fora do escopo deste projeto de etapa única.</p>'
        : '<button class="btn" id="run" style="width:100%" ' + (prevOk ? '' : 'disabled') + '>▶ Executar com ' + esc(stage.agent) + '</button>' + (prevOk ? '' : '<p class="small muted">Aceite a etapa anterior para liberar.</p>')) +
      (slot.doc ? '<button class="btn secondary" id="export" style="width:100%;margin-top:8px">Exportar documento (.md)</button>' : '') + '</div></div>';
    body.querySelectorAll('[data-stage]').forEach(function (el) { el.onclick = function () { view.stageN = +el.dataset.stage; view.dtab = 'doc'; render(); }; });
    var run = body.querySelector('#run'); if (run) run.onclick = function () { runStage(p, sel); };
    var redo = body.querySelector('#redo'); if (redo) redo.onclick = function () { runStage(p, sel); };
    var acc = body.querySelector('#accept'); if (acc) acc.onclick = function () {
      slot.state = 'aceita'; slot.acceptedAt = Date.now(); p.updatedAt = Date.now();
      if (stage.process && p.processes[stage.process]) p.processes[stage.process].validated = true;
      save(); view.stageN = Math.min(12, sel + 1); render();
    };
    var exp = body.querySelector('#export'); if (exp) exp.onclick = function () {
      download(p.name.replace(/\s+/g, '-') + '-etapa-' + sel + '.md', '# ' + stage.title + '\n\n' + state.brand.name + ' · Projeto ' + p.name + '\n\n' + slot.doc.body + '\n\n---\nProduto Consult Services Tecnologia');
    };
    if (slot.doc) {
      var db = body.querySelector('#docBody'), dt = view.dtab || 'doc';
      body.querySelectorAll('[data-dtab]').forEach(function (el) { el.onclick = function () { view.dtab = el.dataset.dtab; render(); }; });
      if (dt === 'doc') db.innerHTML = '<div class="doc">' + md(slot.doc.body) + '</div>' + (slot.doc.graph ? '<h3>Fluxo desenhado (' + slot.doc.graph.mode + ')</h3>' + flowSvg(slot.doc.graph) : '');
      else if (dt === 'qual') {
        var j = slot.doc.jev;
        db.innerHTML = '<p class="small muted">Validação local + parecer JEV (' + (j.fonte === 'ia' ? 'via IA' : 'local') + '). Leia os pontos de atenção antes de decidir.</p>' +
          '<table class="plain"><tr><th>Critério</th><th>Estado</th><th>Detalhe</th></tr>' +
          j.criterios.map(function (c) { return '<tr><td>' + esc(c.criterio) + '</td><td>' + (c.estado === 'atendido' ? '<span class="chip ok">Atendido</span>' : c.estado === 'falha' ? '<span class="chip bad">Falha</span>' : '<span class="chip warn">Atenção</span>') + '</td><td class="small">' + esc(c.detalhe) + '</td></tr>'; }).join('') + '</table>' +
          '<h3>Checks locais</h3><table class="plain">' + slot.doc.checks.map(function (c) { return '<tr><td>' + esc(c.label) + '</td><td>' + (c.state === 'atendido' ? '<span class="chip ok">OK</span>' : '<span class="chip bad">Falha</span>') + '</td><td class="small">' + esc(c.detail) + '</td></tr>'; }).join('') + '</table>' +
          '<div class="alert"><b>Parecer JEV:</b> ' + esc(j.parecer) + '</div>';
      } else db.innerHTML = slot.history.length ? slot.history.map(function (h) { return '<p class="small">Versão ' + h.version + ' · ' + fmtDate(h.createdAt) + ' · ' + esc(h.agent) + '</p>'; }).join('') : '<p class="muted small">Sem versões anteriores. Versão atual: ' + slot.doc.version + '.</p>';
    }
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
      var st = C.stageByN(s.n);
      return '<div class="card pcard agentcard"><div class="agenthead"><div class="avatar">' + esc(s.agent.charAt(0)) + '</div><div class="seals">' + stateChip(s.state) + '<span class="chip">v' + s.doc.version + '</span></div><h3>Etapa ' + s.n + ' · ' + esc(st.deliverable) + '</h3>' +
        '<div class="muted small">' + esc(st.agent) + ' · ' + fmtDate(s.doc.createdAt) + ' · JEV: ' + s.doc.jev.atencao + ' ponto(s) de atenção</div>' +
        '<div class="foot"><button class="btn secondary" data-go="' + s.n + '">Abrir</button><button class="btn secondary" data-exp="' + s.n + '">Exportar .md</button></div></div>';
    }).join('') + '</div>' : '<p class="muted">Nenhum entregável ainda. Execute uma etapa para gerar a primeira entrega.</p>';
    body.querySelectorAll('[data-go]').forEach(function (el) { el.onclick = function () { view.tab = 'etapas'; view.stageN = +el.dataset.go; render(); }; });
    body.querySelectorAll('[data-exp]').forEach(function (el) { el.onclick = function () { var s = p.stages[+el.dataset.exp - 1]; download(p.name.replace(/\s+/g, '-') + '-etapa-' + s.n + '.md', '# ' + C.stageByN(s.n).title + '\n\n' + s.doc.body + '\n\n---\nProduto Consult Services Tecnologia'); }; });
  }
  function tabProcesses(body, p) {
    var mode = view.procMode || 'AS IS';
    var proc = p.processes[mode];
    body.innerHTML = '<div class="tabs">' + ['AS IS', 'TO BE'].map(function (m) { return '<button data-mode="' + m + '" class="' + (mode === m ? 'active' : '') + '">' + m + (p.processes[m] ? (p.processes[m].validated ? ' ✓ validado' : ' · rascunho') : '') + '</button>'; }).join('') + '</div>' +
      (proc ? '<div class="card"><h2>' + esc(proc.graph.title) + '</h2><p class="muted small">' + (proc.validated ? 'Validado por você no aceite da etapa.' : 'Rascunho — revisão humana obrigatória. Aceite a etapa correspondente para validar.') + '</p>' +
        flowSvg(proc.graph) +
        '<div class="toolbar"><button class="btn" id="editBpmn">Editar no editor BPMN</button><button class="btn secondary" id="expBpmn">Exportar .bpmn</button><button class="btn secondary" id="expJson">Exportar JSON</button></div>' +
        '<div id="bpmnWrap" style="display:none"><div id="bpmnCanvas"></div><div class="toolbar"><button class="btn green" id="saveBpmn">Salvar alterações do editor</button><span class="small muted">Salvar mantém como rascunho até novo aceite.</span></div></div></div>'
        : '<div class="card"><p class="muted">Nenhum modelo ' + mode + ' ainda. Execute a etapa ' + (mode === 'AS IS' ? '3' : '6') + ' para gerar o fluxo desenhado.</p></div>');
    body.querySelectorAll('[data-mode]').forEach(function (el) { el.onclick = function () { view.procMode = el.dataset.mode; render(); }; });
    if (!proc) return;
    body.querySelector('#expBpmn').onclick = function () { download(mode.replace(' ', '-') + '-' + p.name.replace(/\s+/g, '-') + '.bpmn', C.toBpmnXml(proc.graph), 'application/xml'); };
    body.querySelector('#expJson').onclick = function () { download(mode.replace(' ', '-') + '.json', JSON.stringify(proc.graph, null, 2), 'application/json'); };
    body.querySelector('#editBpmn').onclick = function () {
      var wrap = body.querySelector('#bpmnWrap'); wrap.style.display = '';
      if (!window.BpmnJS) { alert('Editor BPMN não carregou; use a exportação .bpmn.'); return; }
      var modeler = new window.BpmnJS({ container: '#bpmnCanvas' });
      modeler.importXML(C.toBpmnXml(proc.graph)).catch(function (e) { alert('Falha ao abrir no editor: ' + e.message); });
      body.querySelector('#saveBpmn').onclick = function () {
        modeler.saveXML({ format: true }).then(function (r) {
          proc.bpmnXml = r.xml; proc.validated = false; proc.at = Date.now(); p.updatedAt = Date.now(); save();
          alert('Alterações salvas como rascunho. O aceite da etapa valida o modelo.');
          render();
        });
      };
    };
  }

  /* ---------- Agentes ---------- */
  function vAgents(main) {
    main.innerHTML = '<h1>Agentes da Fábrica</h1><p class="muted">Um agente nomeado por etapa, com entregável próprio. Todos passam pela validação JEV e pelo seu aceite.</p>' +
      '<div class="alert ok"><b>Orquestrador</b> coordena a fábrica inteira: recebe o cliente novo, monta o plano, aciona cada agente na ordem certa e traz as entregas para o seu aceite. <button class="btn" id="talkOrch">Falar com o orquestrador</button></div>' +
      '<div class="grid cards agentgrid">' + C.STAGES.map(function (s) {
        return '<div class="card pcard agentcard"><div class="agenthead"><div class="avatar">' + esc(s.agent.charAt(0)) + '</div><div class="agentid"><h3>' + esc(s.agent) + '</h3><div class="muted small">Etapa ' + s.n + ' · especialista</div></div><span class="chip brand">Etapa ' + s.n + ' de 12</span></div>' +
          '<div><b>' + esc(s.title) + '</b><div class="muted small">' + esc(s.role) + '</div></div>' +
          '<div class="delivers"><span>Entrega</span>' + esc(s.deliverable) + '</div>' +
          '<div class="foot"><span class="small muted">' + s.criteria.length + ' critérios JEV</span><button class="btn" data-run="' + s.n + '">Rodar só esta etapa</button></div></div>';
      }).join('') + '</div><p class="small muted">Rodar um agente sozinho é a etapa única: conversa isolada, validação JEV e aceite humano, sem abrir o projeto todo.</p>';
    main.querySelector('#talkOrch').onclick = function () { view = { name: 'orchestrator' }; render(); };
    main.querySelectorAll('[data-run]').forEach(function (el) { el.onclick = function () { view = { name: 'orchestrator' }; render(); quick('etapa', document.getElementById('main')); }; });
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
      '<div class="toolbar"><button class="btn" id="saveKey">Usar nesta sessão</button><span class="chip ' + (apiKey ? 'ok' : 'warn') + '">' + (apiKey ? 'Chave ativa na sessão' : 'Sem chave') + '</span></div></div>' +
      '<div class="card"><h2>Uso de IA · últimos 7 dias</h2>' + usageChart() + '</div>' +
      '<div class="card"><h2>Whitelabel — marca da sua empresa</h2><p class="small muted">Envie a logo da empresa que usa o sistema: as cores são extraídas dela e o frontend inteiro assume a marca. A Consult fica só no crédito pequeno no canto inferior.</p>' +
      '<div class="brandpreview">' + (b.logo ? '<img src="' + b.logo + '" alt="Logo da empresa">' : '') + '<div><b>' + esc(b.name) + '</b><div class="small muted">' + esc(b.sub) + '</div><div class="swatches"><i style="background:' + b.c1 + '"></i><i style="background:' + b.c2 + '"></i><i style="background:' + b.c3 + '"></i></div></div></div>' + '<label>Nome exibido</label><input id="bname" value="' + esc(b.name) + '">' +
      '<label>Logo (PNG/JPG/WebP, até ~350 KB)</label><input type="file" id="blogo" accept="image/png,image/jpeg,image/webp">' +
      '<label>Cor principal</label><input type="color" id="c1" value="' + b.c1 + '">' +
      '<label>Cor secundária</label><input type="color" id="c2" value="' + b.c2 + '">' +
      '<label>Cor de apoio</label><input type="color" id="c3" value="' + b.c3 + '">' +
      '<div class="toolbar"><button class="btn" id="applyBrand">Aplicar marca</button><button class="btn secondary" id="resetBrand">Restaurar Consult</button></div>' +
      '<h3>Ver a transformação (exemplos fictícios)</h3><div class="toolbar">' + BRAND_EXAMPLES.map(function (x, i) { return '<button class="btn secondary" data-ex="' + i + '">' + esc(x.name) + '</button>'; }).join('') + '</div></div>' +
      '<div class="card"><h2>Dados locais</h2><p class="small muted">Tudo fica no localStorage deste navegador/máquina (fase de validação). Faça backup exportando.</p>' +
      '<div class="toolbar"><button class="btn secondary" id="expData">Exportar backup (.json)</button><button class="btn danger" id="wipe">Apagar dados locais</button></div></div></div>';
    main.querySelector('#saveKey').onclick = function () {
      var v = main.querySelector('#key').value.trim();
      if (v && v.indexOf('•') < 0) apiKey = v;
      state.model = main.querySelector('#model').value.trim() || state.model; save(); render();
      alert(apiKey ? 'Chave ativa só nesta sessão.' : 'Informe a chave.');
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
    main.querySelector('#expData').onclick = function () { download('fdn-backup.json', JSON.stringify(state, null, 2), 'application/json'); };
    main.querySelector('#wipe').onclick = function () { if (confirm('Apagar todos os dados locais da Fábrica neste navegador?')) { localStorage.removeItem(LS_KEY); location.reload(); } };
  }

  seed();
  render();
})();
