# Master: arquitetura atual e caminho para um Master único com vários sistemas

Análise feita em 2026-12-17, somente leitura. Ninguém mexeu no código.
- Base: pasta `SaaS Restaurante\Master`, no branch `site-comercial-futurista`, com alterações do dono ainda não commitadas (WIP).
- Os caminhos citados são relativos a `Master\`, a não ser quando indicado.

**Objetivo do dono:** ter **um único Master**. Nele, escolher o sistema (Comandiva, Tecnocel e outros), ver os clientes daquele sistema e fazer a manutenção. Quem vai implementar é a sessão do Tecnocel.

---

## 1. O que é o Master hoje

É o serviço central do SaaS Comandiva (antigo `saas-core`). Ele guarda:
- planos, features e limites;
- assinaturas e cobrança pelo Mercado Pago;
- o cadastro dos clientes (hoje chamados de "restaurantes");
- o Painel Master (Super Admin);
- o Modo Suporte;
- o site comercial em `/comercial`.

O Master **nunca guarda dado operacional** do cliente (pedidos, cardápio, clientes finais). Cada cliente roda a **própria instância isolada** (um Docker por cliente), que consulta o Master.

**Stack:**
- Servidor: Node 22, Express, tRPC 11 (sem superjson; datas em epoch-ms), Drizzle e MySQL 8.4.
- Painel: React 19, Vite, wouter 3, Tailwind 4 e react-query.

**Infraestrutura:**
- `docker-compose.saas-core.yml` sobe dois serviços:
  - `db`: mysql em `127.0.0.1:3307`;
  - `app`: em `127.0.0.1:4000`, com healthcheck em `/readyz`.
- O Caddy, de fora, faz o HTTPS.
- `infra/entrypoint.sh` roda nesta ordem: espera o banco → `drizzle-kit migrate` → `seed-plans.ts` → `bootstrap-platform-admin.ts` → app.
- Backup em `scripts/backup-db.mjs`: mysqldump, criptografia opcional e cópia S3 opcional.
- Alertas pelo Telegram (`server/_core/telegramService.ts`), com remoção de segredos e limite de 1 alerta a cada 10 min por tipo.

### Estrutura de pastas

```
Master/
├── server/_core/      infraestrutura: index (Express), env, trpc/context, sessões, apiKey, telegram,
│                      mercadoPago*, instanceHealth, panelHostGuard, supportToken, maintenanceAssistant…
├── server/routers/    tRPC: public, sync, billing, support, restaurants, plans, subscriptions, masterPanel/*
├── server/db/         acesso ao banco por domínio (restaurants, subscriptions, plans, auditLog…)
├── drizzle/schema/    tabelas (uma por arquivo); drizzle/00xx_*.sql = migrations (só aditivas)
├── shared/            código usado por servidor e painel (permissions, format, branding, siteTracking)
├── client/src/        Painel Master (pages/, components/, hooks/, lib/)
├── scripts/           seed de planos, bootstrap do admin, backup/restore, CLIs de emergência, sync do site
└── infra/             Dockerfile e entrypoint
```

---

## 2. Servidor

### 2.1 Entrada (`server/_core/index.ts`)

**Checagens no boot.** O processo não sobe se faltar:
- `OPERATOR_TOKEN` com pelo menos 32 caracteres;
- `PLATFORM_JWT_SECRET` com pelo menos 32 caracteres;
- em produção, o secret do webhook do Mercado Pago, quando houver token do Mercado Pago.

**Cabeçalhos de segurança:** CSP, nosniff, X-Frame-Options DENY e HSTS.

**Ordem do pipeline:**
1. guarda de host do painel;
2. `/healthz`, `/readyz` (faz `SELECT 1`) e `/version`;
3. body parsers;
4. webhooks do Mercado Pago;
5. `/api/track`;
6. `/api/trpc`;
7. `/comercial` (site futurista);
8. estáticos do painel.

**Rate limit:** fica em memória e é por chave, sem limite global. O login aceita 5 tentativas em 15 min por IP+e-mail. O contador zera quando o servidor reinicia.

**`PANEL_HOST`** (`panelHostGuard.ts`, ver `docs/painel-privado.md`): o painel só responde num subdomínio secreto. No domínio público ficam só:
- `/comercial`, os webhooks, `/healthz` e `/readyz`;
- os namespaces tRPC `sync, support, billing, public, restaurants, plans, subscriptions`.

**Variáveis de ambiente (`env.ts`):**

| Grupo | Variáveis |
|---|---|
| Banco | `DATABASE_URL` |
| Segredos e cookie | `OPERATOR_TOKEN`, `PLATFORM_JWT_SECRET`, `PLATFORM_SESSION_COOKIE_NAME`, `COOKIE_SECURE` |
| Painel e site | `PANEL_HOST`, `TRUST_PROXY`, `COMMERCIAL_SITE` |
| Login | `PLATFORM_REQUIRE_2FA`, `BOOTSTRAP_SUPERADMIN_*` |
| Modo Suporte | `SUPPORT_SESSION_TTL_MS` |
| Mercado Pago | `MERCADO_PAGO_ACCESS_TOKEN`, `MERCADO_PAGO_WEBHOOK_SECRET` |
| E-mail | `RESEND_API_KEY`, `EMAIL_FROM*`, `COMMERCIAL_SITE_URL` |
| Assistente de manutenção | `ANTHROPIC_API_KEY` |
| Alertas | `TELEGRAM_*` |
| Outros | `INTERNAL_DEMO_RESTAURANT_IDS`, `GIT_COMMIT` |

`IMPLEMENTATION_FEE_CENTS` não é mais usada.

### 2.2 Os 4 tipos de acesso (`server/_core/trpc.ts` e `context.ts`)

| Procedure | Quem usa | Como prova quem é |
|---|---|---|
| `publicProcedure` | site comercial | ninguém prova nada |
| `restaurantProcedure` | **a instância do cliente** | `Authorization: Bearer <apiKey>`. O sha256 da chave é procurado em `restaurants.apiKeyHash`. Se o status do cliente não for `active`, devolve 401 |
| `platformAdminProcedure` / `platformAdminProcedureFor(area)` | admin do painel | cookie JWT, conta ativa e 2º passo (se obrigatório). A variante `For` exige também a área |
| `operatorProcedure` | scripts/CLI | header `x-operator-token`, comparado em tempo constante |

Cada canal é separado: cookie para o admin, Bearer para a instância, header para os scripts. Um não serve no lugar do outro.

### 2.3 Routers tRPC (`server/routers/index.ts`)

- **`public`** (site comercial):
  - `plans`;
  - `signup`: cria o cliente direto, sem pagamento;
  - `signupStatus`;
  - `uploadMenuReference`: o cardápio vai para o Telegram e não é salvo.
- **`sync`** (instância):
  - `mySnapshot`: devolve a licença;
  - `plans`: devolve o catálogo.
- **`billing`** (instância, self-service do cliente): `changePlan`, `cancelSubscription`, `reactivateSubscription`, `paymentHistory`.
- **`support`** (instância): `redeem`, `checkSession`, `logWrite`, `end`.
- **`restaurants`, `plans`, `subscriptions`** (operador/CLI).
- **`masterPanel.*`** (painel). Cada sub-router e a área de permissão que ele exige:

| Sub-router | Área exigida | Procedures |
|---|---|---|
| `auth` | pública | `me`, `login`, `verifySecurity`, `logout` |
| `security` | só a sessão | `status`, `setAnswers`, `disable`, `revokeAllSessions` |
| `team` | `equipe` | `list`, `create`, `update`, `setActive` |
| `restaurants` | `restaurantes` | `create`, `list`, `detail`, `subscriptionEvents`, `assignPlan`, `updateSubscriptionStatus`, `updateContact`, `setStatus`, `markDelivered`, `forceSyncRemote`; **só owner**: `updateDeploymentUrl`, `rotateApiKey` |
| `plans` | `planos` | `list`, `savePlan`, `saveFeature`, `setPlanFeature`, `setPlanLimit` |
| `billing` | `billing` | `startMercadoPagoSubscription` |
| `dashboard` | `billing` | `summary` (MRR etc.), `siteStats` |
| `support` | `modo_suporte` | `start`, `setMode`, `listActive`, `end` |
| `maintenance` | `manutencao` | `ask` (assistente de IA, só leitura) |
| `health` | `manutencao` | `list`, `checkNow` (**WIP, não montado**: ver §7) |
| `settings` | `aparencia` para editar | aparência |
| `auditLog` | `auditoria` | `list` |

Quando um erro interno inesperado acontece, o Master manda alerta ao Telegram com a área (`trpc.ts:14-46`).

### 2.4 Autenticação do painel

**Senha e 2º passo:**
- Senha com hash.
- O 2º passo é opcional por conta: pergunta "melhor amigo de infância" + PIN de 4 dígitos, guardados só como hash scrypt (`securityAnswers.ts`).
- O TOTP antigo ficou só como colunas sem uso.

**Sessão:**
- JWT HS256 com validade absoluta de 12h, em cookie httpOnly com sameSite=lax.
- Revogação no servidor por `sessionsValidAfter`.

**Papéis:**
- `owner` tem todas as áreas.
- `member` tem só as áreas marcadas (`shared/permissions.ts`): `restaurantes, planos, auditoria, modo_suporte, billing, equipe, manutencao, aparencia`.
- Travas contra escalada de privilégio (`team.ts`): só owner cria owner; member só concede áreas que ele próprio tem.
- **Não há escopo por sistema.**

**Emergência:**
- `bootstrap-platform-admin.ts` cria a primeira conta.
- CLIs: `set-superadmin-password.ts` e `reset-platform-admin-2fa.ts` (apaga a pergunta, o aplicativo e os códigos de recuperação da conta).

**Segundo passo do login (2026-12-22):** o servidor pede tudo o que a conta tem cadastrado: pergunta + 4 números, código do aplicativo (ou de recuperação), ou os dois. Com `PLATFORM_REQUIRE_2FA=true`, conta sem o aplicativo entra, mas só abre a tela Segurança até cadastrar. A migração 0019 apaga as sobras do TOTP antigo e roda sozinha ao subir a versão.

---

## 3. Banco (Drizzle/MySQL, `drizzle/schema/*`, migrations 0000–0016)

Todas as datas são `bigint` em epoch-ms. Não há FKs declaradas, só índices.

| Tabela | Conteúdo |
|---|---|
| `restaurants` | `name`, contatos, `apiKeyHash` (único), `apiKeyPrefix` (`rk_live_…`), `status` (`active\|suspended\|cancelled`), `deploymentUrl`, `deliveryDueAt`, `deliveredAt`, `promoEligible`, `notes`, `cancelledAt`. **Sem coluna de sistema.** |
| `plans` | `key` **mysqlEnum fixo** `essencial\|profissional\|premium` (único), `name`, `priceCents`, `maintenanceCents`, `position` (única), `active` |
| `features` | `featureId` (PK texto), `name`, `description`, `category`. **Catálogo global** |
| `plan_features` | (`planId`, `featureId`) |
| `plan_limits` | (`planId`, `resourceKey`) → `limitValue` (null = ilimitado) |
| `subscriptions` | **uma por cliente** (único em `restaurantId`), `planId`, `status` (`trial, active, payment_pending, past_due, cancel_at_period_end, canceled, suspended, ended`), períodos, `gateway` (`MANUAL\|MERCADO_PAGO`), ids do gateway, `scheduledPlanId`, `pastDueSince`, promoção |
| `billing_payments` | pagamentos por assinatura |
| `subscription_events` | histórico append-only (antes/depois, ator) |
| `webhook_events` | idempotência de webhooks (`gateway` + `gatewayEventId` únicos) |
| `platform_audit_log` | auditoria do painel e do suporte; `entityType` é texto livre. **Triggers impedem UPDATE/DELETE** (`drizzle/0003`) |
| `platform_admins` | contas do painel: `role`, `permissions` (JSON), 2º passo, `sessionsValidAfter` |
| `support_sessions` | `restaurantId`, `platformAdminId`, `tokenHash`, expiração, `mode` (`leitura\|alteracao`), `reason` |
| `signup_payments` | fluxo antigo de taxa de implantação (desativado em 2026-10-09) |
| `master_panel_settings`, `site_events` | aparência do painel e medição anônima do site |

**Seed** (`scripts/seed-plans.ts`): só cria o que falta e preserva o que foi editado no painel. As features são todas de restaurante: `kitchen, tables_qr, call_waiter, request_bill, commands, reservations, promotions, reports_*`…

---

## 4. Contrato entre o Master e cada instância (o que o Tecnocel em Laravel precisa implementar)

### 4.1 Identificação

A instância tem no `.env`:
- `SAAS_CORE_URL`: endereço do Master;
- `SAAS_CORE_API_KEY`: formato `rk_live_` + 64 hex. Aparece **uma vez** na criação ou na rotação; o Master guarda só o hash;
- `SUPPORT_SESSION_SECRET`: segredo local para o cookie de suporte.

### 4.2 Formato de rede (tRPC 11 sem transformer e sem batch)

- **Query:** `GET {SAAS_CORE_URL}/api/trpc/<procedure>?input=<JSON url-encoded>`.
- **Mutation:** `POST {SAAS_CORE_URL}/api/trpc/<procedure>`, com corpo = JSON do input (sem envelope) e `Content-Type: application/json`.
- **Headers:** `Authorization: Bearer <SAAS_CORE_API_KEY>`.
- **Sucesso:** `{"result":{"data": ...}}`.
- **Erro:** `{"error":{"message","code","data":{...}}}`, com HTTP 400, 401, 403, 404, 409 ou 429.

### 4.3 A instância chama o Master

**1. `GET sync.mySnapshot`** (licença). Chamado no boot e a cada 5 min.

Resposta:
```
{ restaurantId, planKey, planName, status, features: string[],
  limits: { [resourceKey]: number|null },
  lockedFeatures: { [featureId]: { requiredPlanKey, requiredPlanName } },
  currentPeriodEnd, syncedAt, scheduledPlanKey|null, scheduledPlanName|null }
```

- O Master devolve `features` **vazio** se o status for `ended`, `canceled`, `suspended` ou `payment_pending`, ou se estiver em `past_due` há mais de 5 dias.
- Essa chamada também aplica downgrades e cancelamentos agendados que já venceram.

**2. `GET sync.plans`**: catálogo para a tela "Meu Plano".

**3. Self-service de cobrança** (opcional):
- `POST billing.changePlan` com `{planKey, payerEmail, backUrl (https público), deviceId?}`. Devolve `{checkoutUrl}`, `{scheduled, effectiveAt, planKey}` ou `{applied}`.
- `cancelSubscription`, `reactivateSubscription` e `GET billing.paymentHistory`.

**4. Modo Suporte:** `POST support.redeem`, `support.checkSession`, `support.logWrite` e `support.end` (detalhes em 4.5).

### 4.4 O Master chama a instância (rotas que a instância precisa expor)

- **`POST /api/webhooks/license-refresh`:** sem autenticação, com rate limit (5/min). Só antecipa o sync. Quem dispara é o botão "Forçar sincronização".
- **`GET /readyz`:** 200 `{ok:true}`, ou 503 se o banco estiver fora.
- **`GET /version`:** `{version, commit}`.
- **Página `/suporte/entrar`:** lê o token do fragmento `#token=…`.
- **Retorno do Mercado Pago:** `<deploymentUrl>/admin/plano`.

O `deploymentUrl` precisa ser https público; o Master recusa IP privado (`urlSafety.ts`).

### 4.5 Modo Suporte: protocolo completo (siga a versão do **Master**, não a cópia atual do Comandiva)

1. **O admin abre o link no painel.**
   - Chama `masterPanel.support.start` com `{clientId, reason (10–200 caracteres), mode: leitura|alteracao}`.
   - Fica uma sessão por cliente.
   - O Master grava na auditoria, avisa no Telegram e devolve `entryUrl = <deploymentUrl>/suporte/entrar#token=sup_<64hex>`.
   - O token vale para resgate por **3 min**.
2. **A instância resgata o token.**
   - Chama `support.redeem {token}` e recebe `{supportSessionId, restaurantName, platformAdminEmail, expiresAt, mode}`.
   - Cria um cookie assinado com `SUPPORT_SESSION_SECRET`, que expira em `expiresAt`.
3. **A instância revalida a sessão.**
   - Em toda requisição em suporte: `support.checkSession {supportSessionId}` → `{active, mode}`.
   - Cache de 15 s. Se o Master não responder, a sessão cai (**falha fechada**).
4. **A sessão de suporte entra como admin do cliente.** O cliente **nunca** perde o controle de:
   - Pix e gateways de pagamento;
   - outras contas admin;
   - billing/assinatura.
5. **Antes de toda escrita,** a instância chama `support.logWrite {supportSessionId, procedurePath, summary}`.
   - A escrita só acontece se a resposta for `{accepted:true}`.
   - `{accepted:false, reason:"sessao_inativa"|"modo_leitura"}` bloqueia a escrita.
   - O `summary` é estrito e sem texto livre:
     - `fields`: até 40 nomes de campo;
     - `ids`: até 20 inteiros ou listas;
     - `codes`: até 20, no formato `^[A-Za-z0-9_-]{1,32}$`;
     - `flags`: até 20 booleanos.
   - `procedurePath` segue `^[A-Za-z][A-Za-z0-9_.]{0,99}$`.
6. **"Sair"** chama `support.end`. A instância mostra um banner fixo de "Modo Suporte ativo" enquanto a sessão durar.

> O Comandiva hoje está **atrás** desse contrato: manda o `logWrite` depois da escrita, sem esperar resposta, e ignora `mode`. Por isso o modo leitura não funciona nele. O Tecnocel deve implementar a versão acima.

### 4.6 Bloqueio por plano e assinatura (no lado da instância)

- **Por feature:** um middleware `requireFeature(featureId)` devolve 403 com `featureLocked{featureId, requiredPlanKey, requiredPlanName}`.
- **Por limite:** cada recurso tem a sua chave (`resourceKey`), por exemplo usuários e lojas.
- **Na tela inteira:** bloqueia quando o status for `ended`, `canceled` ou `suspended`. A tela do plano fica sempre liberada.
- **Fail-open:** antes do 1º sync, libera tudo. Se o sync falhar, mantém o último snapshot.
- **Atenção:** suspender o *cliente* (`restaurants.status`) faz o sync devolver 401, e a instância congela no último snapshot. O bloqueio real vem do status da **assinatura**.

---

## 5. Painel Master (frontend)

- **Rotas** (`client/src/App.tsx`): `/login`, `/` Dashboard, `/restaurantes`, `/restaurantes/:id`, `/planos`, `/auditoria`, `/equipe`, `/manutencao`, `/aparencia`, `/seguranca`. As páginas são lazy.
- **Layout** (`components/PanelLayout.tsx`):
  - menu fixo `NAV_ITEMS`, com `{label, path, area}`, filtrado pelas permissões do admin;
  - logo Comandiva;
  - tema calculado pela cor de fundo (`lib/applyPanelTheme.ts` + `shared/deriveSurfacePalette.ts`);
  - cada página monta o próprio `<PanelLayout>`.
- **Páginas:**
  - **Dashboard:** MRR, cadastros, status e funil do site.
  - **RestaurantList:** filtros, paginação de 25, "Novo restaurante" mostra a chave uma vez.
  - **RestaurantDetail:** abas `dados | plano | pagamentos`; botões de plano, status, `deploymentUrl`, rotacionar a chave, marcar entregue, forçar sync, Modo Suporte, iniciar cobrança no Mercado Pago.
  - **Plans:** matriz feature × plano, com preço e limites.
  - **AuditLog**, **Equipe**, **Manutencao** (versão + assistente de IA), **Aparencia**, **Seguranca**.
- **Cliente tRPC:** `httpBatchLink` em `/api/trpc`, com `credentials: "include"`.

---

## 6. O que está preso a restaurante e o que já é genérico

### Já genérico e reaproveitável
- Login, 2º passo, sessões revogáveis, rate limit, equipe owner/member com travas, CLIs de emergência.
- Os 4 canais de acesso e o alerta de erro por área.
- Auditoria append-only (`entityType` livre) e `subscription_events`.
- **Motor de licença:** plano → features → limites → snapshot com `lockedFeatures` e plano mais barato.
- **Máquina de estados da assinatura:** trial, active, past_due com 5 dias de carência, agendamentos e cancelamento.
- Mercado Pago: preapproval, webhook com assinatura, reconsulta e idempotência.
- API key com hash e rotação; `deploymentUrl` com proteção anti-SSRF.
- Health check (`/readyz` + `/version`), que serve qualquer sistema.
- Protocolo do Modo Suporte, desde que cada sistema implemente o seu lado.
- Infraestrutura: compose, entrypoint, backup, Telegram, CSP, guarda de host.

### Preso a restaurante ou ao Comandiva (o que muda)
1. **Entidade:** tabela `restaurants`, colunas `restaurantId` em `subscriptions`/`support_sessions`/`signup_payments`, `ctx.restaurant`, `restaurantProcedure`. **Não há coluna de sistema.** Lista, dashboard, health e suporte misturam todos os clientes.
2. **Planos globais:** `mysqlEnum` fixo `planKeyValues`, `unique(key)` e `unique(position)`. O mesmo enum aparece repetido em zod (`routers/restaurants.ts`, `subscriptions.ts`, `public.ts`, `masterPanel/restaurants.ts`, `masterPanel/plans.ts`) e no client (`RestaurantList.tsx`, `RestaurantDetail.tsx`).
3. **Catálogo de features global** (`featureId` é PK, sem sistema). `computeSnapshotForRestaurant` cruza com todas as features.
4. **Rotas da instância fixas:** `/api/webhooks/license-refresh`, `/suporte/entrar`, `/admin/plano`.
5. **Regras de negócio no código:**
   - trial de 7 dias contado da "entrega do cardápio";
   - SLA de 10 dias úteis;
   - promoção de lançamento;
   - `INTERNAL_DEMO_RESTAURANT_IDS`;
   - envio de cardápio no cadastro;
   - e-mails com texto de cardápio.
6. **Marca e textos:**
   - `PLATFORM_NAME = "Comandiva"` (`shared/branding.ts`, aparece até no texto do Mercado Pago);
   - logo no layout;
   - `client/index.html`;
   - prompt da IA ("SaaS de restaurantes");
   - mensagens do Telegram;
   - rótulos "Restaurantes / Novo restaurante" etc.;
   - mapa fixo do `Badge`.
7. **Valores literais:**
   - `entityType: "restaurant"` e ações `restaurant.*` na auditoria;
   - `externalReference` `restaurant:<id>` no Mercado Pago. Trocar é seguro, porque o webhook procura pelo `gatewaySubscriptionId`;
   - prefixo `rk_live_`.
8. **Permissões:** área `restaurantes`, sem escopo por sistema.
9. **Provisionamento:** `systemProvisioning.ts` gera o comando `provision-client.mjs` do app Node do Comandiva (MySQL + S3, portas `5000 + id*10`).
10. **Rotas do painel e guarda:** `/restaurantes` e a regex `PANEL_SPA_ROUTE` (`panelHostGuard.ts:20`).
11. **Site comercial e cadastro público:** só do Comandiva.

---

## 7. Pendências do Master atual: corrigidas em 2026-12-17 (sem commit e sem publicar)

As 4 pendências conferidas no código foram corrigidas na pasta principal, junto do trabalho do dono que ainda não tem commit.

- **Saúde ligada.**
  - `health` foi montado em `masterPanel/index.ts`.
  - Rota `/saude` no `App.tsx`, item "Saúde" no menu na área `manutencao`, e `saude` incluído em `PANEL_SPA_ROUTE`.
  - O agendador saiu do topo de `health.ts`. Agora roda em `server/_core/index.ts`, depois do `listen`: 1ª rodada após 30 s, depois a cada 5 min, e nunca em teste.
- **Botão do Modo Suporte.**
  - A janela de confirmação pede o motivo (10 a 200 caracteres, com contador) e o modo ("Só leitura", o padrão, ou "Leitura e alteração").
  - Mostra o erro do Master, por exemplo outra sessão em andamento.
  - `ConfirmDialog` ganhou `children` e `confirmDisabled`, ambos opcionais e compatíveis com o uso atual.
  - Ainda não há UI para `setMode` no meio da sessão.
- **Dashboard.**
  - O item do menu agora fica na área `billing`, a mesma que o servidor exige.
  - Quem não tem essa área é levado para a primeira página do menu que pode abrir. As consultas nem são feitas.
- **Comandiva alinhado ao contrato 4.5.**
  - `server/_core/supportWrite.ts` (novo): toda mutation feita em sessão de suporte, nunca com login real, chama `support.logWrite` ANTES de executar.
    - O `summary` é seguro: só nomes de campo, ids numéricos e booleanos.
    - A mutation só roda com `accepted: true`.
    - Falha fechada: se o Master não responder, dá erro HTTP ou recusa, nada é alterado.
    - Em modo `leitura`, a mutation é recusada localmente, sem consultar o Master.
  - O modo **não vai no cookie/JWT**.
    - `getSupportSessionStatus` lê `{active, mode}` do `checkSession`, com cache de 15 s. Modo ausente ou desconhecido vale como `leitura`.
    - Uma recusa do Master limpa esse cache.
  - `auth.me` devolve `supportMode`, e a faixa de suporte mostra "somente leitura" ou "leitura e alteração".
  - `auth.logout` e `support.exit` continuam `publicProcedure`, então uma sessão em leitura consegue sair.
- **Ordem de publicação obrigatória: Master primeiro (com a migration `0016_support_mode_reason`), depois o Comandiva.**
  - O Comandiva novo, ligado ao Master antigo, recusa toda alteração em suporte: o `logWrite` antigo não devolve `accepted`.
  - Além disso, o `checkSession` antigo não manda `mode`, então tudo fica em leitura.
- **Verificado:**
  - Master: `tsc`, 461/461 testes e lint dos arquivos alterados.
  - Comandiva: `tsc`, 545 testes com 21 pulados, e lint dos arquivos alterados.
- **Não verificado:** as telas no navegador.
- **Problemas que já existiam:**
  - `eslint .` do Master falha por causa da cópia gerada `client/comercial-futurista/`, ignorada no git mas não no ESLint, e de 11 erros em `AuditLog`, `RestaurantList`, `restaurants.ts` e `instanceHealth.ts`.
  - `public-signup-no-fee.test.ts` é intermitente.

---

## 8. Proposta de caminho para o Master único com seletor de sistema

É só uma sugestão para a sessão do Tecnocel avaliar e confirmar com o dono antes de implementar.

### 8.1 Dados (migrations só aditivas)
1. **Nova tabela `systems`:**
   - `key` (`comandiva`, `tecnocel`), `name`, `logoUrl`, `active`;
   - configuração do contrato: caminhos da instância (`supportEntryPath`, `planReturnPath`, `licenseRefreshPath`) e regras (dias de trial, se tem "entrega").
2. **`restaurants` ganha `systemKey`** (padrão `comandiva` para os existentes). Renomear para `clients` é opcional e pode vir depois; por ora dá para manter o nome e tratar como "cliente".
3. **`plans` ganha `systemKey`:**
   - trocar o enum `key` por varchar, com `unique(systemKey, key)` e `unique(systemKey, position)`;
   - validar o `planKey` pelo banco (plano ativo daquele sistema), e não por `z.enum`.
4. **`features` ganha `systemKey`**, com `featureId` único por sistema (ou prefixado, ex.: `tecnocel.os`).
5. O snapshot e o catálogo passam a filtrar pelo sistema do cliente dono da API key.

### 8.2 Servidor
- Todos os `masterPanel.*` de cliente, dashboard, auditoria, health e planos passam a receber `systemKey`.
- As rotas que a instância chama não mudam: o sistema é deduzido da API key.
- **Permissões por sistema:** `permissions` vira `{ systemKey: area[] }`, ou é criada uma tabela `admin_system_access`. Assim dá para ter um admin só do Tecnocel.
- **Regras específicas por sistema** saem do código e vão para `systems` (ou para um "adapter" por `systemKey`): trial/entrega, cadastro com cardápio, texto de e-mail, comando de provisionamento.
- **Textos neutros:** "cliente" no lugar de "restaurante"; `entityType: "client"` nas novas gravações (as antigas ficam como estão, porque a auditoria é append-only); prefixo de chave genérico para as chaves novas.

### 8.3 Painel
- **Seletor de sistema** global no `PanelLayout` (contexto + `localStorage`, ou prefixo de rota `/:sistema/clientes/:id`). Ele filtra lista, dashboard, planos, auditoria, saúde e suporte.
- Uma opção "Todos" no Dashboard e na Saúde ajuda a ver tudo de uma vez.
- `NAV_ITEMS`, rótulos, logo e `index.html` passam a vir do sistema escolhido.
- As listas fixas de planos e status saem do client e passam a vir de `plans.list` do sistema.

### 8.4 Lado do Tecnocel (Laravel)
Implementar o contrato da §4:
1. `.env` com `SAAS_CORE_URL`, `SAAS_CORE_API_KEY` e `SUPPORT_SESSION_SECRET`.
2. Cliente HTTP tRPC (GET com `?input=`, POST com JSON cru, Bearer).
3. Job `schedule` de 5 min + sync no boot → tabela `license_cache`, com fail-open.
4. Middleware `requireFeature`, checagem de limites e tela de bloqueio total (exceto a tela do plano).
5. Rotas `/readyz`, `/version` e `POST /api/webhooks/license-refresh`.
6. Modo Suporte completo, com `logWrite` **antes** de cada escrita e respeito ao `mode`, mais o banner.
7. Catálogo de features do Tecnocel, cadastrado no Master com `systemKey = tecnocel`.
8. Opcional: tela "Meu Plano" com o self-service de cobrança.

### 8.5 Ordem sugerida
1. Fechar as pendências da §7.
2. Migrations do §8.1, com backfill `comandiva`.
3. Servidor com `systemKey`.
4. Seletor no painel.
5. Cadastrar o sistema `tecnocel` com os planos e features dele.
6. Implementar o lado Laravel.
7. Testar ponta a ponta com uma instância do Tecnocel em homologação.

**Regras do projeto:**
- Migrations só aditivas.
- Nada vai para a VPS sem pedido do dono, e sempre com backup antes.
- O Comandiva precisa continuar funcionando igual durante toda a mudança.
