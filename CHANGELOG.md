# Changelog

Todas as mudanças notáveis de `elo-agendor-mcp` estão documentadas neste arquivo.

## Tabela de versões e implantações Cloudflare

> IDs de versão Cloudflare e datas reconstruídos dos registros de implantação e progresso em [docs/history/](docs/history/README.md). Onde não houve commit isolado na árvore Git, o campo de commit reflete a consolidação registrada no histórico.

| Versão | Commit | ID de versão Cloudflare | Data | Resumo |
|---|---|---|---|---|
| `0.6.1` | `8ea6c6e` | `bd2fef54-1d1b-46b9-aad7-59519832795d` | 2026-12-10 | Leituras e escritas diretas do MCP esperam pelo orçamento compartilhado, `retryAfterSeconds` nos erros e `crm_update_*` enfileirados respondem `queued`; rollout 10/50/100% a partir do staging |
| `0.6.0` | `d1a3a2f` | `39172883-1e04-4e3b-9234-89a1442fe017` | 2026-12-10 | `automation_reconcile_operation` e hidratação do negócio pelo recibo de criação; rollout 10/50/100% a partir do staging |
| `0.5.2` | `e698703` | `9f040467-18f7-43ed-82c1-bd565c86b435` | 2026-12-08 | Etapa do negócio lida no formato aninhado do Agendor, na confirmação da mudança de etapa e na hidratação; rollout 10/50/100% a partir do staging |
| `0.5.1` | `762025c` | `7bf20dcc-ddcb-4347-b250-58dcfd6aae68` | 2026-12-08 | Demanda analisada em preview ganha negócio em `apply` e `oauth:login --manage --reuse-client`; rollout 10/50/100% a partir do staging |
| `0.5.0` | `e5185bb` | `ccdd79a2-73de-45a3-a438-cbf6e080ee25` | 2026-12-08 | Organização vinculada à pessoa do contato entra como candidata a cliente e o submit orienta escolher a empresa; rollout 10/50/100% a partir do staging |
| `0.4.1` | `916df2c` | `44d2c617-c78c-4ae4-8b6c-9c5184548dbd` | 2026-12-07 | Ids de mensagens do Chat fora de ordem em até 60 s deixam de derrubar a leitura (conversa 1358); rollout 10/50/100% a partir do staging |
| `0.4.0` | `eee133e` | `a28e1e44-49a4-4bf2-b6c1-cf362e4b75c9` | 2026-12-07 | Inclui a `0.3.0`, nunca publicada sozinha: direção numérica das mensagens do Chat, leitura e transcrição de anexos, escopo das ambiguidades, abordagem `renewal`, contatos ignorados e encerramento de não clientes; rollout 10/50/100% a partir do staging |
| `0.2.1` | `8e027f0` | `af5e44e5-5052-49ad-a8e6-bfe1eef83931` | 2026-11-20 | Atualização conjunta de `agents` 0.33.0 e do SDK do MCP 2.4.0, demais dependências e Actions v7; rollout 10/50/100% a partir do staging |
| `0.2.0` | `d1cf9af` | `0266825f-3774-49c2-a736-3ee1de9f409c` | 2026-11-20 | Taxonomia de erros (quebra para clientes MCP), logs operacionais, remoção de `/automation/chat-events`, configuração de implantação fora do Git e rollout gradual 10/50/100% a partir do staging só leitura |
| `0.1.7` | `9dedbfd` | `816fc83d-752a-405d-87f9-b9cd2c6b0b67` | 2026-11-10 *(commit em 2026-11-17)* | Diagnóstico de `deferred`, trava SQLite por trabalho (`preparation_locks`), status e auditoria de preparação |
| `0.1.6` | *(consolidado em `9dedbfd`)* | `198ce0f1-af14-48ed-986a-68ce04d7a323` | 2026-11-10 | Hotfix do parser de inboxes para coleções `payload`-only abaixo de 100 itens |
| `0.1.5` | *(consolidado em `9dedbfd`)* | `1903e692-2212-4f91-8813-409ac2b2929f` | 2026-11-10 | Validação completa do inventário de inboxes no discovery antes de listar conversas |
| `0.1.4` | *(consolidado em `9dedbfd`)* | `541d46f9-5ed0-477f-9a3e-edbb52eb01da` | 2026-11-10 | Preflight e descoberta incremental (`automation_preflight_sync`, `automation_discover_pending`) em `preview` |
| `0.1.3` | — | *(sem publicação registrada)* | — | Versão intermediária local não publicada entre `0.1.2` e `0.1.4` |
| `0.1.2` | `3bffd37` | `0f9e5f15-6a9b-43e4-a0b9-24aa250cab80` | 2026-11-06 *(commit em 2026-11-09)* | Renovação OAuth com validade de 24h (access) e 35 dias (`offline_access`) |
| `0.1.2` | *(consolidado em `3bffd37`)* | `c53c5538-4cd5-4e09-af92-b6cfc39cb00f` | 2026-11-03 | Correção de schema de metadados de anexos em snapshots de automação |
| `0.1.2` | *(consolidado em `3bffd37`)* | `2b260b00-f1af-4d3e-a4e6-08141ce8db24` | 2026-11-03 | Deploy com política remota `apply` v5 para inboxes `4101`/`4102` e `nativeCreatorDisabled=false` |
| `0.1.2` | *(anterior a `3bffd37`)* | `45325820-bd85-4545-805f-3ae124e288ac` | 2026-10-28 | Confiabilidade Chat → CRM e allowlist exata de redirect S3 para anexos |
| `0.1.2` | `1033c1b` / `56730e3` | `4da0255e-db66-4a85-a19d-346cf60d2ea3` | 2026-10-27 | Rollout técnico da automação com Durable Object, filas e catálogo ampliado (modo `disabled`) |
| `0.1.1` *(histórico 15 ferramentas)* | *(anterior a `2e0e80d`)* | `9a62a3b3-1750-484c-a811-6547efba2611` | Entre 2026-10-22 e 2026-10-26 | Adição das 3 ferramentas iniciais somente leitura do Agendor Chat (`chat:read`) |
| `0.1.0` *(OAuth)* | `d4efaa3` / `1a76ace` | `48f65d8d-d1b9-4d83-8102-e2f46f5b36e6` | 2026-10-21 | OAuth 2.1 via Cloudflare Access OIDC (PKCE S256, `OAUTH_KV`, JWKS `redirect: manual`) |
| `0.1.0` *(MVP)* | `fa4b908` | `7e6bdf1d-9f39-4435-959d-b000e1c0674f` | 2026-10-21 | Publicação inicial com leituras CRM e autenticação por token de teste (descontinuada) |

## [Não publicado]

- **`crm_retry_operation`** (nova ferramenta, `crm:create`, `crm:enrich` ou `crm:write`): retoma uma escrita direta (`crm_create_*`, `crm_enrich_*`, `crm_update_*`) parada em `review` ou `authorization_expired`, com o mesmo `operationId`, comando e `requestId`. Em 2026-12-11, 3 de 11 criações de negócio (propostas 1582, 1679 e 1722) esgotaram as tentativas antes da 0.6.2 e ficaram em `review` com `ATTEMPTS_EXHAUSTED`, sem a marcação `COMMAND_NEVER_SENT`. Repetir o pedido devolvia a operação parada, e `automation_reconcile_operation` só lê, então não havia como terminá-las. A ferramenta só reenvia quando prova que nenhuma tentativa anterior chegou ao CRM:
  - o ledger mostra que o comando nunca foi enviado;
  - numa criação cujo envio nunca teve resposta, a listagem completa não tem registro que possa ser dela: negócios e tarefas do mesmo pai com o mesmo título/texto, ou empresas e pessoas criadas desde 1 h antes da operação com o mesmo nome, o mesmo CNPJ (empresas) ou o mesmo e-mail (pessoas);
  - numa atualização (`crm_enrich_*`, `crm_update_*`), o registro ainda não mostra os campos pedidos e não foi alterado desde 1 h antes da operação. Se já mostra os campos, a operação é aplicada sem reenvio.
  Se a listagem encontra candidatos, ou o registro foi alterado depois, nada é enviado e eles voltam em `possibleEffects`. Escrita que o Agendor respondeu é só reconciliada por leitura. Sem essa prova (listagem com mais de 500 registros, registro sem `updatedAt`), a operação continua em revisão. A nova tentativa passa por lease, plano e autorização novos, como uma escrita nova, e entra na auditoria como `operation_retried`.
- **Reconciliação espera o orçamento compartilhado**: `automation_reconcile_operation` e `automation_get_operation` liam o CRM sem esperar o orçamento (4 reservas a cada `10 s`). Uma operação com mais comandos para conferir do que cabem numa janela terminava sempre com `RECONCILIATION_READ_DEFERRED`. Agora cada leitura espera até `10 s`, como as leituras interativas da 0.6.1.
- **Reconciliação só confere comandos enviados**: `automation_get_operation` conferia também comandos ainda não enviados de uma operação `uncertain`, e a dependência não confirmada aparecia como `RECONCILIATION_READ_DEFERRED`. Agora ignora esses comandos; com os enviados comprovados, a operação volta para `queued` e a fila envia o restante. Em `automation_reconcile_operation`, um comando que a operação nem chegou a reservar aparece como `COMMAND_NOT_DISPATCHED`, e não mais como `COMMAND_OWNED_BY_OTHER_OPERATION`.
- **Trava liberada quando `automation_get_operation` manda uma escrita direta para revisão**: antes só a fila e a própria escrita liberavam a empresa.

## [0.6.2] — 2026-12-11

- **`test:contract` volta a chamar o Agendor**: os testes de contrato do CRM e do Chat criavam o cliente sem o binding `AUTOMATION_STATE` e falhavam todos com `Shared request budget unavailable.` antes de qualquer requisição. Agora recebem o binding do Worker de teste e aguardam o orçamento compartilhado como as leituras interativas do MCP (`INTERACTIVE_BUDGET_MAX_WAIT_MS`), em vez de falhar quando a janela de 4 reservas a cada `10 s` se esgota. Nenhum código de `src/` mudou.
- **`verify:mcp` aceita `automation_reconcile_operation`**: a ferramenta publicada na `0.6.0` não estava na lista de ferramentas conhecidas do script, que falhava com `Unexpected MCP tool is exposed.` contra a produção. Um teste em `test/docs-tools.test.mjs` passa a exigir que toda ferramenta de [docs/tools.md](docs/tools.md) esteja nessa lista.

- **Confirmação de escrita pelo formato real do Agendor**: a conferência por `GET` depois de uma escrita (e a reconciliação) comparava cada campo enviado com o campo de mesmo nome na leitura, mas o Agendor V3 devolve outro formato. Por isso escritas aplicadas no CRM ficavam `uncertain` e depois em revisão com `UPSTREAM_EFFECT_NOT_UNIQUELY_PROVEN`, e `automation_reconcile_operation` também não conseguia encerrá-las. Isso foi visto em 2026-12-11 em 4 negócios criados por `crm_create_deal` com `ownerUser`. A comparação agora reconhece:
  - em negócios, `ownerUser` lido como `owner.id`;
  - em tarefas, `due_date`/`assigned_users` lidos como `dueDate`/`assignedUsers[].id`, e `type` lido como rótulo (`WhatsApp`, `Reunião`);
  - em empresas e pessoas, `address` lido com chaves camelCase;
  - datas com fuso comparadas pelo instante, não pelo texto;
  - `customFields` lidos com `withCustomFields=true` e comparados pela chave do campo;
  - `crm_update_deal_stage` comparado pela sequência da etapa (antes, pelo ID da etapa, o que nunca coincidia).
  Campos que o Agendor não devolve no mesmo valor continuam sem confirmar a escrita, por exemplo `address.city` (lido como nome) e campos personalizados identificados por ID numérico.
- **`crm_get_task` volta a funcionar**: o cliente esperava a tarefa dentro de `task_entity`, como diz a documentação da API, mas o Agendor V3 responde `{ data: tarefa }`. Toda leitura falhava com `UPSTREAM_INVALID_RESPONSE`, e por isso nenhuma criação ou atualização de tarefa era confirmada. Os dois formatos passam a ser aceitos.
- **Erros de estado deixam de aparecer como indisponibilidade**: recusas internas do Durable Object chegavam ao cliente MCP como `UPSTREAM_UNAVAILABLE` `503` "Service temporarily unavailable.", com `retryable: true`. Em 2026-12-11, criações de negócio para uma empresa que já tinha outra operação em andamento receberam esse erro repetidamente. Agora o código corresponde à causa:
  - `WORK_BUSY` (outra operação segura o mesmo cliente) vira `CONFLICT` `409`, com nova tentativa permitida;
  - `IDEMPOTENCY_CONFLICT` vira `CONFLICT` `409`, sem nova tentativa;
  - `AUTHORIZATION_EXPIRED` vira `WORK_STALE` `409`, sem nova tentativa.
- **Comandos recusados antes do envio dizem isso**: quando as 5 tentativas de um comando são recusadas pelo orçamento compartilhado ou por `429` do Agendor, a operação vai para revisão com `ATTEMPTS_EXHAUSTED` e `COMMAND_NEVER_SENT`. Novas chamadas com o mesmo `requestId` devolvem `COMMAND_NEVER_SENT` em vez do genérico `COMMAND_REQUIRES_REVIEW`. `automation_reconcile_operation` também responde `COMMAND_NEVER_SENT` e não marca o comando como de efeito não comprovado. Isso prova que nada chegou ao CRM, então o operador pode repetir a escrita com um novo `requestId` sem risco de duplicar. Comandos esgotados antes desta versão não têm a marcação.
- **Trava da empresa liberada quando a escrita direta termina**: uma escrita direta (`crm_create_*`, `crm_enrich_*`, `crm_update_*`) reserva o cliente por até 10 min. Antes, a trava só era liberada quando a operação era aplicada. Uma operação em revisão ou com autorização expirada bloqueava a empresa pelos 10 min, e outras escritas para ela falhavam com `503` (a partir desta versão, `CONFLICT` `409`). Em 2026-12-11, isso bloqueou 4 de 11 criações de negócio para empresas repetidas. Agora revisão e autorização expirada também liberam a trava, inclusive quando o resultado vem da fila. `queued` e `uncertain` continuam com a trava, porque a fila ainda envia ou reconcilia.
- **Leituras de conferência das escritas diretas esperam o orçamento**: a leitura da empresa ou pessoa antes do envio e a leitura do registro depois do envio passam a esperar uma janela inteira do orçamento compartilhado (`10 s`) em vez de falhar na hora. Antes, uma leitura adiada logo depois de um `POST` aplicado deixava a escrita `uncertain` com `POST_WRITE_READ_DEFERRED`. A leitura depois do envio continua dentro do prazo de `30 s` do envio reservado.

## [0.6.1] — 2026-12-10

- **Leituras interativas esperam pelo orçamento compartilhado**: as ferramentas MCP de leitura do CRM (`crm_get_*`, `crm_search_*`, `crm_list_tasks`, `crm_find_person_by_email`, `crm_get_configuration`) e do Chat (`chat_*`) passam a aguardar o `retryAt` devolvido pelo gate do DO, até uma janela de `10 s` e no máximo 4 novas tentativas, em vez de falhar na hora com `UPSTREAM_RATE_LIMITED` (HTTP `429`). Num teste no MCP de produção em 2026-12-10, 6 leituras de CRM em paralelo resultaram em 4 sucessos e 2 erros `429` do próprio orçamento (`4` reservas a cada `10 s` por produto), não do Agendor. O mesmo teste mostrou listagens do Chat encerrando com cobertura parcial (`read_deferred`). O limite de 4 reservas não mudou; tentativas rejeitadas continuam sem consumir reserva. Preparação, discovery e fila mantêm o comportamento anterior (`deferred` com `retryAt` ou reagendamento).
- **Escritas diretas também esperam**: `crm_create_*`, `crm_enrich_*`, `crm_update_task` e os 4 `crm_update_*` legados aguardam o orçamento por até `10 s` nas leituras de catálogo, antes de reservar o comando. No envio ao CRM, a espera é de até `5 s`, porque acontece depois de o executor reservar o envio, cujo prazo de recuperação é de `30 s`. Se a requisição for cancelada durante a espera, o comando continua tratado como não enviado e é reagendado, nunca marcado como incerto.
- **`crm_update_*` legados enfileirados**: quando o orçamento adia o envio, a ferramenta devolve `{ id, updatedFields, state: "queued", operationId, message }` em vez do erro `503` "Update requires reconciliation or review; do not blindly repeat it.". A fila aplica a alteração depois com o mesmo comando, e o agente não deve repeti-la. Resultado aplicado continua `{ id, updatedFields }`; `review` e `uncertain` continuam como erro.
- **`retryAfterSeconds` no erro das ferramentas**: o corpo `error` de uma ferramenta MCP passa a incluir `retryAfterSeconds` quando o servidor sabe quando tentar de novo (orçamento compartilhado ou `Retry-After` do Agendor). Antes o valor era calculado e descartado, então o agente repetia a chamada dentro da mesma janela. O `Retry-After` HTTP de um `429` usa esse valor quando existe; o padrão continua `10`.

## [0.6.0] — 2026-12-10

- **`automation_reconcile_operation`** (nova ferramenta, `automation:manage`, `chat:read`, `crm:read`): reverifica só por leitura uma operação em `review` do mesmo ator, sem enviar escrita ao CRM. Só os comandos já enviados são conferidos. Com todos comprovados, a operação vira `applied`, a revisão da operação é fechada, a auditoria registra `operation_reconciled` e o contexto é publicado (`contextPublished` informa se foi). Antes, uma operação em revisão não tinha caminho de volta: no piloto da conversa 1589, a mudança de etapa feita com sucesso ficou em revisão pelo bug de leitura corrigido na 0.5.2, e o cliente parou de avançar.
- **Hidratação do negócio pelo recibo de criação**: a preparação passa a ler o negócio de uma demanda sem `dealRef` quando o comando `deal:<demandId>` está confirmado com referência ao CRM. Antes, se a operação que criou o negócio terminasse em revisão, o contexto não era publicado, a demanda não recebia `dealRef` e o ciclo seguinte parava em `DEAL_SNAPSHOT_MISMATCH`.

## [0.5.2] — 2026-12-08

- **Confirmação da mudança de etapa**: o Agendor recebe a etapa como `{ funnel, dealStage }` (ID do funil e sequência), mas devolve na leitura `dealStage: { id, sequence, funnel: { id } }`, sem `funnel` no primeiro nível. O Elo comparava a leitura com o formato de escrita, então toda mudança de etapa feita com sucesso terminava em revisão com `UPSTREAM_EFFECT_NOT_UNIQUELY_PROVEN` (piloto da conversa 1589, negócio 47588513). Agora a confirmação compara `dealStage.sequence` e `dealStage.funnel.id`.
- **Funil de negócio existente**: a hidratação lia o funil de `funnel` no primeiro nível do negócio, campo que o Agendor não devolve, e ficava sem funil e etapa para negócios já existentes. Agora lê de `dealStage.funnel`.

## [0.5.1] — 2026-12-08

- **Demanda analisada em preview ganha negócio em `apply`**: a análise em `preview` registra a demanda sem negócio. Quando a mesma conversa voltava em `apply`, o Elo reconhecia a demanda como existente, esperava o negócio dela no snapshot e mandava o plano para revisão com `DEAL_SNAPSHOT_MISMATCH`, sem criar nada (piloto da conversa 1589, depois do ensaio em preview). Agora a demanda conhecida que nunca teve negócio nem comando `deal:<demandId>` reservado gera o `create_deal`, com as mesmas regras de demanda nova (pedido explícito, funil, etapa). Demanda com negócio, ou com comando de negócio já reservado, continua exigindo o negócio no snapshot.

- **`oauth:login -- --manage --reuse-client`**: faz o login de gestão no cliente OAuth da sessão de verificação, reaproveitando o `client_id` e a porta do callback local gravados em `.tooling/oauth-login-url.txt`, sem registrar outro cliente. Revisões e trabalhos pertencem ao cliente que os criou; sem essa opção, a sessão `--manage` (cliente novo) não via nem resolvia as revisões abertas pela sessão de preview. A URL gravada precisa ser deste servidor e ter callback `http://127.0.0.1:<porta>/callback`.

## [0.5.0] — 2026-12-08

- **Organização do contato como cliente**: quando o contato do Chat tem vínculo nativo verificado com uma pessoa do CRM e essa pessoa está ligada a uma organização, a preparação lê a organização (uma requisição a mais ao CRM) e a oferece como candidata verificada, junto com a pessoa. A análise pode então escolher a organização, que é o caso comum (negócio na empresa); a pessoa fica para serviços a pessoa física, como passa a dizer a descrição de `automation_submit_analysis`. Antes só a pessoa era candidata, e o negócio da conversa 1589 seria criado na pessoa em vez da empresa. Organização ilegível ou com id diferente deixa só a pessoa.

- **`oauth:login -- --manage`**: nova opção para o responsável alterar a política por `automation_update_policy`. Pede `automation:manage` e `crm:create`, `crm:enrich` e `crm:write` (necessários para pôr essas capacidades na política), sem `offline_access`, então a sessão expira em 24 h sem renovação. Grava em `.tooling/oauth-session-manage.json` e `.tooling/oauth-login-url-manage.txt`, sem substituir a sessão usada pelos scripts de verificação. Antes, nenhum script pedia `automation:manage`.

## [0.4.1] — 2026-12-07

- **Mensagens com ids fora de ordem (correção)**: o Agendor Chat filtra `messages?after=` por id, mas ordena por `created_at`, e mensagens gravadas no mesmo instante podem vir com os ids trocados. Na conversa 1358 de produção, a atividade "Assistente Comercial atribuiu a si mesmo esse atendimento" (86083132) e a resposta 86083133 têm o mesmo `created_at` e vinham nessa ordem invertida, e a leitura caía com `UPSTREAM_INVALID_RESPONSE` ("Chat message cursor did not advance"). Agora inversões de até 60 segundos são aceitas e a página sai ordenada por id; inversões maiores, horário que volta na ordem do upstream e ids repetidos continuam falhando fechado. Em página cheia, `continuation.after` passa a parar antes do último minuto da página, e a página seguinte pode repetir mensagens, deduplicadas por id na preparação (`chat_list_messages` avisa na descrição).

## [0.4.0] — 2026-12-07

- **Publicação conjunta**: a `0.3.0` não chegou a ser publicada; esta versão leva a produção as mudanças da `0.3.0` e as listadas abaixo.
- **Direção das mensagens do Chat (correção)**: o adaptador passa a mapear o `message_type` numérico que a API real envia (enum herdado do Chatwoot: `0` entrada, `1` saída, `2` atividade, `3` template automático de saída) para `direction`. Antes só os valores em texto eram aceitos e, em produção, toda mensagem chegava como `unknown`, o que fazia o planner descartar qualquer evento da equipe (preparação, proposta enviada) e impedia o avanço de etapa. Valores fora do enum continuam `unknown`.
- **Escopo das ambiguidades (contrato de `automation_submit_analysis`)**: cada ambiguidade aceita `scope` opcional. `customer` (padrão sem `clientKey`) mantém o bloqueio de identidade e de todas as demandas; `demand` (padrão com `clientKey`, que passa a ser obrigatório e precisa existir em `demands`) bloqueia só aquela demanda; `note` nunca bloqueia. Sem `scope`, o comportamento anterior é preservado. Antes, qualquer observação sem `clientKey`, como um contato de terceiro, impedia todas as demandas da conversa.
- **Revisões mostram as ambiguidades**: revisões criadas por `automation_submit_analysis` passam a guardar `ambiguities` (código, descrição, escopo efetivo, `clientKey` e fontes sem revisão), expostas por `automation_list_reviews`. Antes, quem revisava via só os códigos de motivo.
- **Abordagem `renewal`**: a demanda pode declarar `approach.value = "renewal"` (renovação de contrato iniciada pela equipe), e a política ganha `funnelMapping.renewal`, permitindo levar renovações a um funil próprio em vez do funil de prospecção.
- **`oauth:login -- --automation`**: nova opção que pede também `automation:read` e `automation:process` (sem escrita no CRM nem `automation:manage`). Sem ela, a sessão local não chamava nenhuma ferramenta `automation_*`, e o `verify:automation --read` documentado falhava na primeira chamada.
- **Compromissos com prazo**: o JSON Schema publicado de `automation_submit_analysis` passa a dizer que cada compromisso exige exatamente um entre `dueAt` e `relativeDue`; antes o modelo só descobria a regra pelo erro de validação.
- **`retryAfterSeconds` nas respostas `deferred`**: `automation_prepare_sync` e `automation_discover_pending` passam a devolver, junto de `retryAt`, a espera relativa em segundos. Modelos não têm relógio confiável e clientes com relógio adiantado retomavam cedo demais; nesse caso o servidor devolvia o mesmo adiamento sem custo, mas o cliente via repetições "sem avanço".
- **Leitura de anexos pela análise**: `automation_submit_analysis` aceita `analysis.attachments` (`read` ou `unreadable` por anexo do snapshot). `chat_get_attachment` registra, na migração `v9`, as entregas completas de JPEG, PNG e texto para o cliente OAuth e responde `readDeclarable`. Os anexos dos últimos 30 dias ainda não cobertos precisam ser declarados; `read` sem entrega registrada gera `ATTACHMENT_READ_UNVERIFIED`; `unreadable` gera `ATTACHMENT_UNREADABLE`; os mais antigos viram a nota `HISTORICAL_ATTACHMENTS_UNREAD` na revisão. Antes, qualquer anexo deixava a conversa inteira em revisão (`SNAPSHOT_COVERAGE_INCOMPLETE`) sem avaliar a análise; no ensaio de 2026-12-06, 23 de 25 conversas pendentes tinham anexo. PDF, imagens acima de ~190 KB e áudio continuam ilegíveis para o agente.
- **Imagens e documentos opcionais na análise (mudança de regra)**: anexos recentes que não sejam áudio deixam de bloquear quando o cliente escreveu na mesma mensagem ou depois dela, ou quando foram enviados pela equipe; não lidos, aparecem na revisão como nota `OPTIONAL_ATTACHMENTS_UNREAD`. Continuam obrigatórios o áudio, o anexo sem tipo ou sem mensagem conhecida e o arquivo enviado pelo cliente sem texto e sem texto dele depois. Anexos de mensagens apagadas no Chat são ignorados, e as mensagens do snapshot passam a trazer `deleted: true` quando o Chat as marca assim. Em 494 conversas abertas reais, as bloqueadas por anexo caíram de 77 para 12.
- **Transcrição de áudio do Agendor Chat**: `chat_get_attachment` devolve como texto a transcrição que o Agendor Chat guarda na mensagem do áudio (`content_attributes.transcription`), com `representation: "upstream_transcription"` e SHA-256 do texto, sem baixar o arquivo. Só vale quando a mensagem tem esse anexo como único áudio e a transcrição está `completed`, não truncada e com até 32 KiB. A leitura custa uma requisição a mais (a mensagem do anexo) e conta como leitura completa: `readDeclarable: true`, e o anexo pode ser declarado `read` na análise. Áudio sem transcrição e continuações binárias seguem o download anterior. Verificado contra a API real em 2026-12-06: os 14 áudios recentes amostrados tinham transcrição concluída em português. PDF e imagens acima de ~190 KB continuam ilegíveis.

- **Contatos ignorados pela política**: a política ganha `ignoredContacts` (até 200 entradas com `chatContactId` e/ou telefone normalizado em E.164, `category` `internal`, `laboratory`, `vendor` ou `other` e `label` opcional), alterável só por `automation_update_policy`. Políticas já gravadas continuam válidas sem o campo. `automation_discover_pending` não devolve conversas cujo remetente está na lista e informa `coverage.skippedIgnored`; `automation_prepare_sync` encerra em `ignored` (`CONTACT_IGNORED_BY_POLICY`) antes de ler mensagens, anexos ou CRM quando o id ou o telefone verificado do contato corresponde, fecha a atividade pendente e audita `work_ignored_by_policy_<categoria>`. Motivação: no ensaio de 2026-12-06, ao menos 6 das 12 conversas ainda bloqueadas eram internas da Sanágua ou com laboratórios externos.
- **Análise "não cliente" (contrato de `automation_submit_analysis`)**: `customerSelection` aceita `{ kind: "notCustomer", category, description, sources }`, sem demandas nem fatos, para equipe interna, laboratórios parceiros, fornecedores (como a conversa 1473) e outros não clientes. Com evidência completa, o plano sai `noop`, sem comandos, com `closure` descrevendo a classificação, sem reservar identidade nem publicar contexto, e é auditado como `work_closed_not_customer_<categoria>`. Vai para revisão, com a nota `NOT_CUSTOMER_CLAIM`, quando o contato tem vínculo nativo verificado com o CRM, o cliente já tem contexto ou negócios (`NOT_CUSTOMER_CONFLICTS_WITH_CRM`), há ambiguidade que não seja nota (`NOT_CUSTOMER_AMBIGUOUS`), a cobertura está incompleta ou faltam anexos obrigatórios. Antes, essas conversas sempre terminavam em revisão ou induziam um vínculo errado ou a criação de um cliente falso.
- **`automation_list_closures` (nova ferramenta, 45 no total com CRM e Chat)**: lista, só para o ator OAuth dono do trabalho e com os escopos de `automation_list_reviews`, os trabalhos encerrados como não cliente, com origem (`analysis`, `policy` ou `review`), categoria, conversas, descrição e fontes. Os registros ficam na tabela `closures` (migração `v10`, 90 dias). Antes, o fechamento automático só deixava um código na auditoria e a descrição do agente não podia ser lida de volta.
- **Decisão de revisão `markNotCustomer` (contrato de `automation_resolve_review`)**: `{ kind: "markNotCustomer", category, reason }` fecha na hora o trabalho como não cliente, sem nova preparação nem análise e sem escrever no CRM: a revisão fica resolvida, os planos antigos são invalidados, a atividade pendente é fechada, o encerramento entra em `automation_list_closures` com origem `review` e a auditoria registra `work_closed_not_customer_<categoria>`; a resposta traz `actionRequired: "done"`. Vale também para revisões abertas antes de qualquer análise. É recusada com `REVIEW_WORK_HAS_EFFECTS` quando o trabalho já reservou comandos no CRM. Permite limpar as conversas internas, de laboratórios e de fornecedores que ficaram em revisão no ensaio de 2026-12-06.

## [0.3.0] — 2026-12-06

- **Dependências**: `jose` 6.2.17 → 6.2.19, `agents` 0.33.0 → 0.34.0 com `@modelcontextprotocol/inspector` 2.16.0 (grupo `mcp-stack`) e grupo de desenvolvimento (entre outros, `wrangler` 4.170.0, `@cloudflare/vitest-plugin` 1.10.2, `eslint` 10.16.0, `typescript-eslint` 8.74.0, `prettier` 3.10.2). TypeScript 7 e `@vitest/coverage-istanbul` 5 ficam de fora: dependem de `typescript-eslint` e do Vitest 5.
- **Dependências**: `cross-spawn` (dependência transitiva de `@modelcontextprotocol/client`) sobe de 7.0.6 para 7.1.2 no `package-lock.json`, corrigindo os avisos críticos GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh e GHSA-w3gc-668g-rf8f que travavam o `npm audit --omit=dev` do CI. O Worker não executa processos; o pacote só é usado pelo transporte stdio do cliente MCP.
- **Documentação de integrações**: `docs/integrations/agendor-chat.md` e `docs/integrations/agendor-crm.md` passam a apontar para a documentação oficial das APIs e a listar rotas documentadas que o servidor ainda não usa. O isolamento do token do Chat (papel `agent`, restrito às caixas da allowlist) foi verificado manualmente e registrado em `docs/integrations/agendor-chat.md`.
- **Leitura limitada de corpo**: `limitedText` (OAuth), `fetchJson` (HTTP), o transporte do Chat e o download de anexos usam `readBoundedBody`, sem mudança de respostas.
- **Lint e sincronia documental**: `max-lines` passa a ser erro global (exceto em `test/`), sem entrada duplicada; `test/docs-consistency.test.mjs` impede que a documentação vigente volte a tratar valores de exemplo como da implantação.
- **Correção de comportamento da fila**: `queue_message_dead_lettered` só ocorre com `attempts > 4`, na 5ª entrega, que é quando a mensagem vai de fato para a DLQ. Operações `queued` e `uncertain` continuam esperando com `message.retry` e `delaySeconds` (`queue_message_rescheduled`); na 5ª entrega são confirmadas com `ack` (`queue_message_parked`) em vez de irem para a DLQ, e o watchdog as entrega de novo. Cada cadeia de entregas fica limitada a 5, sem reenvio por `AUTOMATION_QUEUE.send` que se perpetuaria a cada passagem do watchdog. Corpos inválidos geram `queue_message_malformed`.
- **Sincronia de configuração**: `test/queue-config-sync.test.mjs` falha se `QUEUE_MAX_RETRIES` divergir do `max_retries` dos consumidores em `wrangler.example.jsonc`.
- **CI**: o workflow `CI` roda com `permissions: contents: read`, e `.agent-runs/` entra no `.gitignore`, como já estava nos ignores do ESLint.
- **Observabilidade**: `errorFields` pode registrar `errorSite` com a primeira linha do stack, redigida e limitada a 200 caracteres, sem incluir a mensagem do erro.
- **Observabilidade OAuth**: novos avisos `oauth_identity_exchange_failed`, `oauth_consent_failed` e `oauth_callback_failed` registram falhas diagnósticas sanitizadas.
- **Arquitetura interna**: `isConfiguredSecret` foi centralizada em `src/shared/secrets.ts`; `timingSafeTokenEqual` e `enforceCrmRateLimit`/`enforceChatRateLimit` foram removidas. `src/shared` não pode importar camadas de automation, domain, agendor, mcp ou oauth, e o orçamento usa `BUDGET_WINDOW_MS`/`BUDGET_MAX_RESERVATIONS`.
- **Cobertura**: adicionados pisos para `src/oauth`, `src/mcp`, `src/agendor` e `src/shared` em `vitest.config.ts`.
- **Suíte de testes**: um alarme de manutenção deixado por operações `queued` ou `uncertain` podia disparar após o teste e causar `EnvironmentTeardownError` durante o fechamento do ambiente Workers. Os alarmes de todas as instâncias de `AUTOMATION_STATE` agora são removidos após cada teste, e `test/reliability/vitest-config.test.ts` protege essa configuração contra o ocultamento de erros não tratados. O código de produção e as asserções existentes não mudaram.
- **Sincronia documental**: `test/readme-sync.test.mjs` verifica a versão e os passos de `npm run check` no `README.md` e no `AGENTS.md`.
- **Documentação**: referências à configuração de tenant e à allowlist agora apontam para `__ELO_DEPLOYMENT__` ou rotulam os exemplos de `test/wrangler.jsonc`; corrigidos o link do modelo de contexto histórico e as regras de camada do lint; registrado o estado de 2026-11-23 com os itens #13 e #14 concluídos e a Fase 9 em andamento.
- **Registro de ferramentas (`tools/list`)** — mudança de contrato para implantações parcialmente configuradas, entra no 0.3.0: uma ferramenta só aparece quando as credenciais da integração estão configuradas. Sem segredos, a lista passa de 15 para 1 ferramenta; apenas Chat, de 23 para 9; apenas CRM permanece em 23 e CRM + Chat permanece em 44. Em produção, com CRM e Chat configurados, nada muda.
- **Registro dinâmico (`/register`)**: camada 1 adiciona o binding obrigatório `REGISTER_RATE_LIMITER`, com limite de 3 registros por 60 s por IP e resposta `429` ao exceder. Sem o binding, as rotas OAuth respondem `503`. A camada 2 recusa `software_statement` e metadados acima de 8 KiB e exige de 1 a 5 `redirect_uris` HTTPS ou HTTP de loopback com até 512 caracteres cada e `client_name` opcional de até 100 caracteres; violações retornam `400` com `invalid_redirect_uri` ou `invalid_client_metadata`. A camada 3 limita aproximadamente a 20 registros por dia UTC usando `register-quota:<AAAA-MM-DD UTC>` no `OAUTH_KV` (TTL de 2 dias), falhando fechado se a leitura do KV falhar; a leitura e a escrita não são atômicas e o pior caso estimado é ≈ 14 MiB em 90 dias. Os eventos `oauth_client_registered` (com apenas a quantidade de URIs) e `oauth_registration_rejected` (com apenas o motivo) dão visibilidade ao volume e às recusas.

## [0.2.1] — 2026-11-20

- **Dependências**: `agents` 0.29.0 → 0.33.0 junto com `@modelcontextprotocol/server` e `@modelcontextprotocol/client` 2.3.1 → 2.4.0 (o `agents` fixa a versão exata do SDK do MCP, por isso sobem juntos; o SDK v1 e o express saem da árvore). Também `jose` 6.2.17, `@cloudflare/workers-oauth-provider` 1.2.4, `wrangler` 4.163.0, `@cloudflare/vitest-plugin` 1.8.3, `@cloudflare/workers-types` 5.20261117.1, `@modelcontextprotocol/inspector` 2.15.0, `@types/node` 26.6.6 e `actions/checkout`/`actions/setup-node` v7 nos workflows.
- **Dependabot**: novo grupo `mcp-stack` para `agents` e `@modelcontextprotocol/*`, que agora são atualizados sempre no mesmo PR.

## [0.2.0] — 2026-11-20

> **QUEBRA DE COMPATIBILIDADE** na taxonomia de erros MCP (Fase 4): clientes avisados antes da publicação em 2026-11-20. Rollout gradual a partir do staging só leitura: 10%, 50% e 100% da versão `0266825f`, sem erros nas invocações.

- **Fase 0 — Rede de segurança (`803f5fa`)**: configuração hermética de testes em `test/wrangler.jsonc`, correção de falhas preexistentes na suíte (`P4`/`P5`), alteração da listagem de auditoria (`AuditRepository.listAudit` / `automation_list_audit`) para ordem mais recente primeiro (`ORDER BY occurred_at DESC, audit_id DESC`) com paginação por `cursor`, script `npm run check`, workflow de CI em `.github/workflows/ci.yml`, `scripts/release.ts` (migrado na Fase 7) e exposição de `commit` em `/health` e `server_status`.
- **Fase 1 — Formatação e lint (`e30d911`, `2ff4995`, `eea14bb`)**: Prettier + ESLint type-aware (`no-floating-promises`, `no-misused-promises`, regras de fronteira de camadas) integrados ao `npm run check`.
- **Fase 2 — Documentação**: gerador `scripts/docs-tools.ts` (`npm run docs:tools`, migrado na Fase 7) com teste de sincronia, reescrita do `README.md`, documentação vigente de arquitetura, segurança, operações, integrações e ADRs, `CHANGELOG.md`, `AGENTS.md` e organização histórica em `docs/history/`.
- **Fase 3 — Reestruturação**:
  - Camada de domínio pura extraída para `src/domain/` (identidade, demandas, planejador, campos, estágios, política, autorização e revisões), sem dependências de IO, `env`, `fetch` ou Durable Object.
  - Portas de adaptadores definidas em `src/agendor/ports.ts` (`BudgetGate` e `InboxGuard`), injetadas na criação dos clientes Agendor e removendo imports de `src/agendor/` para `src/automation/` ou `src/domain/` (C5).
  - Divisão do repositório monolítico em repositórios por agregado em `src/automation/state/repositories/` (`audit.ts`, `commands.ts`, `context.ts`, `customers.ts`, `discovery.ts`, `plans.ts`, `reviews.ts`, `work.ts`) e dos casos de uso em `src/automation/usecases/` (`apply.ts`, `audit.ts`, `context.ts`, `discover.ts`, `policy.ts`, `preflight.ts`, `prepare.ts`, `prepare-hydration.ts`, `prepare-steps.ts`, `reprocess.ts`, `reviews.ts`, `status.ts`, `submit.ts`), com schemas separados em `src/domain/schemas/` e configuração do tenant centralizada em `src/app/config/tenant.ts` (C3, C4, C12).
  - Migrations SQLite declarativas (`src/automation/state/migrations.ts`, lista `Migration[]` + `runMigrations` transacional, versões 1–8) verificadas por testes de caracterização e upgrade (C9).
  - Leitura validada de JSON persistido via `readJson(schema, text, label)` em `src/shared/json.ts` (lançando `CorruptedJsonError`) no lugar de `JSON.parse(...) as T` (C8), e promoção das regras de fronteira de camadas no ESLint para erro.
- **Fase 4 — Erros e observabilidade — QUEBRA DE COMPATIBILIDADE (`0.2.0`)**:
  - **Quebra de compatibilidade para clientes MCP (`ChatGPT`, `Zapia`)**: separação explícita entre falha de identidade/escopo OAuth, bloqueio por política operacional, trabalho/cursor obsoleto e conflito de payload/idempotência em `src/shared/errors.ts`, com atualização das descrições e instruções do servidor MCP (`POLICY_BLOCKED`, `WORK_STALE` e `CONFLICT`). Clientes que inspecionavam `error.code` precisam adotar os novos códigos abaixo:

    | Situação | Antes | Depois | HTTP |
    |---|---|---|---|
    | Bloqueio por política (`mode`, escopo de preparação/aplicação ou inbox fora da allowlist `4101`/`4102`) | `MCP_UNAUTHORIZED` | `POLICY_BLOCKED` | `403` |
    | Ausência de identidade ou escopo OAuth (`src/auth.ts`, `automationActor`) | `MCP_UNAUTHORIZED` | `MCP_UNAUTHORIZED` | `403` |
    | Trabalho, estado de preparação, conversa ou cursor de descoberta obsoleto/expirado | `INVALID_INPUT` | `WORK_STALE` | `409` |
    | Conflito de `requestId` com payload ou ator divergente | `INVALID_INPUT` | `CONFLICT` | `409` |

  - **Logger estruturado e pontos de entrada (`src/shared/logger.ts`)**: emissão via `logEvent` e `errorFields` de objeto único indexável pelo Workers Logs, com redação automática de campos sensíveis e padrões de PII/token, omissão de objetos/arrays aninhados e extração de erros sem `error.message`:
    - `auth_service_unavailable` (`error`, `src/index.ts`) no `503` de autenticação sem query string;
    - `unexpected_error` (`error`, `src/mcp/result.ts`) apenas para erros fora de `SafeError`;
    - `oauth_authorization_failed` (`warn`, `src/oauth/handler.ts`) em falhas de autorização OAuth;
    - `mcp_request_failed` (`error`, `src/oauth/provider.ts`) no `catch` do `apiHandler` de `/mcp` para erros fora de `SafeError`;
    - `queue_message_retry` (`warn`, `src/automation/execution/queue.ts`) quando `handleAutomationQueue` agenda retry (`attempts < 4`);
    - `queue_message_dead_lettered` (`error`, `src/automation/execution/queue.ts`) na 4ª tentativa antes do envio à DLQ;
    - `watchdog_failed` (`error`, `src/index.ts`) quando o handler `scheduled` falha ao executar `maintainAccount`.
- **Fase 5.1 — Remoção do token fixo (`1f767cc`)**: remoção definitiva de `MCP_TEST_TOKEN` e do script `scripts/setup-local-token.mjs` (C10).
- **Fase 5.2 — Remoção de `/automation/chat-events` e endurecimento OAuth**:
  - Remoção do endpoint não assinado `/automation/chat-events` e da flag `AUTOMATION_CHAT_HINTS_ENABLED` (C11).
  - Rotas OAuth (`/authorize`, `/callback`, `/token`, `/token/revoke`, `/register`) sem cabeçalho `CF-Connecting-IP` passam a responder HTTP `429` (`temporarily_unavailable`, `Retry-After: 10`, `Cache-Control: no-store`) antes de consultar `OAUTH_RATE_LIMITER`.
- **Fase 6 — Testes**:
  - Suíte unitária pura de domínio em ambiente Node (`vitest.domain.config.ts`, `npm run test:domain`) desacoplada do runtime `workerd`.
  - Builders de fixture em `test/fixtures/builders.ts` e fixtures dedicadas em `test/fixtures/` substituindo objetos literais repetidos.
  - Cobertura Istanbul (`npm run test:coverage` em `vitest.config.ts`) com limiares mínimos exigidos no CI para `src/domain/**/*.ts` e `src/automation/**/*.ts`.
  - Testes de propriedade com `fast-check` (`test/domain/properties.test.ts`) cobrindo idempotência e invariantes de `normalizeName`, `normalizeEmail`, `normalizeDocument`, `normalizedPhone`, `canonical` e `payloadDigest`.
- **Fase 7 — Scripts em TypeScript**:
  - Migração dos utilitários `scripts/*.mjs` para TypeScript (`scripts/*.ts`) executados diretamente pelo Node (`>=22.19.0`) via *type stripping*, com helpers compartilhados em `scripts/lib/` (`args.ts`, `redaction.ts`, `oauth-session.ts`, `mcp-client.ts`) e catálogo atualizado em `docs/operations/scripts.md`.
- **Observabilidade (Fase 4.3)**: `invocation_logs` ligado e quatro consultas salvas no Workers Observability (eventos, falhas inesperadas, fila e DLQ, erros por código).
- **Contrato no CI (Fase 6.5)**: workflow manual `Agendor contract` com os segredos do environment `contract`; `test:contract` usa `wrangler.example.jsonc` quando não há `wrangler.jsonc` local.
- **Staging só leitura e rollout gradual (Fase 8)**: ambiente `staging` com recursos próprios e `readOnly: true` em `__ELO_DEPLOYMENT__`; nesse modo o OAuth só concede escopos de leitura e cada requisição descarta os demais escopos do token. `npm run release` passa a imprimir staging, `wrangler versions upload` e `versions deploy` em 10%, 50% e 100%; o deploy direto usa `--env=""`.
- **Versão 0.2.0** em `package.json`, por causa da quebra de códigos de erro da Fase 4.
- **Configuração de implantação fora do Git**: origem, e-mail do dono, chave do tenant e allowlist de inbox vêm do define `__ELO_DEPLOYMENT__` (`src/app/config/deployment.ts`, fail-closed). O `wrangler.jsonc` real deixa de ser versionado; o repositório traz `wrangler.example.jsonc`, e `npm run build` usa o arquivo local quando existe e o exemplo nos demais casos (CI, clones novos).

## [0.1.7] — 2026-11-10

- Adicionada trava SQLite por trabalho (`preparation_locks`, migration 8, expiração de 60 s) evitando execuções paralelas sobre o mesmo trabalho.
- Aprimoramento de `deferred` com código sanitizado, progresso por fase, contagem de tentativas sem avanço (bloqueio após 5 sem progresso) e `retryAt`.
- Páginas de mensagens com identidade ou cursor inválido passam a ser encaminhadas para revisão antes das consultas CRM.
- Auditoria operacional e status de preparação detalhados por identidade OAuth.

## [0.1.6] — 2026-11-10

- Hotfix no parser de inventário de inboxes para aceitar coleções `{ payload: [...] }` sem `links` quando abaixo de 100 registros, mantendo bloqueio em 100 itens, links pendentes, duplicatas ou caixas inesperadas.

## [0.1.5] — 2026-11-10

- Reforço no preflight e discovery da T01 exigindo validação completa do inventário de inboxes da conta (`4101` e `4102`) antes de listar conversas.

## [0.1.4] — 2026-11-10

- Introdução de `automation_preflight_sync` e `automation_discover_pending` com cursor opaco persistido em SQLite (`pending_cursors`, `pending_activity`, migration 7) para descoberta incremental em `preview`.

## [0.1.3] — *(não publicada)*

- Transição interna de versão entre `0.1.2` e `0.1.4`, sem publicação registrada na Cloudflare.

## [0.1.2] — 2026-10-27 a 2026-11-06

- **Automação Chat → CRM e Durable Object**: introdução de `AutomationAccount` (SQLite com migrations 1–6), fila `elo-agendor-operations` e DLQ, watchdog cron `*/5 * * * *`, gate de orçamento compartilhado (`takeBudget` 4 req/10s por produto), contexto Markdown versionado por cliente (32 KiB), criação/enriquecimento CRM com `requestId` e reconciliação.
- **Confiabilidade Chat → CRM**: allowlist fixa `4101`/`4102` fail-closed, paginação de mensagens por `after`, filtro `status=all` por padrão, downloads de anexos até 20 MiB em partes de 192 KiB com SHA-256 e origem S3 exata permitida, prioridade ao vínculo direto `crmPersonId` e bloqueio de criação normal de pessoas enquanto `nativeCreatorDisabled` não for verdadeiro.
- **Renovação OAuth**: `accessTokenTTL` ajustado para 24h e `refreshTokenTTL` de 35 dias condicionado ao consentimento de `offline_access`.

## [0.1.1] — *(histórico intermediário)*

- Expansão do catálogo inicial de 8/12 para 15 ferramentas com os três leitores iniciais do Agendor Chat (`chat_list_conversations`, `chat_get_conversation`, `chat_list_messages`) sob `chat:read`.

## [0.1.0] — 2026-10-21

- **MVP inicial**: Worker stateless com endpoint `/health`, autenticação inicial por token fixo (posteriormente removida), leituras tipadas e atualizações limitadas do Agendor CRM V3, propagação de cancelamento e suíte inicial no `vitest-plugin`.
- **OAuth 2.1 com Cloudflare Access**: substituição da autenticação estática por `@cloudflare/workers-oauth-provider`, validação OIDC RS256 via JWKS do Cloudflare Access (One-time PIN para o proprietário), PKCE S256 obrigatório e `OAUTH_KV`.
