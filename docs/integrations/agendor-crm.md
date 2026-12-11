# Integração Agendor CRM V3

Contrato vigente e limites do adaptador `src/agendor/crm/`.

## Documentação oficial

- Referência da API V3 (ReDoc): <https://api.agendor.com.br/docs/>, gerada a partir de <https://api.agendor.com.br/v3/swagger.json>.
- A introdução da referência documenta autenticação, paginação (`meta.totalCount` e `links`) e webhooks; não documenta limites de taxa, além de citar `429` em `GET /tasks`.

## Autenticação, transporte e orçamento

- **Origem fixa**: `https://api.agendor.com.br/v3` (autenticação por token `AGENDOR_CRM_TOKEN`, sem URLs ou contas arbitrárias).
- **Orçamento**: toda chamada real (leitura, busca, catálogo, mutação e `GET` de confirmação pós-escrita) reserva previamente crédito no gate compartilhado do DO `AutomationAccount` (`4` requisições por janela móvel de `10.000 ms`). As ferramentas MCP de leitura e as leituras de catálogo das escritas diretas aguardam o `retryAt` do gate por até `10 s` antes de responder `UPSTREAM_RATE_LIMITED`. O envio das escritas diretas (`POST`/`PUT`) aguarda até `5 s`, dentro do prazo de `30 s` do envio reservado. Se ainda faltar orçamento, o comando fica `queued` e a fila o aplica depois. Preparação e fila não usam essa espera. O erro informa `retryAfterSeconds` quando conhecido.
- **`crm_update_*` legados enfileirados**: devolvem `{ id, updatedFields, state: "queued", operationId, message }` sem erro; a alteração será aplicada pela fila e não deve ser repetida.
- **Timeouts e redirects**: timeout de até `10 s` incluindo leitura do corpo; redirects não são seguidos; erros upstream são sanitizados via `SafeError`.

## Leituras e buscas

- **Identificadores**: consultas individuais (`crm_get_person`, `crm_get_organization`, `crm_get_deal`, `crm_get_task`) exigem ID inteiro positivo `int32`.
- **Paginação**: `page` e `perPage` (máximo `100`). Só avance paginação com continuação explícita.
- **Buscas por prefixo**: filtros como nome, e-mail, CPF e CNPJ na API CRM operam por prefixo em vários endpoints; sempre compare os campos retornados localmente por igualdade normalizada antes de assumir vínculo de identidade.
- **Tarefas (`crm_list_tasks`)**: toda consulta de tarefas (genérica ou filtrada por empresa/pessoa/negócio) exige `updatedDateGt` em formato ISO 8601 dentro dos últimos **31 dias**, conforme comportamento observado na API real.
- **Catálogo (`crm_get_configuration`)**: consulta seções fixas (`/funnels`, `/deal_stages`, `/users`, `/products`, `/lead_origins`, `/categories`, `/sectors`, `/custom_fields/{entity}`, `/loss_reasons` como `lossReasons`, cidades por UF). `stages` exige `funnelId`; `customFields` exige `entityType` (`organizations`, `people`, `deals`, `products`); somente `products` possui paginação documentada. Nunca infira unicidade a partir de catálogo parcial.

## Escrita, criação e enriquecimento

- **Separação de escopos**:
  - `crm:write`: os `PUT` legados (`crm_update_deal`, `crm_update_deal_stage`, `crm_update_person`, `crm_update_organization`) e `crm_update_deal_status` (`PUT /deals/:id/status`), com payload parcial. O retorno mantém `{ id, updatedFields }` e acrescenta o recibo da operação (`operationId`, `requestId`, `state`, `receipts`, `pendingReasons`; ver "Contrato das atualizações" abaixo).

### Contrato das atualizações (`crm:write`, desde a versão não publicada após a 0.6.3)

Verificado contra o OpenAPI do Agendor V3 (`/v3/swagger.json`) e por `GET` reais em 2026-12-11.

- **Etapa (`crm_update_deal_stage`)**: `PUT /deals/:id/stage` com `{ dealStage, funnel?, checkRequiredFields: true }`. `dealStage` é a **sequência** da etapa no funil (1 = primeira), não o ID da etapa; `funnel` é obrigatório quando o funil não é o padrão. Confirmação por leitura: `dealStage.sequence` e `dealStage.funnel.id`.
- **Status (`crm_update_deal_status`)**: entrada `{ status: 'won' | 'lost' | 'ongoing', lossReason?: { id, description? }, endDate?: 'YYYY-MM-DD' }`, enviada como `{ dealStatusText, lossReason?, endTime?, checkRequiredFields: true }`. `lossReason` só com `lost`, e o ID precisa existir em `GET /loss_reasons` (conferido antes de reservar; senão `INVALID_INPUT`). `endDate` só com `won`/`lost`, enviada ao meio-dia UTC para o fuso da conta não trocar o dia. Responsável, etapa, valor e demais campos não são enviados. `wonAt`/`lostAt` são carimbados pelo Agendor. Confirmação por leitura: `dealStatus.id` (1 em andamento, 2 ganho, 3 perdido), `wonAt` ou `lostAt` preenchido, `lossReason.id`/`description` e o dia de `endTime` quando pedidos. Para mover e ganhar, chame primeiro a etapa e depois o status.
- **`requestId` opcional** em todas as atualizações: repetir a chamada com o mesmo `requestId` e o mesmo patch devolve a mesma operação, sem novo envio; patch diferente devolve `CONFLICT`. Sem `requestId`, o servidor gera um por chamada, como antes.
- **Resultado**: `applied` devolve o recibo sem erro; `queued` (orçamento compartilhado, nada enviado) devolve o recibo com `recovery: 'automation_get_operation'`. Os demais estados devolvem erro com `error` e `operation` (`operationId`, `requestId`, `state`, `receipts` com `commandKey` e `crmRef`, `pendingReasons`, `recovery`):
  - recusa do Agendor (HTTP 400, 403, 404, 409 ou 422, por exemplo campo obrigatório da etapa/status vazio): `UPSTREAM_REJECTED` (`status: 422`), estado `review`, `pendingReasons` com `UPSTREAM_REJECTED` e o código (`UPSTREAM_FORBIDDEN`, ...). Nada mudou no CRM; corrija a causa e use `crm_retry_operation`. O corpo do erro do Agendor não é repassado;
  - envio sem resposta conclusiva (5xx, timeout): `UPSTREAM_UNAVAILABLE`, estado `uncertain`, `recovery: 'automation_reconcile_operation'`;
  - leitura posterior que não confirma: `UPSTREAM_UNAVAILABLE`, estado `review`/`uncertain` com `crmRef` no recibo.
  `retryable` passou a ser `false` nesses casos: a chamada não deve ser repetida às cegas.
- **Campos obrigatórios**: a recusa por campo obrigatório vem como `409` `{ errors: [[{ error: 'required_fields', required_fields: [...], message }]] }`. O servidor extrai só os identificadores (`REQUIRED_FIELD:value`). Em 2026-12-11 o Agendor recusou mover as propostas 1540 e 1582 de "Nova Solicitação" para "Proposta Enviada" com `value` "vazio" para a etapa intermediária "Análise Interna (aprovação)", embora o valor estivesse preenchido; mover para a etapa 3 passou, e a etapa 4 só passou com `checkRequiredFields: false`. Por isso `patch.checkRequiredFields` (padrão `true`) pode ser `false` em etapa e status. O status `won` com verificação passou normalmente e preservou etapa, valor, título e responsável; o Agendor preenche `wonAt` e, sem `endDate`, `endTime` com o momento da mudança.
  - `crm:create`: `crm_create_organization`, `crm_create_person`, `crm_create_deal`, `crm_create_task`. Exigem `requestId`.
  - `crm:enrich`: `crm_enrich_organization`, `crm_enrich_person`, `crm_enrich_deal`, `crm_update_task`. Exigem `requestId`.
- **Conferência pós-escrita e limites conhecidos**:
  - Todas as mutações passam pelo executor reservado e realizam leitura `GET` de confirmação antes de emitir recibo `confirmed`.
  - A API do Agendor CRM não oferece compare-and-swap (CAS) condicional; edições humanas ou externas entre o `GET` de verificação e o `POST`/`PUT` são mitigadas por rechecagem antes/depois, mas não são elimináveis no upstream.
  - Permanecem bloqueados por semântica de coleção não comprovada: escrita de `products_entities` (inclusive preços) e substituição em `PUT` de `customFields` e `assigned_users`.
  - `dealStage` em mudança de etapa representa a **sequência** da etapa, e `funnel` informa o ID inteiro do funil quando diferente do padrão.
  - Na leitura (`GET /deals/{id}`), a etapa volta aninhada, `dealStage: { id, name, sequence, funnel: { id, name } }`, e o negócio não tem `funnel` no primeiro nível. A confirmação da mudança de etapa compara `dealStage.sequence` e `dealStage.funnel.id` com o que foi escrito, e a hidratação do negócio lê o funil de `dealStage.funnel`.
  - Status ganho/perdido não é exposto; exclusões e rotas arbitrárias não existem.

## Recursos documentados e ainda não usados

Levantamento feito em 2026-11-20 sobre a referência oficial. Nenhum destes recursos foi comprovado contra a conta real.

| Recurso | Possível uso | Observação |
|---|---|---|
| Webhooks (`/integrations/subscriptions`) | Saber quando um humano altera negócio, etapa, pessoa ou atividade (`on_deal_updated`, `on_deal_stage_updated`, `on_deal_won`, `on_deal_lost`, `on_activity_*` e outros) para invalidar planos e acompanhar negócios sem varredura | As entregas aceitam um cabeçalho de autenticação fixo por assinatura (`auth_header_name`/`auth_header_value`), não uma assinatura HMAC; `401`/`403`/`404` contam como entregues e não são repetidos. Exige decisão própria (ADR) antes de qualquer endpoint de ingresso |
| `PUT /deals/{id}/status` | Marcar negócio como ganho, perdido (`lossReason`) ou reaberto | Hoje bloqueado por decisão; abrir exige nova capacidade e revisão humana |
| `GET /deals/movements_history` | Histórico de mudanças de etapa e status por janela (`since`, `days_interval` até 30 dias) para acompanhamento | Somente leitura |
| `POST /people/upsert` e `POST /organizations/upsert` | Criar ou atualizar por CPF/e-mail ou nome/CNPJ sem busca prévia | Não resolve a corrida com o criador nativo de Pessoa ([ADR-006](../decisions/ADR-006-criador-nativo-de-pessoa.md)) e pode atualizar o registro errado quando o nome coincide; não adotar sem análise |
| `GET /users/me` | Confirmar a conta e o usuário do `AGENDOR_CRM_TOKEN` na ativação | Somente leitura |
| Filtros extras de `GET /tasks` (`entityType`/`entityId`, `sortBy`, `excludePinned`) e `GET /voip_calls` | Acompanhamento de tarefas e chamadas por telefone | Somente leitura |
