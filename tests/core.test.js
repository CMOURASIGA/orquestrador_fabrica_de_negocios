const assert = require('assert');
const C = require('../js/core.js');
let n = 0; const ok = (cond, msg) => { assert(cond, msg); n++; };

// 12 etapas, agentes nomeados, critérios JEV
ok(C.STAGES.length === 12, '12 etapas');
ok(C.STAGES.every(s => s.agent && s.criteria.length >= 3 && s.sections.length >= 3), 'agente/critérios/seções');
ok(C.stageByN(6).process === 'TO BE' && C.stageByN(2).process === 'AS IS', 'etapas de processo');

// AS IS compilado e válido
const asis = C.compileActivities('AS IS Atendimento', 'AS IS', [
  { name: 'Registrar solicitação em planilha', role: 'Atendimento', evidence: 'registra em planilha' },
  { name: 'Consultar técnico por WhatsApp', role: 'Supervisor', evidence: 'consulta por WhatsApp' },
  { name: 'Coletar assinatura em papel', role: 'Técnico', evidence: 'assinatura em papel' }
]);
ok(C.validateGraph(asis, 'AS IS').length === 0, 'AS IS válido: ' + C.validateGraph(asis, 'AS IS'));

// TO BE: normalização do prefixo (correção da etapa 6 — antes rejeitava tudo)
const tobeRaw = { title: 'TO BE Atendimento', mode: 'TO BE', nodes: [
  { id: 'a', type: 'startEvent', name: 'Cliente solicita', role: '', evidence: '' },
  { id: 'b', type: 'userTask', name: 'Registrar solicitação no sistema', role: 'Atendimento', evidence: 'agenda centralizada substitui planilha' },
  { id: 'c', type: 'exclusiveGateway', name: 'Peça disponível?', role: 'Supervisor', evidence: '' },
  { id: 'd', type: 'task', name: 'Assinatura digital no aplicativo', role: 'Técnico', evidence: 'PROPOSTA: assinatura digital' },
  { id: 'e', type: 'endEvent', name: 'Serviço concluído', role: '', evidence: '' }
], edges: [ { from: 'a', to: 'b', label: '' }, { from: 'b', to: 'c', label: '' }, { from: 'c', to: 'd', label: 'Sim' }, { from: 'd', to: 'e', label: '' }, { from: 'c', to: 'e', label: 'Não' } ] };
const tobe = C.normalizeGraph(tobeRaw, 'TO BE');
ok(tobe.nodes.every(x => x.type !== 'task' || /^PROPOSTA:/.test(x.evidence)), 'prefixo PROPOSTA normalizado');
ok(C.validateGraph(tobe, 'TO BE', asis).length === 0, 'TO BE válido e diferente do AS IS');

// TO BE idêntico ao AS IS é rejeitado (mudança concreta continua exigida)
ok(C.validateGraph(C.normalizeGraph(JSON.parse(JSON.stringify(asis)), 'TO BE'), 'TO BE', asis).some(e => /idêntico/.test(e)), 'TO BE igual ao AS IS rejeitado');
// desconectado é rejeitado
const broken = C.normalizeGraph({ title: 'x', mode: 'AS IS', nodes: tobeRaw.nodes, edges: [{ from: 'a', to: 'b', label: '' }] }, 'AS IS');
ok(C.validateGraph(broken, 'AS IS').some(e => /desconectado/.test(e)), 'desconectado rejeitado');

// BPMN XML gerado
const xml = C.toBpmnXml(tobe);
ok(xml.includes('<bpmn:process') && xml.includes('exclusiveGateway') && xml.includes('BPMNDiagram'), 'BPMN XML');

// validação local + JEV local
const stage = C.stageByN(1);
const doc = { body: stage.sections.map(s => '## ' + s + '\n' + 'conteúdo substantivo '.repeat(20)).join('\n') };
ok(C.validateDocument(stage, doc).every(c => c.state === 'atendido'), 'documento íntegro');
const bad = C.validateDocument(stage, { body: 'O cliente aprovou e a compra aprovada.' });
ok(bad.some(c => c.code === 'SEM_ACEITE_PRESUMIDO' && c.state === 'falha'), 'aceite presumido barrado');
const jev = C.jevLocal(stage, doc, C.validateDocument(stage, doc));
ok(jev.criterios.length === stage.criteria.length && /humana/.test(jev.parecer), 'JEV local com aceite humano');

// prompts carregam contrato e regras
ok(/nunca afirme aceite/i.test(C.stagePrompt(C.stageByN(6))), 'prompt etapa 6');
ok(/nunca aprove/i.test(C.jevPrompt(stage)), 'prompt JEV não aprova');

console.log('OK — ' + n + ' verificações passaram');

// Local-compatible order and backward compatible contracts.
ok(C.stageByN(7).key==='governance' && C.stageByN(8).manual==='TO BE','governança depois do TO BE');
ok(C.projectStage({},5).key==='governance' && C.projectStage({},3).process==='AS IS','legado não renumerado');
ok(C.projectStage({workflowVersion:2},5).key==='metrics','novo planejamento');
const roles=C.governanceRoles(tobe);
const matrix=C.governanceNodes(tobe).map(n=>({id:n.id,R:n.role||'A definir',A:'A definir',C:[],I:[],controle:'Verificar execução',responsavel_controle:n.role||'A definir',evidencia_esperada:'Registro',criterio:'A definir',escalonamento:'A definir'}));
ok(C.validateGovernance(tobe,matrix).length===0,'matriz válida');
ok(C.validateGovernance(tobe,matrix.slice(1)).length>0,'não permite cobertura incompleta');
ok(C.validateGovernance(tobe,[{...matrix[0],A:'Papel inventado'},...matrix.slice(1)]).length>0,'rejeita papéis não vinculados');
ok(C.governanceRows(tobe,matrix,'raci').rows.length===matrix.length,'RACI estruturada');
ok(C.governanceRows(tobe,matrix,'controls').rows.length===matrix.length,'controles estruturados');
ok(C.governanceRows(tobe,matrix,'decisions').rows.length===1,'alçada com saídas');
const gp={workflowVersion:2,kind:'fabrica',processes:{'TO BE':{graph:tobe}}};
const slot={state:'entregue',doc:{matrix,sourceGraph:C.graphSignature(tobe),body:C.governanceMarkdown(tobe,matrix),checks:[]}};
ok(C.governanceReady(gp,slot)&&C.canApprove(gp,slot,C.stageByN(7)),'aceite humano permitido quando matriz coerente');
gp.processes['TO BE'].graph={...tobe,title:'Alterado'};
ok(!C.governanceReady(gp,slot)&&!C.canApprove(gp,slot,C.stageByN(7)),'mudança de fonte bloqueia aceite');
ok(C.toCSV({head:['A'],rows:[['=1+1']]}).includes(" '=1+1".trim()),'proteção de fórmula csv');
console.log('OK total:',n);
