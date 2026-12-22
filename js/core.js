/* Fábrica de Negócios — núcleo puro (sem DOM), testável em Node e no navegador.
   Porta o operacional do app original: 12 etapas, contratos dos especialistas,
   validação local, parecer JEV, aceite humano e modelos AS IS/TO BE.
   Correção da etapa 6 (TO BE): o pipeline original rejeitava a proposta inteira
   por regras lexicais rígidas (prefixo literal "PROPOSTA:", casamento textual
   obrigatório com a lacuna, conflitos entre transformações) sem reparo — a IA
   propunha, a validação descartava e nada era entregue. Aqui o motor NORMALIZA
   o que é inequívoco (prefixo, caixa, ids), valida estrutura/conectividade/
   mudança concreta e devolve os erros para reparo pela IA (laço limitado). */
(function (root) {
  'use strict';

  var STAGES = [
    { n: 1, key: 'discovery', agent: 'Alice', role: 'Discovery / Analista de negócios', title: 'Entendimento inicial e organização da descoberta', deliverable: 'Documento de entendimento, limites, atores, dúvidas e plano de levantamento', scope: 'Consolidar objetivos, escopo, processos, problemas, responsabilidades, indicadores, alternativas tecnológicas, riscos e lacunas; distinguir fatos e hipóteses.', sections: ['Contexto e fatos', 'Objetivos e escopo', 'Necessidades e hipóteses', 'Riscos e lacunas', 'Próximos passos'], criteria: ['Fatos separados de hipóteses', 'Escopo e limites explícitos', 'Atores identificados', 'Lacunas registradas como perguntas', 'Plano de levantamento viável'] },
    { n: 2, key: 'validation', agent: 'Bruno', role: 'Validação com o cliente', title: 'Levantamento e validação do entendimento', deliverable: 'Registro de validação humana', scope: 'Registrar evidência e decisão humana sobre o entendimento; não presumir aceite ou ação externa.', sections: ['O que foi apresentado', 'Confirmações do cliente', 'Correções e divergências', 'Decisões registradas'], criteria: ['Evidência da validação registrada', 'Divergências explicitadas', 'Nenhum aceite presumido'] },
    { n: 3, key: 'asis', agent: 'Carla', role: 'Analista de Processos', title: 'Mapeamento do processo atual (AS IS)', deliverable: 'Mapa AS IS desenhado e validado', scope: 'Documentar fluxo atual, papéis, entradas, saídas, decisões e lacunas a partir da fonte humana, sem inventar atividades.', sections: ['Fluxo atual', 'Responsabilidades', 'Lacunas para validação'], criteria: ['Ações sustentadas pela fonte', 'Papéis e decisões identificados', 'Lacunas como perguntas'], process: 'AS IS' },
    { n: 4, key: 'diagnosis', agent: 'Diego', role: 'Especialista em Diagnóstico', title: 'Diagnóstico de causas e riscos', deliverable: 'Diagnóstico de causas e riscos', scope: 'Relacionar problemas, evidências, hipóteses de causa, impactos e riscos; propor verificações.', sections: ['Problemas', 'Causas hipotéticas', 'Riscos', 'Verificações'], criteria: ['Causalidade não afirmada sem evidência', 'Riscos específicos', 'Verificações propostas'] },
    { n: 5, key: 'governance', agent: 'Elisa', role: 'Especialista em Governança', title: 'Governança e responsabilidades', deliverable: 'Matriz de responsabilidades e controles', scope: 'Identificar partes interessadas, responsabilidades atuais e propostas, controles e decisões a validar.', sections: ['Responsabilidades (RACI)', 'Controles', 'Validações pendentes'], criteria: ['Responsabilidades coerentes', 'Controles adequados', 'Propostas marcadas como propostas'] },
    { n: 6, key: 'tobe', agent: 'Felipe', role: 'Analista de Processos', title: 'Desenho do processo futuro (TO BE)', deliverable: 'Mapa TO BE desenhado, com mudanças justificadas', scope: 'Desenhar o fluxo futuro a partir do AS IS validado e do diagnóstico, com papéis, controles, entradas, saídas e lacunas; toda mudança marcada como proposta condicionada à decisão humana.', sections: ['Fluxo futuro', 'O que muda e por quê', 'Responsabilidades', 'Lacunas e decisões pendentes'], criteria: ['Fluxo desenhado completo e conectado', 'Mudança concreta em relação ao AS IS', 'Cada mudança justificada', 'Nenhuma contratação ou aceite afirmado'], process: 'TO BE' },
    { n: 7, key: 'requirements', agent: 'Gabi', role: 'Analista de Requisitos', title: 'Requisitos da solução', deliverable: 'Catálogo de requisitos', scope: 'Especificar necessidades e requisitos de negócio, funcionais e não funcionais, com critérios de aceite e lacunas.', sections: ['Requisitos', 'Critérios de aceite', 'Lacunas'], criteria: ['Rastreabilidade dos requisitos', 'Critérios de aceite verificáveis', 'Necessidade confirmada separada de proposta'] },
    { n: 8, key: 'metrics', agent: 'Heitor', role: 'Analista de Dados', title: 'Indicadores de desempenho', deliverable: 'Catálogo de indicadores', scope: 'Definir objetivo, fórmula, fonte, periodicidade e responsável proposto de cada indicador; não inventar valores de referência.', sections: ['Indicadores', 'Fórmulas e fontes', 'Responsáveis e frequência'], criteria: ['Fórmula e cálculo definidos', 'Coleta viável', 'Sem baselines inventados'] },
    { n: 9, key: 'architecture', agent: 'Iris', role: 'Arquiteto de Soluções', title: 'Alternativas e viabilidade', deliverable: 'Estudo comparativo de alternativas', scope: 'Comparar melhorias de processo, recursos existentes e alternativas tecnológicas com critérios, riscos e decisão humana; sem assumir contratação.', sections: ['Alternativas', 'Critérios de comparação', 'Riscos', 'Decisão humana pendente'], criteria: ['Alternativas comparáveis', 'Restrições respeitadas', 'Decisão deixada ao humano'] },
    { n: 10, key: 'story', agent: 'João', role: 'Storytelling', title: 'Apresentação executiva', deliverable: 'Apresentação executiva do diagnóstico e das recomendações', scope: 'Consolidar evidências, processos, diagnóstico, indicadores e recomendações aprovadas; explicitar lacunas e decisões pendentes, sem afirmar aceite.', sections: ['Resumo executivo', 'Evidências', 'Recomendações', 'Decisões pendentes'], criteria: ['Narrativa fiel às evidências', 'Lacunas explicitadas', 'Nenhum aceite afirmado'] },
    { n: 11, key: 'implementation', agent: 'Karen', role: 'Gerente de Projetos', title: 'Planejamento das melhorias', deliverable: 'Plano de implementação', scope: 'Organizar ações, dependências, responsabilidades, critérios de aceite e decisões; não assumir prazos ou custos.', sections: ['Ações', 'Dependências', 'Critérios de aceite', 'Responsáveis'], criteria: ['Plano coerente', 'Dependências e aceite claros', 'Sem prazos inventados'] },
    { n: 12, key: 'report', agent: 'Laura', role: 'Status Report / Entrega final', title: 'Entrega final e acompanhamento', deliverable: 'Relatório de entrega e status', scope: 'Comunicar situação, entregas aprovadas e avanços confirmados; nenhum aceite presumido.', sections: ['Situação do projeto', 'Entregas aprovadas', 'Pendências e próximos passos'], criteria: ['Só avanços confirmados', 'Pendências claras', 'Próximos passos com responsável'] }
  ];

  // Existing projects keep their original numbered contracts; new projects use the validated local order.
  var LEGACY_STAGES = STAGES;
  function modern(n, old, changes) { return Object.assign({}, LEGACY_STAGES[old - 1], { n: n }, changes || {}); }
  STAGES = [
    modern(1,1),
    modern(2,3,{agent:'Caio',title:'Mapeamento do processo atual',deliverable:'Mapa AS IS textual e visual'}),
    modern(3,2,{agent:'Validação humana',role:'Validação humana',title:'Preparação visual e validação humana do AS IS',manual:'AS IS'}),
    modern(4,4,{agent:'Diana',title:'Diagnóstico causal e oportunidades'}),
    modern(5,8,{agent:'Eduardo',title:'Indicadores e necessidades de dados'}),
    modern(6,6,{agent:'Fernanda',deliverable:'Proposta de mapa TO BE textual e visual'}),
    modern(7,5,{agent:'Gabriel',title:'Responsabilidades e controles',criteria:['Fidelidade às fontes','Separação entre fatos e hipóteses','Coerência de responsabilidades','Adequação dos controles']}),
    modern(8,2,{agent:'Validação humana',role:'Validação humana',title:'Preparação visual e validação humana do TO BE',manual:'TO BE'}),
    modern(9,7,{agent:'Igor',title:'Requisitos, sistemas e recursos'}),
    modern(10,9,{agent:'Júlia',title:'Alternativas, recomendações e viabilidade'}),
    modern(11,11,{agent:'Gerente de Projetos'}),
    modern(12,10,{agent:'Laura',title:'Entrega final e apresentação executiva'})
  ];
  function projectStage(p,n) { return (p && p.workflowVersion === 2 ? STAGES : LEGACY_STAGES).find(s=>s.n===n); }
  function graphSignature(g) { return JSON.stringify(g); }
  function governanceNodes(g) { return g.nodes.filter(n=>n.type==='task'||n.type==='decision'); }
  function governanceRoles(g) { return Array.from(new Set(governanceNodes(g).map(n=>n.role).filter(Boolean).concat('A definir'))); }
  function validateGovernance(g, matrix) {
    var nodes=governanceNodes(g), roles=governanceRoles(g), errs=[];
    if(!Array.isArray(matrix)) return ['Matriz ausente'];
    var ids=new Set();
    matrix.forEach(r=>{
      if(!r || !nodes.some(n=>n.id===r.id) || ids.has(r.id)){errs.push('Nó inválido ou duplicado');return;}ids.add(r.id);
      if(!roles.includes(r.R)||!roles.includes(r.A)||!roles.includes(r.responsavel_controle)) errs.push(r.id+': papel fora do TO BE');
      if(!Array.isArray(r.C)||!Array.isArray(r.I)||[...(r.C||[]),...(r.I||[])].some(x=>!roles.includes(x)||x==='A definir'||x===r.R||x===r.A)||new Set([...(r.C||[]),...(r.I||[])]).size!==(r.C||[]).length+(r.I||[]).length)errs.push(r.id+': conflito C/I');
      ['controle','evidencia_esperada','criterio','escalonamento'].forEach(k=>{if(typeof r[k]!=='string'||!r[k].trim())errs.push(r.id+': '+k+' ausente');});
    });
    if(ids.size!==nodes.length)errs.push('Cobertura incompleta do TO BE');return errs;
  }
  function governanceRows(g,m,kind) {
    var ns=new Map(governanceNodes(g).map(n=>[n.id,n])), roles=governanceRoles(g);
    var label=r=>ns.get(r.id).name+' ('+r.id+')';
    if(kind==='raci')return {head:['Atividade / decisão',...roles],rows:m.map(r=>[label(r),...roles.map(x=>[['R',x===r.R],['A',x===r.A],['C',r.C.includes(x)],['I',r.I.includes(x)]].filter(z=>z[1]).map(z=>z[0]).join('/'))])};
    if(kind==='controls')return {head:['Atividade / decisão','Controle proposto','Responsável','Evidência esperada'],rows:m.map(r=>[label(r),r.controle,r.responsavel_controle,r.evidencia_esperada])};
    return {head:['Decisão','Alçada proposta','Critério a validar','Saídas do TO BE','Escalonamento'],rows:m.filter(r=>ns.get(r.id).type==='decision').map(r=>[label(r),r.A,r.criterio,g.edges.filter(e=>e.from===r.id).map(e=>(e.label||'Continuidade')+' → '+e.to).join('; '),r.escalonamento])};
  }
  function governanceMarkdown(g,m) {
    var sections=[['Responsabilidades (RACI)','raci'],['Controles','controls'],['Decisões e alçadas','decisions']];
    return '# Matriz proposta de responsabilidades e controles\n\nProposta para validação humana. A definir indica lacuna, não aprovação.\n\n'+sections.map(([title,kind])=>{var t=governanceRows(g,m,kind), clean=x=>String(x).replace(/\|/g,'\\|').replace(/\r?\n/g,' ');return '## '+title+'\n\n| '+t.head.map(clean).join(' | ')+' |\n| '+t.head.map(()=> '---').join(' | ')+' |\n'+t.rows.map(r=>'| '+r.map(clean).join(' | ')+' |').join('\n');}).join('\n\n')+'\n\n## Validações pendentes\nRevisar atribuições, controles, alçadas e exceções antes da validação final do TO BE.';
  }
  function governanceReady(p,slot) { var proc=p.processes['TO BE'];return !!(slot.doc&&slot.doc.matrix&&proc&&slot.doc.sourceGraph===graphSignature(proc.graph)&&!validateGovernance(proc.graph,slot.doc.matrix).length); }
  function canApprove(p,slot,stage) { if(!slot.doc||slot.state!=='entregue'||slot.doc.checks.some(c=>c.state==='falha'))return false;if(stage.key==='governance'&&p.workflowVersion===2&&p.kind!=='etapa'&&!governanceReady(p,slot))return false;return true; }
  function toCSV(t){return '\ufeff'+[t.head,...t.rows].map(r=>r.map(x=>{var v=String(x);if(/^[=+@-]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"';}).join(';')).join('\r\n');}
  function stageByN(n) { return STAGES.filter(function (s) { return s.n === n; })[0] || null; }
  function uid(p) { return (p || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function norm(s) { return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

  /* ---------- validação local do documento de uma etapa ---------- */
  function validateDocument(stage, doc) {
    var checks = [];
    var text = (doc && doc.body) || '';
    stage.sections.forEach(function (sec) {
      var found = norm(text).indexOf(norm(sec.split(' ')[0])) >= 0;
      checks.push({ code: 'SECAO', label: 'Seção: ' + sec, state: found ? 'atendido' : 'falha', detail: found ? 'Seção detectada no documento.' : 'Seção não detectada; presença não comprova qualidade, ausência exige correção.' });
    });
    checks.push({ code: 'EXTENSAO', label: 'Conteúdo substantivo', state: text.trim().length >= 300 ? 'atendido' : 'falha', detail: text.trim().length + ' caracteres.' });
    var proibido = /\b(cliente (já )?aprovou|compra aprovada|sistema (já )?(adquirido|contratado)|aceite confirmado)\b/i.test(text);
    checks.push({ code: 'SEM_ACEITE_PRESUMIDO', label: 'Nenhum aceite/contratação afirmado', state: proibido ? 'falha' : 'atendido', detail: proibido ? 'O texto afirma aceite ou contratação — proibido sem evidência humana.' : 'Sem afirmação de aceite.' });
    return checks;
  }

  /* ---------- JEV: parecer de qualidade (local ou via IA) ---------- */
  function jevLocal(stage, doc, checks) {
    var falhas = checks.filter(function (c) { return c.state === 'falha'; });
    var criterios = stage.criteria.map(function (c, i) {
      return { criterio: c, estado: falhas.length && i === 0 ? 'observacao' : 'atendido', detalhe: 'Avaliação local estrutural; parecer semântico completo exige a JEV via IA.' };
    });
    return { fonte: 'local', criterios: criterios, parecer: falhas.length ? 'Entrega com pontos de atenção: ' + falhas.map(function (f) { return f.label; }).join('; ') + '. A aprovação permanece humana.' : 'Estrutura íntegra para avaliação humana. A aprovação permanece humana.', atencao: falhas.length };
  }

  /* ---------- grafos de processo AS IS / TO BE ---------- */
  var NODE_TYPES = ['start', 'task', 'decision', 'end'];
  function normalizeGraph(g, mode) {
    if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) throw new Error('Modelo inválido: nodes/edges ausentes.');
    var aliases = { startEvent: 'start', endEvent: 'end', exclusiveGateway: 'decision', userTask: 'task', serviceTask: 'task', gateway: 'decision' };
    var map = {}, nodes = g.nodes.map(function (n, i) {
      var id = 'N' + (i + 1); map[String(n.id != null ? n.id : i + 1)] = id; map[String(i + 1)] = id;
      var ev = String(n.evidence || '').trim();
      if (mode === 'TO BE' && (n.type === 'task' || aliases[n.type] === 'task' || n.type === 'decision') && !/^PROPOSTA:/i.test(ev)) ev = 'PROPOSTA: ' + (ev || 'mudança proposta a validar com o responsável.');
      return { id: id, type: aliases[n.type] || (NODE_TYPES.indexOf(n.type) >= 0 ? n.type : 'task'), name: String(n.name || '').trim(), role: String(n.role || '').trim(), evidence: ev };
    });
    var edges = g.edges.map(function (e) {
      return { from: map[String(e.from != null ? e.from : e.from_position)], to: map[String(e.to != null ? e.to : e.to_position)], label: String(e.label || '') };
    }).filter(function (e) { return e.from && e.to && e.from !== e.to; });
    return { title: String(g.title || (mode + ' — processo')).slice(0, 200), mode: mode, nodes: nodes, edges: edges };
  }

  function validateGraph(g, mode, base) {
    var errors = [];
    if (g.nodes.length < 3) errors.push('Fluxo precisa de início, ao menos uma atividade e fim.');
    if (!g.nodes.some(function (n) { return n.type === 'start'; })) errors.push('Falta evento de início.');
    if (!g.nodes.some(function (n) { return n.type === 'end'; })) errors.push('Falta evento de fim.');
    var tasks = g.nodes.filter(function (n) { return n.type === 'task'; });
    if (!tasks.length) errors.push('Fluxo sem atividades.');
    tasks.forEach(function (n) { if (!n.name) errors.push('Atividade sem nome.'); if (!n.role) errors.push('Atividade sem responsável: ' + n.name); });
    var ids = {}; g.nodes.forEach(function (n) { ids[n.id] = 1; });
    g.edges.forEach(function (e) { if (!ids[e.from] || !ids[e.to]) errors.push('Conexão para elemento inexistente.'); });
    // conectividade: tudo alcançável a partir do início
    var start = g.nodes.filter(function (n) { return n.type === 'start'; })[0];
    if (start) {
      var seen = {}, queue = [start.id];
      while (queue.length) { var cur = queue.shift(); if (seen[cur]) continue; seen[cur] = 1; g.edges.forEach(function (e) { if (e.from === cur) queue.push(e.to); }); }
      g.nodes.forEach(function (n) { if (!seen[n.id]) errors.push('Elemento desconectado do fluxo: ' + (n.name || n.id)); });
    }
    if (mode === 'TO BE' && base) {
      var key = function (n) { return norm(n.name) + '|' + norm(n.role); };
      var a = tasks.map(key).sort().join(';'), b = base.nodes.filter(function (n) { return n.type === 'task'; }).map(key).sort().join(';');
      if (a === b) errors.push('TO BE idêntico ao AS IS: nenhuma mudança concreta nas atividades.');
    }
    return errors;
  }

  /* Compila atividades ordenadas (contrato simples) em grafo desenhável. */
  function compileActivities(title, mode, activities) {
    var nodes = [{ id: 'S', type: 'start', name: 'Início do recorte', role: '', evidence: '' }];
    activities.forEach(function (a, i) { nodes.push({ id: 'T' + (i + 1), type: a.decision ? 'decision' : 'task', name: a.name, role: a.role || '', evidence: a.evidence || '' }); });
    nodes.push({ id: 'E', type: 'end', name: 'Fim do recorte', role: '', evidence: '' });
    var edges = []; for (var i = 0; i < nodes.length - 1; i++) edges.push({ from: nodes[i].id, to: nodes[i + 1].id, label: '' });
    return normalizeGraph({ title: title, mode: mode, nodes: nodes, edges: edges }, mode);
  }

  /* Gera BPMN 2.0 XML com layout em grade (para o editor bpmn-js e exportação). */
  function esc(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function toBpmnXml(g) {
    var tag = { start: 'startEvent', end: 'endEvent', task: 'task', decision: 'exclusiveGateway' };
    var els = g.nodes.map(function (n) { return '    <bpmn:' + tag[n.type] + ' id="' + n.id + '" name="' + esc(n.name) + '" />'; }).join('\n');
    var flows = g.edges.map(function (e, i) { return '    <bpmn:sequenceFlow id="F' + (i + 1) + '" sourceRef="' + e.from + '" targetRef="' + e.to + '"' + (e.label ? ' name="' + esc(e.label) + '"' : '') + ' />'; }).join('\n');
    var perRow = 4, W = 150, H = 80, GX = 60, GY = 70;
    var pos = {};
    g.nodes.forEach(function (n, i) { var row = Math.floor(i / perRow), col = row % 2 ? perRow - 1 - (i % perRow) : i % perRow; pos[n.id] = { x: 80 + col * (W + GX), y: 80 + row * (H + GY) }; });
    var shapes = g.nodes.map(function (n) { var p = pos[n.id], w = n.type === 'task' ? W : 50, h = n.type === 'task' ? H : 50; return '      <bpmndi:BPMNShape id="' + n.id + '_di" bpmnElement="' + n.id + '"><dc:Bounds x="' + p.x + '" y="' + p.y + '" width="' + w + '" height="' + h + '" /></bpmndi:BPMNShape>'; }).join('\n');
    var edgeDi = g.edges.map(function (e, i) { var a = pos[e.from], b = pos[e.to]; return '      <bpmndi:BPMNEdge id="F' + (i + 1) + '_di" bpmnElement="F' + (i + 1) + '"><di:waypoint x="' + (a.x + 75) + '" y="' + (a.y + 40) + '" /><di:waypoint x="' + (b.x + 75) + '" y="' + (b.y + 40) + '" /></bpmndi:BPMNEdge>'; }).join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Defs_1" targetNamespace="http://consultservices.com.br/fdn">\n  <bpmn:process id="Process_1" name="' + esc(g.title) + '" isExecutable="false">\n' + els + '\n' + flows + '\n  </bpmn:process>\n  <bpmndi:BPMNDiagram id="Diagram_1"><bpmndi:BPMNPlane id="Plane_1" bpmnElement="Process_1">\n' + shapes + '\n' + edgeDi + '\n  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>\n</bpmn:definitions>';
  }

  /* ---------- prompts dos especialistas / orquestrador / JEV ---------- */
  function stagePrompt(stage, ctx) {
    return 'Você é ' + stage.agent + ', ' + stage.role + ', especialista da Fábrica de Negócios (Consult Services Tecnologia). ' +
      'Etapa ' + stage.n + ' de 12: ' + stage.title + '. Entregável: ' + stage.deliverable + '. Escopo: ' + stage.scope + ' ' +
      'Regras invioláveis: distinga fatos, hipóteses e propostas; nunca afirme aceite, contratação ou implantação; lacunas viram perguntas, não fatos negativos; não invente prazos, custos, métricas ou responsáveis como fato. ' +
      'Produza o documento em Markdown com exatamente estas seções (## título): ' + stage.sections.join('; ') + '. ' +
      (stage.process ? 'Além do documento, inclua o grafo do processo ' + stage.process + ' completo e conectado (início, atividades com responsável, decisões quando houver, fim), desenhável. ' : '') +
      'Contexto do cliente/projeto e entregas aprovadas anteriores vêm na mensagem do usuário.';
  }
  function jevPrompt(stage) {
    return 'Você é a JEV, validadora de qualidade da Fábrica de Negócios. Avalie o documento da etapa ' + stage.n + ' (' + stage.title + ') contra cada critério, sem reescrevê-lo. ' +
      'Critérios: ' + stage.criteria.join('; ') + '. Para cada um: estado (atendido|observacao|falha) e detalhe curto citando o trecho ou a ausência. ' +
      'Seja rigorosa: presença de seção não comprova qualidade; causalidade sem evidência, aceite presumido e números inventados são falha. Termine com um parecer de até 3 frases. A aprovação é sempre humana — nunca aprove.';
  }
  var ORCHESTRATOR_PROMPT = 'Você é o orquestrador da Fábrica de Negócios (Consult Services Tecnologia). Tudo começa na conversa com você: cliente novo com a fábrica completa (12 etapas), projeto novo ou etapa única. ' +
    'Converse em português, direto e consultivo. Colete o essencial (empresa, dor, objetivo) sem interrogatório longo; quando tiver o mínimo, proponha criar cliente e projeto e confirme antes. ' +
    'Nunca afirme aceite, contratação ou resultado. Você organiza o trabalho e aciona especialistas; cada entrega passa por validação JEV e aceite humano.';

  var api = { STAGES: STAGES, LEGACY_STAGES, projectStage, governanceNodes, governanceRoles, validateGovernance, governanceRows, governanceMarkdown, governanceReady, graphSignature, canApprove, toCSV, stageByN: stageByN, uid: uid, norm: norm, validateDocument: validateDocument, jevLocal: jevLocal, normalizeGraph: normalizeGraph, validateGraph: validateGraph, compileActivities: compileActivities, toBpmnXml: toBpmnXml, stagePrompt: stagePrompt, jevPrompt: jevPrompt, ORCHESTRATOR_PROMPT: ORCHESTRATOR_PROMPT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FDNCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
