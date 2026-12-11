# Arquitetura do Sistema

`elo-agendor-mcp` é um Worker TypeScript executado na Cloudflare Workers que expõe um servidor MCP remoto com OAuth 2.1, estado durável em Durable Object SQLite, fila assíncrona de execução e adaptadores tipados para Agendor CRM V3 e Agendor Chat V1. A interpretação das conversas ocorre no cliente agente MCP conectado; o backend coordena identidade, catálogo, política, orçamento e execução recuperável.

## Camadas atuais

```text
src/
├── index.ts                 # Entrada do Worker (fetch, queue, scheduled) e rate limit OAuth
├── app/config/
│   ├── deployment.ts        # Validação Zod (fail-closed) e congelamento de __ELO_DEPLOYMENT__ (origin, ownerEmail, tenantKey, allowedInboxIds)
│   └── tenant.ts            # Constantes centralizadas de tenant derivadas de DEPLOYMENT (TENANT_ACCOUNT_KEY, ALLOWED_INBOX_IDS, TENANT_SERVICE_NAME)
├── shared/                  # Utilitários transversais (errors, http, cancellation, rate-limit, canonical, json) e contratos puros em contracts/
├── oauth/                   # OAuth 2.1 (@cloudflare/workers-oauth-provider) + Access OIDC JWKS
├── auth.ts                  # Contexto OAuth verificado e escopos
├── mcp/                     # Fábrica createServer por requisição, segurança de tools e limite 512 KiB
├── agendor/
│   ├── ports.ts             # Interfaces obrigatórias BudgetGate e InboxGuard injetadas nos clientes
│   ├── crm/                 # Cliente HTTP tipado do Agendor CRM V3, catálogo e mutações
│   └── chat/                # Cliente HTTP somente leitura do Agendor Chat V1, transporte, paginação e anexos
├── domain/                  # Regras puras (identity, identity-candidates, identity-duplicates, demands, planner, planner-demand, fields, stages, policy-types, authorization, inbox-policy, reviews) e schemas/
└── automation/
    ├── clients.ts           # Factory concreta que injeta budget gate do DO e allowlist nos clientes Agendor
    ├── service.ts           # Fachada createAutomationService compondo os casos de uso com WorkflowContext
    ├── schemas/             # Schemas Zod por contexto (preparation, execution, context, operations) + barrel schemas.ts e types.ts (z.infer)
    ├── usecases/            # Casos de uso (preflight, discover, prepare, prepare-steps, prepare-hydration, submit, apply, reviews, reprocess, audit, context, status, policy)
    ├── execution/           # Execução recuperável (executor, queue, reconciliation, verification-reader, maintenance)
    ├── discovery.ts         # Descoberta incremental de conversas pendentes (T01)
    ├── context/             # Projeção e renderização Markdown do contexto do cliente
    └── state/               # Durable Object AutomationAccount, migrations SQLite, repository, agregados repositories/ e budget
```

> Nota: As fronteiras entre camadas (`import-x/no-restricted-paths`), o bloqueio de acoplamentos proibidos (`no-restricted-imports`) e o limite `max-lines: 400` em todo `src/` são aplicados como `error` no ESLint: `domain/` permanece puro (sem importar `agendor/`, `automation/`, `mcp/`, `oauth/` ou `env`), `agendor/` não importa `automation/` nem `domain/`, `automation/state/` não executa regras de domínio, e `mcp/` não importa `automation/state/`, `automation/execution/` nem `oauth/`.

## Fluxo principal de automação

```mermaid
flowchart LR
  P["1. automation_preflight_sync"] --> D["2. automation_discover_pending"]
  D --> R["3. automation_prepare_sync"]
  R -->|"continue / deferred"| R
  R -->|"ready"| S["4. automation_submit_analysis"]
  S -->|"preview: encerra"| E["Plano salvo (sem escrita CRM)"]
  S -->|"apply: política + escopos"| A["5. automation_apply_plan"]
  A --> Q["AUTOMATION_QUEUE"]
  Q --> DO["AutomationAccount (SQLite + Gate)"]
  DO --> CRM["Agendor CRM V3 (POST/PUT + GET)"]
  Q -->|"consulta / recibos"| O["6. automation_get_operation"]
  O --> C["automation_get_customer_context"]
```

1. **`automation_preflight_sync` (somente leitura)**: verifica ator OAuth, modo efetivo e versão da política no DO, allowlist efetiva, recorte `inboxIds`, limites e disponibilidade do SQLite/lease. Não reserva lease, não consome orçamento do Agendor e não acessa Chat ou CRM. Retorna `ready_for_scope_check`, `ready_for_discovery` (para `target.kind = "pending"`) ou `blocked`.
2. **`automation_discover_pending`**: consulta o inventário completo de inboxes do Chat antes de cada página e exige exatamente o conjunto configurado por `allowedInboxIds` em `__ELO_DEPLOYMENT__`, sem duplicatas ou paginação restante (por exemplo, `[4101, 4102]` em `test/wrangler.jsonc`). Lê uma página por chamada de uma caixa autorizada (janela de 7 dias, até 100 conversas/página e 10 páginas/caixa), persiste cursor opaco (expira em 30 min) e eventos `pending_activity` em SQLite, e devolve metadados `candidates[].prepare` sem expor mensagens ou anexos. Conversas cujo remetente (id do contato provado pela própria rota de listagem) está em `ignoredContacts` da política não viram `pending_activity` e são contadas em `coverage.skippedIgnored`.
3. **`automation_prepare_sync`**: reserva ou renova um `WorkLease` (600 s) com `fence` monotônico e trava de preparação (`preparation_locks`, expiração de 60 s). Valida o inbox canônico antes das leituras de conteúdo, coleta mensagens (`after`), metadados de anexos, contato individual (`crmPersonId`), candidatos e catálogo CRM. Com vínculo nativo verificado, os candidatos são a pessoa vinculada e, quando o CRM a liga a uma organização, essa organização, lida individualmente e oferecida com a mesma evidência de vínculo; sem leitura válida da organização, só a pessoa é oferecida. Pode retornar `continue` ou `deferred` com `retryAt` (e a espera relativa `retryAfterSeconds`) e cursor vinculados ao trabalho e cliente OAuth; cinco adiamentos sem avanço bloqueiam a preparação. Em `ready`, grava manifesto e snapshot em uma transação SQLite. Depois de revalidar o inbox e antes de ler qualquer mensagem, anexo ou dado do CRM, compara o contato com `ignoredContacts` da política: pelo id do contato provado pela rota da conversa e, após a leitura individual do contato, pelo telefone normalizado em E.164. Havendo correspondência, a preparação termina em `ignored` (`CONTACT_IGNORED_BY_POLICY`, com a categoria e a versão da política), fecha a atividade pendente e grava a auditoria `work_ignored_by_policy_<categoria>`.
4. **Anexos**: o agente lê com `chat_get_attachment` os anexos do snapshot e declara cada um em `analysis.attachments` como `read` ou `unreadable`. `read` só vale para anexo que o servidor entregou por completo e em formato legível (JPEG, PNG, texto ou a transcrição de áudio feita pelo Agendor Chat) ao mesmo cliente OAuth nas últimas 24 h; do contrário vira `ATTACHMENT_READ_UNVERIFIED`. Anexos de mensagens apagadas no Chat são ignorados. Entre os anexos dos últimos 30 dias ainda não cobertos, são obrigatórios: áudio, anexo sem tipo ou sem mensagem conhecida no snapshot, e qualquer anexo que o cliente enviou numa mensagem sem texto, sem mensagem de texto do cliente depois dela. Sem declaração, um obrigatório deixa a cobertura incompleta (`attachments_not_read`), e `unreadable` leva à revisão (`ATTACHMENT_UNREADABLE`). Os demais (imagens, documentos e outros tipos com texto do cliente sobre eles ou enviados pela equipe) são opcionais: não lidos, não bloqueiam e aparecem na revisão como nota `OPTIONAL_ATTACHMENTS_UNREAD`. Anexos mais antigos e nunca cobertos não bloqueiam e aparecem na revisão como nota `HISTORICAL_ATTACHMENTS_UNREAD`. Anexos lidos passam a valer como cobertos nas próximas análises do mesmo cliente.
5. **`automation_submit_analysis`**: valida ator, lease, revisões exatas de snapshot/contexto e fontes citadas. Persiste análise estruturada, projeção pendente de contexto e plano determinístico (`SyncPlan`). Em modo `preview`, o fluxo termina aqui sem escrever no CRM. A demanda analisada em preview fica registrada sem negócio; quando a mesma demanda volta em `apply`, o plano cria o negócio dela, desde que nunca tenha havido negócio nem comando `deal:<demandId>` reservado para ela (nesses casos o plano exige o negócio no snapshot e, sem ele, vai para revisão com `DEAL_SNAPSHOT_MISMATCH`). O cliente do negócio é a organização quando quem pede age por uma empresa, o caso comum, e a pessoa só quando o serviço é para pessoa física. Cada ambiguidade declarada tem escopo: `customer` (padrão sem `clientKey`) bloqueia todas as demandas, `demand` (padrão com `clientKey`) bloqueia só a demanda indicada e `note` nunca bloqueia. A abordagem da demanda escolhe o funil por `funnelMapping`: `client` (cliente iniciou), a chave do tenant (equipe prospectou) ou `renewal` (equipe iniciou renovação de contrato). Quando o plano vai para revisão, a revisão guarda as ambiguidades (código, descrição, escopo e fontes) para quem revisa. Conversas com equipe interna, laboratórios parceiros, fornecedores tentando vender ao tenant ou outros não clientes usam `customerSelection.kind = "notCustomer"` com `category` (`internal`, `laboratory`, `vendor` ou `other`), `description` e fontes, sem demandas nem fatos. O submit faz as mesmas validações de versões, política, inbox, fontes e anexos, não reserva identidade nem publica contexto e gera um plano `noop` sem comandos com `closure` (`not_customer`, categoria, descrição e fontes), auditado como `work_closed_not_customer_<categoria>`. O plano vai para revisão, com a nota `NOT_CUSTOMER_CLAIM`, se a cobertura estiver incompleta, se o contato do Chat tiver vínculo nativo verificado com pessoa do CRM, se já houver contexto publicado ou negócios do cliente (`NOT_CUSTOMER_CONFLICTS_WITH_CRM`), se houver ambiguidade que não seja nota (`NOT_CUSTOMER_AMBIGUOUS`) ou se faltarem anexos obrigatórios. Quem revisa pode fechar qualquer revisão aberta como não cliente com a decisão `markNotCustomer` de `automation_resolve_review`, sem nova preparação, desde que o trabalho não tenha reservado comandos no CRM.
6. **`automation_apply_plan`**: exige `policy.mode === "apply"`, `policyVersion` atual, `nativeCreatorDisabled === true` quando existir comando `create_person`, e todas as capacidades CRM derivadas de cada comando do plano no token OAuth do chamador. Gera `AuthorizedPlan` com validade máxima de 300 segundos (limitada à expiração do ator), reserva os comandos com fencing e enfileira uma referência mínima na `AUTOMATION_QUEUE`.
7. **`automation_get_operation` e `automation_get_customer_context`**: acompanham recibos e estados (`queued`, `applied`, `review`, `uncertain`, `expired`). Quando todos os comandos da operação são confirmados por leitura (`GET`), o contexto Markdown do cliente (limite de 32 KiB UTF-8, template em [cliente-contexto.md](templates/cliente-contexto.md)) é publicado de forma idempotente com controle de versão.

Ferramentas CRM diretas (`crm_create_*`, `crm_enrich_*`, `crm_update_task` e as 4 `crm_update_*` legadas) convertem entradas estritas em comandos tipados no mesmo executor (`executeDirectCommand`) e passam pelo mesmo gate de orçamento, reserva e conferência por `GET`.

## Durable Object `AutomationAccount`

`accountState(env)` resolve sempre o singleton lógico `env.AUTOMATION_STATE.getByName(tenantKey)`, usando `tenantKey` de `__ELO_DEPLOYMENT__` (por exemplo, `elotenant` em `test/wrangler.jsonc`). Nenhum chamador HTTP pode escolher outra conta.

- **SQLite e migrations**: `migrate(ctx.storage)` executa no construtor dentro de `blockConcurrencyWhile` e mantém 9 versões numeradas em `schema_migrations`:
  - **v1**: `account_binding`, `customers`, `bindings`, `identity_reservations`, `events`, `work`, `snapshot_manifest`, `demands`, `facts`, `contexts`, `plans`, `commands`, `reviews`, `outbox`, `policy`, `budget`, `budget_clock`.
  - **v2**: metadados de base em `plans` (`fence`, `snapshot_version`, `context_version`, `catalog_version`).
  - **v3–v4**: associação imutável `work_customers` entre trabalho e cliente.
  - **v5**: ledger de execução recuperável (`execution_operations`, `execution_commands`).
  - **v6**: entrega (`operation_delivery`), tombstones permanentes (`execution_tombstones`), auditoria (`operational_audit`) e dicas (`chat_hints`).
  - **v7**: descoberta incremental (`pending_cursors`, `pending_activity`).
  - **v8**: trava de concorrência por trabalho (`preparation_locks`).
  - **v9**: anexos entregues por completo a cada cliente OAuth (`attachment_reads`, 24 h) e anexos já cobertos por análise de cada cliente (`attachment_coverage`, 90 dias).
  - **v10**: trabalhos encerrados como não cliente (`closures`, 90 dias), com origem `analysis`, `review` ou `policy`, lidos por `automation_list_closures`.
- **Transações curtas**: reservas, fencing e CAS usam blocos síncronos curtos `transactionSync`; cálculo de hashes e chamadas de rede permanecem fora das transações.
- **Vínculo de conta**: a ativação vincula os IDs verificados de CRM e Chat em `account_binding`; divergência falha com `ACCOUNT_RECONFIGURATION_REQUIRED`.

## Fila, execução recuperável e DLQ

- **Fila**: `AUTOMATION_QUEUE` (`elo-agendor-operations`), configurada em `wrangler.jsonc` com `max_batch_size: 1`, `max_concurrency: 1`, `max_retries: 4` (5 entregas totais: 1 inicial + 4 retries) e Dead Letter Queue `elo-agendor-operations-dlq`.
- **Envelope mínimo**: a mensagem da fila carrega somente `{ accountKey: tenantKey, operationId, version }`, com `tenantKey` de `__ELO_DEPLOYMENT__`, sem tokens OAuth, credenciais Agendor ou corpos de clientes.
- **Revalidação e envio (`createQueueExecutionDeps` / `resumeOperation`)**: antes de cada escrita no CRM, o consumidor verifica a política atual, o inbox canônico de todas as conversas associadas, os hashes das fontes (`message`, `contact`, `crm`) e os valores `before` observados no registro alvo. Após `POST`/`PUT`, confirma o efeito com `GET` antes de marcar o recibo como `confirmed`.
- **Retries e incerteza**: apenas rejeições conhecidas `429` permitem nova tentativa automática (respeitando `Retry-After` ou backoff de `10`, `20`, `40`, `80` e `160` segundos, limitado a 5 tentativas no ledger de execução). Timeout, erro desconhecido ou abandono de token de envio (> 30 s) preserva a reserva como `uncertain` e permite apenas reconciliação por `GET`, nunca repetição automática de `POST`. Esgotar as 4 redeliveries por erro envia a mensagem à DLQ, mantendo o estado recuperável no DO. Uma operação que só está esperando (`queued` ou `uncertain`) usa `message.retry` com o atraso do próximo `nextAttemptAt` e, na 5ª entrega, é confirmada (`queue_message_parked`) em vez de ir para a DLQ; o watchdog a entrega de novo a partir do estado durável.

## Cron de 5 min e watchdog

- **Cron**: `triggers.crons = ["*/5 * * * *"]` chama `scheduled()` → `accountState(env).maintainAccount(Date.now())`.
- **Alarme do DO**: `AutomationAccount` também agenda `ctx.storage.setAlarm` com intervalo `WATCHDOG_INTERVAL_MS = 300_000` (5 min), rearmando o alarme **antes** de enviar mensagens à fila para evitar que falhas transitórias da fila deixem trabalho pendente sem alarme.
- **Responsabilidades de `maintainAccount`**:
  1. Expirar evidências, snapshots, demandas, fatos, contextos, revisões, eventos e hints após **90 dias**, preservando `execution_tombstones` e deduplicação.
  2. Expirar reservas de envio abandonadas e liberar reconciliação segura.
  3. Republicar na `AUTOMATION_QUEUE` referências vencidas de operações em `queued` ou `uncertain`.
- O watchdog **nunca** interpreta conversas, não aciona agentes e não renova autorizações expiradas (que expiram em até 5 minutos).

## Gate de orçamento único (C13)

Toda requisição HTTP real para o Agendor — incluindo ferramentas diretas de leitura/escrita MCP, preparação de automação, listagem de discovery, download de anexos e verificação em fila — passa obrigatoriamente por `takeBudget` no DO `AutomationAccount`.

- **Limite**: **4 reservas por janela móvel de 10.000 ms por produto** (`crm` e `chat` possuem cotas independentes).
- **Relógio monotônico**: a tabela `budget_clock` garante avanço monotônico (`now = max(now, last_now)`) contra regressão de relógio.
- **Irrevogável**: uma reserva consumida não é reembolsada mesmo que a requisição upstream seja cancelada ou falhe.
- **Comportamento ao exceder**: a 5ª tentativa na janela recebe `{ allowed: false, retryAt }`, convertida em `BudgetDeferredError` (`UPSTREAM_RATE_LIMITED`, HTTP `429` com `Retry-After` e `retryAfterSeconds` no corpo do erro) ou adiamento explícito na preparação. As ferramentas MCP interativas de leitura (CRM e Chat) e as leituras de catálogo das escritas diretas envolvem o gate em `createWaitingBudgetGate`, que aguarda o `retryAt` por até uma janela (`10 s`, no máximo 4 novas tentativas) antes de devolver o erro, porque clientes agentes costumam disparar várias chamadas em paralelo. O envio das escritas diretas espera no máximo `5 s` (`DIRECT_WRITE_BUDGET_MAX_WAIT_MS`), porque acontece depois de `beginDispatch`, cujo prazo de recuperação só por leitura é de `30 s`. O gate só reserva ou lança `BudgetDeferredError`: um cancelamento durante a espera relança o adiamento, e o executor o trata como não enviado (`queued`), nunca como `uncertain`. Se o DO estiver indisponível, falha fechada (`UPSTREAM_UNAVAILABLE`, HTTP `503`).
- **Limitação arquitetural registrada (C13)**: como até leituras diretas concorrentes serializam por esse DO único, a vazão máxima global da instalação é estritamente limitada a 4 req/10s por produto, protegendo as credenciais compartilhadas do Agendor contra rajadas. Veja [ADR-005](decisions/ADR-005-budget-compartilhado-no-do.md).
