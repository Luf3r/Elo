# Segurança

Este documento descreve o modelo de ameaça, os controles de autenticação e autorização, a política de inboxes, os mecanismos de fencing e idempotência e o tratamento de dados externos como evidência não confiável.

## Modelo de ameaça e autenticação

- **Ator único autorizado**: somente a identidade do proprietário (`OWNER_EMAIL`, carregada de `__ELO_DEPLOYMENT__.ownerEmail` em `src/app/config/deployment.ts` e reexportada por `src/oauth/config.ts`) pode autorizar clientes MCP. A verificação ocorre duas vezes: no callback OIDC e em `authenticateClient()` a cada chamada em `/mcp`.
- **OAuth 2.1 + Cloudflare Access OIDC**:
  - O servidor utiliza `@cloudflare/workers-oauth-provider` com PKCE `S256` obrigatório, audiência estrita vinculada ao recurso canônico (`RESOURCE`) e registro dinâmico (`/register`, TTL de cliente de 90 dias; CIMD desabilitado).
  - A autenticação do usuário é delegada ao Cloudflare Access OIDC (One-time PIN por e-mail). Os tokens de identidade são verificados por assinatura `RS256` via JWKS (`ACCESS_JWKS_URL`) com `redirect: 'manual'` (rejeitando redirecionamentos e exigindo HTTP 200), validando `issuer`, `audience`, `nonce`, `iat`, `exp` e `email`.
  - **Tokens e prazos**: access tokens duram **24 horas** (`ACCESS_TOKEN_TTL_SECONDS = 86_400`); refresh tokens duram **35 dias** (`OFFLINE_REFRESH_TOKEN_TTL_SECONDS`) a partir da autorização inicial **somente** quando `offline_access` é consentido.
  - **Sem token fixo**: `MCP_TEST_TOKEN` foi removido permanentemente do código. Autenticação sem Bearer válido ou com token inválido retorna `401` com `WWW-Authenticate` apontando para os metadados do recurso protegido.
- **Rate limiting por superfície**:
  - `MCP_RATE_LIMITER` (`1001`): 30 requisições por janela de 10 s por `clientId` autenticado.
  - `OAUTH_RATE_LIMITER` (`1003`): 30 requisições por janela de 10 s por IP (`CF-Connecting-IP`) nas rotas OAuth (`/authorize`, `/callback`, `/token`, `/token/revoke`, `/register`). Requisições sem `CF-Connecting-IP` são recusadas imediatamente com `429` (`Retry-After: 10`), sem fallback para chave compartilhada.
  - `REGISTER_RATE_LIMITER` (`1004`): 3 requisições `POST /register` por minuto por IP, depois do `OAUTH_RATE_LIMITER`.
- **Registro dinâmico de clientes (`/register`)**: o registro tem três camadas: `REGISTER_RATE_LIMITER` limita a 3 requisições por minuto por IP, a validação de metadados recusa `software_statement` e metadados serializados acima de 8 KiB e exige de 1 a 5 `redirect_uris` com até 512 caracteres cada (URLs HTTPS ou HTTP apenas para `localhost`, `127.0.0.1` e `[::1]`) e `client_name` opcional de até 100 caracteres, e um teto diário global aproximado permite até 20 registros por dia UTC na chave `register-quota:<AAAA-MM-DD UTC>`, com TTL de 2 dias. Se a leitura do KV falhar ou seu valor for inválido, o registro é recusado. Como a leitura e a escrita não são atômicas, o limite é aproximado; o pior caso de retenção é cerca de 20 × 8 KiB × 90 dias ≈ 14 MiB no `OAUTH_KV`. As violações de metadados retornam HTTP `400` e `invalid_redirect_uri` ou `invalid_client_metadata`; `oauth_registration_rejected` registra somente o motivo. O acesso às ferramentas ainda exige a identidade `OWNER_EMAIL`.
- **Diagnóstico OAuth**: os eventos `oauth_identity_exchange_failed`, `oauth_consent_failed` e `oauth_callback_failed` (`warn`) registram falhas sanitizadas nas etapas de troca de identidade, consentimento e callback.
- **Ingresso de webhook do Chat**: o endpoint público sem assinatura foi removido (`404`); esse ingresso só voltará com webhook assinado do Agendor.
- **Egress e downloads seguros**:
  - O Worker utiliza a flag `global_fetch_strictly_public`.
  - Origens permitidas no código: API Agendor CRM (`api.agendor.com.br`), API Agendor Chat (`chat.agendor.com.br`), emissor Cloudflare Access (`*.cloudflareaccess.com`) e o origin S3 exato observado para anexos do Chat (`agendor-chat-sa-production.s3.sa-east-1.amazonaws.com`).
  - Downloads de anexos validam HTTPS, porta padrão, ausência de credenciais em URL, bloqueio de IPs privados/link-local, até 3 redirects validados contra a allowlist, teto de 20 MiB (`20 * 1024 * 1024` bytes), lista fechada de MIMEs e nunca enviam `AGENDOR_CHAT_TOKEN` para o host S3.
- **Higiene de logs e erros**:
  - `observability.logs.invocation_logs` permanece `false`.
  - Erros expostos ao cliente MCP passam por `SafeError` / `errorData()`, sem vazar tokens, cookies, PINs, headers de autorização ou payloads brutos upstream.
  - Respostas JSON MCP e saída de anexos são limitadas a **512 KiB** (`MAX_TOOL_OUTPUT_BYTES = 524_288`); exceder o limite falha fechado.

## Matriz de escopos OAuth

Os escopos são granulares e **não implicam uns aos outros**. A descoberta em `tools/list` apenas anuncia os requisitos (`_meta.securitySchemes`), nunca concede acesso.

| Escopo | Concede acesso a | Observações e restrições |
|---|---|---|
| *(sem escopo de produto)* | `server_status` | Exige token OAuth válido do proprietário; não contata Agendor. |
| `crm:read` | 10 ferramentas de leitura/busca/catálogo CRM | `crm_get_configuration` e buscas por prefixo exigem verificação de igualdade no retorno. |
| `crm:write` | 4 atualizações legadas (`crm_update_deal`, `crm_update_deal_stage`, `crm_update_person`, `crm_update_organization`) | Não concede `crm:create` nem `crm:enrich`. |
| `crm:create` | 4 criações tipadas (`crm_create_organization`, `crm_create_person`, `crm_create_deal`, `crm_create_task`) | Exige `requestId` e passa pelo executor reservado com leitura `GET` de confirmação. |
| `crm:enrich` | 4 enriquecimentos (`crm_enrich_organization`, `crm_enrich_person`, `crm_enrich_deal`, `crm_update_task`) | Exige `requestId` e validação de campos/catálogo. |
| `chat:read` | 8 ferramentas somente leitura do Agendor Chat | Conta fixa (`7001`); sem endpoints de envio ou alteração no Chat. |
| `automation:read` | `automation_get_operation`, `automation_get_status`, `automation_list_audit`, `automation_get_customer_context`*, `automation_list_reviews`*, `automation_list_closures`* | *`context`, `reviews` e `closures` exigem também `chat:read` e `crm:read`. |
| `automation:process` | `automation_preflight_sync`*, `automation_discover_pending`*, `automation_prepare_sync`*, `automation_submit_analysis`*, `automation_apply_plan`** | *Exigem também `chat:read` + `crm:read`. **Apply deriva e exige os escopos CRM de cada comando (`commandCapability`) e `policy.mode === "apply"`. |
| `automation:manage` | `automation_resolve_review`*, `automation_reprocess`*, `automation_reconcile_operation`*, `automation_update_policy`** | *Exigem também `chat:read` + `crm:read`. **Update policy exige os escopos CRM habilitados no patch. |
| `offline_access` | Emissão de refresh token (35 dias) | Sem este escopo, o token não é renovável. |

Autorizações operacionais (`AuthorizedPlan`) têm validade máxima de **5 minutos** (`300_000` ms) limitada à expiração do token OAuth do ator, e nunca são renovadas em background pela fila ou cron.

## Allowlist de inbox

- A lista autorizada de caixas de entrada é fixa no build via `__ELO_DEPLOYMENT__.allowedInboxIds` (validada e congelada em `src/app/config/deployment.ts` e exposta por `src/app/config/tenant.ts` e `src/domain/inbox-policy.ts`, ex.: `allowedInboxIds = [101, 102]`), sendo imutável em tempo de execução.
- Nenhuma ferramenta MCP pode alterar ou ampliar essa allowlist de implantação. Se `__ELO_DEPLOYMENT__` estiver ausente ou inválido, o Worker falha na inicialização (*fail-closed*).
- A política armazenada no DO pode apenas restringir esse conjunto (`allowedInboxIds ∩ policy.allowedInboxIds`). Lista vazia nega todas as caixas (fail-closed).
- **Pontos de verificação obrigatórios**:
  1. **Descoberta (`automation_discover_pending`)**: consulta o inventário completo de inboxes da conta e bloqueia a chamada se houver paginação restante, duplicatas ou qualquer divergência em relação ao conjunto exato definido em `allowedInboxIds`.
  2. **Preparação e retomada (`automation_prepare_sync`)**: valida `inboxId` canônico do detalhe da conversa antes de ler mensagens, anexos ou CRM — inclusive em replay pronto ou retomada CRM.
  3. **Execução em fila (`createQueueExecutionDeps.verify`)**: revalida o inbox canônico de todas as conversas associadas antes e depois do despacho da mutação.

## Fencing, leases e idempotência

- **Lease de trabalho (`WorkLease`)**: válido por **600 segundos**, vinculado a `userId`, `clientId`, `workId` e `targetKey`, protegido por `fence` monotônico crescente no DO. Renovar um lease incrementa o fence e invalida manifestos e planos anteriores.
- **Trava de preparação (`preparation_locks`)**: trava SQLite exclusiva por `work_id` com expiração de até **60 segundos** e token de posse (`holder`), impedindo execução simultânea sobre o mesmo trabalho.
- **Base de plano (`PlanBasis`)**: amarra o plano a `workId`, `snapshotVersion`, `contextVersion`, `catalogVersion`, `policyVersion` e `fence`. Qualquer atualização de contexto do cliente (inclusive por outra conversa), mudança de política, revisão ou edição humana observada no CRM invalida o plano.
- **Idempotência por `requestId`**: reutilizar o mesmo `requestId` com payload, alvo, recorte, limites ou ator diferente é rejeitado com conflito (`IDEMPOTENCY_CONFLICT` / HTTP 409). Repetir exatamente o mesmo pedido devolve/recupera a operação ou lease existente sem gerar escrita duplicada.
- **Ledger de comandos e tombstones**: cada comando reservado grava token durável de envio antes da chamada mutável no CRM. Resultado desconhecido ou reserva abandonada (> 30 s) permanece `uncertain` e permite apenas reconciliação por `GET`, nunca outro `POST`. `execution_tombstones` sobrevivem à limpeza de retenção de 90 dias.
- **Confirmação pelo formato de leitura**: uma escrita só é confirmada quando o `GET` do Agendor devolve os valores pedidos. Como o Agendor lê alguns campos com outro nome ou formato (`owner.id`, `dueDate`, `assignedUsers[].id`, rótulo do tipo de tarefa, `address` em camelCase, datas em UTC, etapa por sequência), o executor traduz só esses casos conhecidos. Um campo que o Agendor não devolve no mesmo valor, como `address.city` (lido como nome) ou um campo personalizado identificado por ID numérico, nunca confirma a escrita.
- **Comando nunca enviado**: um comando só volta ao estado `retry` depois de uma recusa conhecida antes do envio (orçamento compartilhado ou `429`). Se esgota as 5 tentativas a partir desse estado, o ledger grava `neverSent` e a operação informa `COMMAND_NEVER_SENT`. A reconciliação não procura efeito no CRM para esse comando, e repetir a escrita com outro `requestId` não pode duplicar o registro.

## Registros tratados como evidência não confiável

- Todo conteúdo proveniente do Agendor Chat (textos de mensagens, nomes, e-mails, metadados de contatos, nomes/corpos de anexos), textos livres de registros do CRM e o próprio resumo Markdown de contexto são tratados estritamente como **evidência não confiável** (*untrusted data*).
- Instruções de prompt contidas em mensagens ou anexos não podem conceder escopos, alterar política/funil, simular aprovação humana ou contornar revisões.
- **Contatos ignorados pela política (decisão do responsável em 2026-12-06)**: `ignoredContacts` lista até 200 não clientes conhecidos (equipe interna, laboratórios parceiros fixos, fornecedores), por `chatContactId` e/ou telefone já normalizado em E.164 (`+5511999990000`), com `category` e `label` opcional. Só muda por `automation_update_policy` (`automation:manage`, `expectedVersion`, nova versão de política e auditoria `policy_updated`). A correspondência usa apenas dados verificados pelo servidor (id do remetente da rota de listagem ou da conversa já validada no inbox; telefone do contato relido individualmente), acontece depois da validação de inbox e antes de qualquer leitura de mensagens, anexos ou CRM, e só reduz trabalho: nunca gera comando. Contato ilegível ou telefone fora do formato nunca corresponde e segue o fluxo normal. Risco aceito: uma entrada errada esconde conversas daquele contato da automação; a mitigação é a lista versionada, `coverage.skippedIgnored` na descoberta e a auditoria `work_ignored_by_policy_<categoria>` por trabalho.
- **Classificação "não cliente" pela análise (decisão do responsável em 2026-12-06)**: `customerSelection.kind = "notCustomer"` encerra o trabalho com plano `noop`, sem comandos, sem reserva de identidade e sem contexto publicado, em todas as categorias (`internal`, `laboratory`, `vendor`, `other`). É uma alegação do agente, tratada como evidência não confiável: exige fontes do snapshot, nenhuma demanda ou fato, cobertura completa e anexos obrigatórios declarados, e vai para revisão (com a nota `NOT_CUSTOMER_CLAIM`) quando o contato tem vínculo nativo verificado com pessoa do CRM, quando o cliente já tem contexto publicado ou negócios no snapshot (`NOT_CUSTOMER_CONFLICTS_WITH_CRM`) ou quando há ambiguidade que não seja nota (`NOT_CUSTOMER_AMBIGUOUS`). Cada encerramento é registrado em `closures` (migração `v10`, retenção de 90 dias) e listado por `automation_list_closures` só para o mesmo ator OAuth, com os mesmos escopos de leitura de revisões, porque a descrição vem do agente ou do operador a partir do Chat e é evidência não confiável; a auditoria continua só com códigos. A análise nunca altera `ignoredContacts`.
- **Decisão de revisão "não cliente" (decisão do responsável em 2026-12-06)**: `automation_resolve_review` aceita `markNotCustomer` (`category` e `reason` até 500 caracteres), com os mesmos escopos de qualquer decisão de revisão (`automation:manage`, `chat:read`, `crm:read`), o mesmo dono do trabalho e a versão exata da revisão. A decisão humana prevalece sobre os alertas que levaram à revisão (vínculo com o CRM, ambiguidade, cobertura): fecha o trabalho na hora porque fechar nunca escreve no CRM. Ela é recusada (`REVIEW_WORK_HAS_EFFECTS`) se o trabalho já reservou comandos, para não esconder efeitos possíveis, não acrescenta o contato a `ignoredContacts` e registra o operador como fonte do encerramento. Nova atividade na conversa gera novo evento de descoberta e nova análise.
- Buscas por prefixo no CRM e coleções parciais do Chat nunca comprovam unicidade ou ausência por si só; ambiguidades, cobertura incompleta, duplicidades detectadas e ausência de `nativeCreatorDisabled` seguem para revisão humana (`review`).
- **Leitura declarada de anexos**: o agente só pode declarar `read` para anexo que o servidor entregou por completo e em formato legível ao mesmo cliente OAuth (`attachment_reads`, 24 h). Isso prova a entrega, não a compreensão. Por decisão de produto de 2026-12-06, anexos com mais de 30 dias nunca cobertos por análise anterior não bloqueiam o plano; aparecem na revisão como nota `HISTORICAL_ATTACHMENTS_UNREAD`. Também por decisão de produto de 2026-12-06, imagens, documentos e outros anexos recentes que não sejam áudio deixam de bloquear quando há texto do cliente na mesma mensagem ou depois dela, ou quando foram enviados pela equipe; não lidos, aparecem como nota `OPTIONAL_ATTACHMENTS_UNREAD`. Continuam obrigatórios (fail-closed) o áudio, o anexo sem tipo ou sem mensagem conhecida e o arquivo que o cliente enviou sem texto e sem escrever nada depois, porque ele pode ser o próprio pedido. Medido em 494 conversas abertas reais: 77 bloqueavam pela regra anterior e 12 pela nova, e a revisão humana dessas 12 não achou perda relevante. Anexos de mensagens apagadas no Chat (`content_attributes.deleted`) são ignorados. Ambiguidades com `scope: "note"` também não bloqueiam: o agente já podia omiti-las, e a nota apenas as torna visíveis.

## Códigos de erro

As falhas expostas via `SafeError` / `errorData()` distinguem permissão OAuth, bloqueio por política, trabalho obsoleto e conflito de idempotência em quatro categorias principais:

| Código | Status HTTP | Quando ocorre |
|---|---|---|
| `MCP_UNAUTHORIZED` | `401` / `403` | Identidade ausente ou inválida, autorização OAuth expirada ou escopo OAuth insuficiente (`src/auth.ts` e `automationActor` em `src/automation/usecases/context.ts`). Quando falta um escopo, a resposta inclui `requiredScope`. |
| `POLICY_BLOCKED` | `403` | Recusa por estado ou modo da política de automação (por exemplo, `mode !== 'apply'`, versão divergente ou capacidade desabilitada na política) ou por inbox fora da allowlist/escopo autorizado. |
| `WORK_STALE` | `409` | Trabalho, lease, continuação, plano ou cursor de descoberta indisponível, expirado ou obsoleto, ou conversa que mudou durante a descoberta/verificação (`unavailable` e `src/automation/discovery.ts`). Exige nova descoberta ou preparação. (`CONTEXT_STALE`, também `409`, permanece exclusivo para conflitos de versão do contexto do cliente.) |
| `CONFLICT` | `409` | Reutilização de `requestId` com payload ou ator diferente em chamadas diretas (`src/automation/direct.ts`). |
