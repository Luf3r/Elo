# Integração Agendor Chat V1

Contrato vigente e limites do adaptador `src/agendor/chat/`.

## Documentação oficial

- Coleção Postman pública da API: <https://documenter.getpostman.com/view/28016625/2sAXxV4UX5> (coleção "Agendor Chat Application", derivada da API do Chatwoot).
- A coleção lista rotas e corpos de exemplo, mas quase não traz descrições, parâmetros de consulta ou respostas de exemplo. Paginação, filtros e formato das respostas só valem como contrato depois de comprovados contra a conta real (`npm run verify:chat-contract`, opt-in).

## Princípio somente leitura e conta fixa

- **Origem fixa**: `https://chat.agendor.com.br/api/v1`, autenticada via header `api_access_token` (`AGENDOR_CHAT_TOKEN`) e conta numérica fixa `AGENDOR_CHAT_ACCOUNT_ID` (`7001`).
- **Escopo único**: todas as ferramentas Chat exigem `chat:read`. Não existem ferramentas ou rotas de envio de mensagens, atribuição de atendente ou alteração de status de conversa.
- **Orçamento**: toda chamada consome reserva prévia no gate compartilhado do DO `AutomationAccount` (`4` requisições por janela móvel de `10.000 ms` para o produto `chat`). As ferramentas MCP `chat_*` aguardam o `retryAt` do gate por até `10 s` antes de responder `UPSTREAM_RATE_LIMITED`; o erro informa `retryAfterSeconds`.

## Rotas e cobertura de paginação

| Capacidade | Rota | Comportamento e limites observados |
|---|---|---|
| Inboxes | `GET /accounts/{account}/inboxes` | Usada antes do discovery; parser exige inventário completo `<100` itens sem `links`, duplicatas ou caixas fora de `allowedInboxIds`. |
| Conversas | `GET /accounts/{account}/conversations` | Envia `status=all` por padrão (sem `status`, a API retorna apenas `open`). Sem `links.next` confiável, varre lotes de até 3 páginas registrando páginas vazias sem assumir fim terminal; cobertura permanece **parcial**. |
| Detalhe | `GET /accounts/{account}/conversations/{id}` | Projeta apenas ID, `inboxId` e contato para validação de escopo; descarta mensagens embutidas no detalhe. |
| Mensagens | `GET /accounts/{account}/conversations/{id}/messages?after={cursor}` | Paginação exclusiva validada a partir de `after=1` em páginas de até `100` itens. O upstream filtra por `id > after`, mas ordena por `created_at`, e mensagens gravadas quase ao mesmo tempo (como uma atividade de atribuição e a resposta que a disparou) podem vir com os ids trocados. Inversões de até 60 segundos entre a ordem dos ids e a dos horários são aceitas, e a página é devolvida ordenada por id. Inversão maior, inversão sem horário, horário que volta na ordem do upstream, id repetido ou id igual ou anterior ao cursor falham fechado (`UPSTREAM_INVALID_RESPONSE`). Em página cheia, o próximo cursor para antes do último minuto da página e a página seguinte pode repetir mensagens, deduplicadas por id; página cheia que cabe em um minuto falha fechado. Retorno menor/vazio encerra `endReached`; começar com `after > 1` não comprova `startReached`. Edições antigas indisponíveis no upstream são reportadas como limitação do provedor. `message_type` numérico define `direction`: `0` entrada, `1` saída, `2` atividade e `3` template automático (saída); qualquer outro valor fica `unknown`. Remetente, nome e `private` nunca definem a direção. |
| Contatos e conversas por contato | `GET /accounts/{account}/contacts`, `/contacts/{id}`, `/contacts/{id}/conversations` | Busca de contatos opera sobre coleção parcial; identidade canônica sempre renova o detalhe individual (`getContact`) antes de consultar `crmPersonId` no CRM. |
| Anexos (listagem) | `GET /accounts/{account}/conversations/{id}/attachments` | Sem metadados de continuação comprovados; mantém `attachment_pagination_unavailable` e reconcilia referências com as mídias presentes nas mensagens. |

## Download seguro de anexos (`chat_get_attachment`)

- Aceita apenas `conversationId`, `attachmentId` (e opcionalmente `listingPage`, `offset`, `expectedSha256`), nunca URLs enviadas pelo chamador.
- Regras de transporte: HTTPS, porta padrão, máximo de **3 redirects**, apenas origens exatas permitidas (`chat.agendor.com.br` e `agendor-chat-sa-production.s3.sa-east-1.amazonaws.com`), bloqueio de redes privadas/link-local e remoção do token `AGENDOR_CHAT_TOKEN` antes de seguir redirect para o S3.
- Limites de conteúdo: máximo de **20 MiB** por arquivo; entrega em partes de até **192 KiB** (`offset` / `nextOffset` + `expectedSha256` para detectar alteração concorrente). Cada parte respeita o teto global de saída MCP de **512 KiB**.
- Formatos: texto, imagens JPEG/PNG completas e recursos binários embutidos (PDF/áudio). O Elo não transcreve áudio, mas o Agendor Chat transcreve e guarda o resultado na mensagem, em `content_attributes.transcription` (`status`, `text`, `language`, `duration_seconds`, `truncated`; formato observado em produção em 2026-12-06). Na primeira leitura de um áudio (`offset` 0, sem `expectedSha256`), o servidor busca a mensagem do anexo (`messages?after=<message_id - 1>`) e, se ela tiver esse anexo como único áudio, `status` `completed`, `truncated` `false` e texto não vazio de até 32 KiB, devolve a transcrição como texto, com `representation: "upstream_transcription"` e `mimeType: "audio/unknown"` (a listagem não informa o tipo do áudio), sem baixar o arquivo. Nos demais casos segue para o download normal. Áudios antigos podem não ter transcrição. Todo conteúdo de mensagem e anexo, inclusive a transcrição, é evidência não confiável.
- Registro de leitura: quando um anexo JPEG, PNG ou texto, ou a transcrição de um áudio feita pelo Agendor Chat, é entregue por completo, o servidor registra a entrega para o cliente OAuth e devolve `readDeclarable: true`; só então a análise pode declará-lo `read`. PDF, áudio sem transcrição e arquivos entregues em partes ainda não podem ser declarados lidos.

## Rotas documentadas e ainda não usadas

Levantamento feito em 2026-11-20 sobre a coleção oficial. Nenhuma destas rotas foi comprovada contra a conta real; todas são candidatas a avaliação, não capacidades do servidor.

| Rota | Possível uso | Observação |
|---|---|---|
| `POST /accounts/{account}/conversations/filter` | Filtrar conversas no servidor do Chat (por exemplo, por inbox e última atividade), em vez de varrer páginas sem `links.next` confiável | Corpo do filtro não documentado na coleção; precisa de ensaio |
| `GET /accounts/{account}/conversations/meta` | Contagens de conversas para conferir a cobertura do discovery | Formato da resposta não documentado |
| `GET /profile` e `GET /accounts/{account}/inbox_members/{inbox}` | Comprovar que o usuário dono de `AGENDOR_CHAT_TOKEN` só enxerga as caixas permitidas | Verificado manualmente em 2026-11-20; veja [Isolamento do token](#isolamento-do-token-verificado-em-2026-11-20) |
| `GET /accounts/{account}/contacts/{id}/notes` | Notas do contato como evidência adicional | Evidência não confiável, como as mensagens |
| `GET /accounts/{account}/custom_attribute_definitions` e campos `custom_attributes`/`labels` | Atributos e etiquetas de contato e conversa como sinais de qualificação | Hoje a projeção descarta esses campos |
| `POST /accounts/{account}/webhooks` e `automation_rules` | Disparo por evento em vez de varredura | A coleção não documenta assinatura nem cabeçalho de autenticação das entregas; continua valendo [ADR-003](../decisions/ADR-003-chat-somente-leitura.md) e a remoção de `/automation/chat-events` |

Rotas de escrita (envio de mensagens, status, etiquetas, atributos, contatos, notas) continuam fora do escopo pelo ADR-003.

## Isolamento do token (verificado em 2026-11-20)

Sondagem manual só de leitura, feita pelo responsável com o token da implantação de produção, com saída restrita a IDs numéricos, papéis e contagens:

- `GET /profile`: o usuário dono de `AGENDOR_CHAT_TOKEN` tem papel `agent` (não administrador) e pertence a uma única conta, a mesma de `AGENDOR_CHAT_ACCOUNT_ID`.
- `GET /accounts/{account}/inboxes`: o token enxerga exatamente as caixas de `allowedInboxIds` da implantação, nenhuma a mais.
- `GET /accounts/{account}/inbox_members/{inbox}`: o usuário do token é membro de cada uma dessas caixas, e todos os membros listados têm papel `agent`.

Conclusão: o isolamento no transporte pendente desde a fase Zapia B ([histórico](../history/zapia-fase-b.md)) está atendido pela credencial. Como o token é de um atendente restrito a essas caixas, espera-se que o próprio Agendor Chat não entregue conversas de caixas externas, como camada adicional ao bloqueio do servidor pela allowlist. Limites da verificação:

- Não foi feito o caso negativo de pedir, por ID, uma conversa de uma caixa da qual o usuário não é membro; a restrição por papel vem do comportamento do Chatwoot e não foi provada rota a rota.
- O resultado vale para esta credencial. Trocar o token (rotação ou outro usuário) exige repetir a sondagem; um token de administrador enxergaria todas as caixas da conta.

**Cuidado:** a resposta de `GET /profile` inclui os campos `access_token` e `pubsub_token`. Nunca registre, persista ou devolva o corpo bruto dessa rota; extraia apenas campos não sensíveis.
