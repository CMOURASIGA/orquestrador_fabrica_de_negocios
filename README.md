# Fábrica de Negócios — versão online

App web estático (HTML/CSS/JS, sem build) de consultoria assistida por IA da
Consult Services Tecnologia. Validação online primeiro: persistência em
`localStorage` (dados presos ao navegador/máquina) e chave de IA digitada pelo
usuário a cada sessão — nunca salva, nunca embutida no código. Banco de dados
fica para depois da validação.

## O que tem

- **Orquestrador como tela principal** (tela cheia): tudo nasce na conversa —
  cliente novo com a fábrica completa, projeto novo ou etapa única (as 12
  etapas clicáveis, sem precisar saber o nome).
- **12 etapas** com especialista nomeado, contrato, entregável, validação
  local + **parecer JEV** e **aceite humano obrigatório** por entrega.
- **Processos AS IS / TO BE desenhados** (SVG + editor BPMN bpmn-js vendorizado,
  exportação `.bpmn`/JSON). Etapa 6 corrigida: o pipeline original rejeitava a
  proposta TO BE inteira por regras lexicais rígidas sem reparo; aqui o motor
  normaliza o inequívoco, valida estrutura/conectividade/mudança concreta e
  devolve erros para reparo pela IA (laço limitado).
- **Início** só de alertas/pendências. **Clientes** consulta automática (busca
  + cards). **Projetos** em cards, filtros em lista suspensa, novo projeto em
  destaque no canto superior esquerdo, criação isolada. Conversas isoladas por
  projeto/etapa avulsa, com lista suspensa abaixo do chat. Tela **Agentes**.
- **Whitelabel da empresa usuária**: logo + nome em Configurações, cores
  extraídas da logo transformam o frontend; crédito pequeno
  "Produto Consult Services Tecnologia" no canto inferior.
- **Uso de IA** (tokens por dia/tipo) em Configurações.

## Rodar local

```bash
python3 -m http.server 8000
# abrir http://localhost:8000
```

Em Configurações, informe sua chave OpenAI (só na sessão) e o modelo
(padrão herdado do app original: `gpt-6.1-terra` — ajuste se necessário).

## Subir na Vercel

Site estático, sem build: importe o repositório na Vercel (framework preset
"Other", sem comando de build, diretório raiz) ou rode `vercel deploy` na
pasta. `vercel.json` já incluído. Nenhuma variável de ambiente é necessária —
a chave de IA é digitada na sessão pelo usuário.

## Testes

```bash
node tests/core.test.js
```

Suíte do núcleo (etapas, grafos AS IS/TO BE, correção da etapa 6, BPMN XML,
validação local, JEV). A suíte Python do app original foi executada à parte
na avaliação de 18/12/2026 (315 passaram, 17 erros — 14 por fixture ausente
no pacote-fonte, 1 por playwright ausente, 2 divergências teste×código).

## Limites assumidos nesta fase

- localStorage: sem backup automático, sem multiusuário, sem sincronização.
  Use "Exportar backup" em Configurações.
- Chave de IA no navegador da sessão: adequada à validação na própria
  máquina; produção multiusuário exige backend intermediando as chamadas.
- Repositório público: nunca commitar dados reais, chaves ou o banco local.

## Atualização 2.0.25 online

A persistência continua em `localStorage` (`fdn-online-v1`). Não é criado
banco externo e nenhum dado do ambiente local é publicado. Os projetos
anteriores mantêm a sequência original de etapas para preservar a
rastreabilidade; **novos projetos** seguem a ordem de 12 etapas da edição local,
com AS IS na etapa 2, validação humana na 3, TO BE na 6, governança na 7 e
validação humana do TO BE na 8.

- Orquestrador com conversa independente por agente, seletor pesquisável e
  conversas recentes.
- Etapas em cards, entregável em largura integral e decisão/qualidade em drawer.
- Matriz RACI, controles e decisões vinculados ao TO BE, edição, histórico e CSV.
- JEV explícito para a versão vigente, auditoria após aprovação e aceite humano
  com justificativa; falha de IA não gera parecer JEV fictício.
- AS IS/TO BE, comparação, zoom, navegação por arraste e exportação BPMN/JSON.
- Tema claro/escuro, menu recolhível, sessão de IA revogável, limite de consumo
  estimado e importação/exportação de backup.

O limite de consumo é estimado (US$ 1/M entrada e US$ 5/M saída), não é saldo
do provedor nem limite garantido de cobrança. A chave fica somente na memória
da página. O navegador envia dados diretamente ao provedor após autorização
da sessão; não use informações sensíveis nesse piloto.

A versão online é uma implementação web das funcionalidades validadas,
não um transplante do servidor Python/SQLite. Não inclui a infraestrutura do
servidor local, fila persistente de execução ou o mesmo motor de rúbricas;
a homologação visual e a inferência real online permanecem necessárias.
