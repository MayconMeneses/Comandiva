export const ENV = {
  databaseUrl: process.env.DATABASE_URL ?? "",
  // Protege os endpoints de operador (criar/listar restaurante, atribuir
  // plano) — só quem opera a plataforma tem esse token, nunca um restaurante.
  operatorToken: process.env.OPERATOR_TOKEN ?? "",
  isProduction: process.env.NODE_ENV === "production",
  trustProxy: process.env.TRUST_PROXY === "true",
  // Host exclusivo do Painel Master (ver docs/painel-privado.md). Vazio = comportamento antigo.
  panelHost: (process.env.PANEL_HOST ?? "").trim().toLowerCase(),
  // Qual site comercial servir em /comercial: "futurista" (projeto `Site
  // comercial futurista`, ver commercialFuturista.ts) ou "legado" (padrão,
  // client/src/site-comercial). Trocar é editar o .env e reiniciar o app.
  commercialSite: process.env.COMMERCIAL_SITE === "futurista" ? ("futurista" as const) : ("legado" as const),
  // Painel Master (Super Admin) — autenticação própria, nada a ver com
  // operatorToken (scripts/CLI) nem com a API key de restaurante.
  platformJwtSecret: process.env.PLATFORM_JWT_SECRET ?? "",
  // `||` (não `??`) de propósito — um .env com a variável presente mas em
  // branco (comum quando o arquivo é gerado com todas as chaves listadas)
  // não pode virar um nome de cookie vazio: a lib `cookie` rejeita nome
  // vazio com "argument name is invalid", quebrando o login inteiro.
  platformSessionCookieName: process.env.PLATFORM_SESSION_COOKIE_NAME || "platform_session",
  // Força o cookie de sessão a ser "Secure" mesmo quando o Express enxerga a
  // requisição como http (ex.: proxy sem X-Forwarded-Proto). Em branco = só
  // "Secure" quando a requisição chega por https.
  cookieSecure: process.env.COOKIE_SECURE === "true",
  // 2FA obrigatório no Painel Master (PLATFORM_REQUIRE_2FA=true): conta sem 2FA
  // ainda entra, mas só consegue usar a tela Segurança até ativar. Padrão:
  // desligado (2FA é opcional por conta) — ligar só depois de todos ativarem.
  requirePlatform2fa: process.env.PLATFORM_REQUIRE_2FA === "true",
  bootstrapSuperadminName: process.env.BOOTSTRAP_SUPERADMIN_NAME ?? "",
  bootstrapSuperadminEmail: process.env.BOOTSTRAP_SUPERADMIN_EMAIL ?? "",
  bootstrapSuperadminPassword: process.env.BOOTSTRAP_SUPERADMIN_PASSWORD ?? "",
  // Modo Suporte — duração do token de handoff (não é segredo, sem boot-check).
  supportSessionTtlMs: Number(process.env.SUPPORT_SESSION_TTL_MS) || 15 * 60 * 1000,
  // Cobrança da mensalidade do próprio SaaS (o restaurante-cliente pagando a
  // plataforma) — conta do Mercado Pago da PLATAFORMA, nunca a de nenhum
  // restaurante-cliente (essa é configurada por cada um, dentro do próprio
  // deployment). Em branco = cobrança automática desligada, sem afetar nada.
  mercadoPagoAccessToken: process.env.MERCADO_PAGO_ACCESS_TOKEN ?? "",
  mercadoPagoWebhookSecret: process.env.MERCADO_PAGO_WEBHOOK_SECRET ?? "",
  // E-mails transacionais (server/_core/emailService.ts) — em branco = envio
  // desligado (loga e segue, nunca derruba o fluxo que disparou o e-mail).
  resendApiKey: process.env.RESEND_API_KEY ?? "",
  emailFrom: process.env.EMAIL_FROM ?? "",
  emailFromName: process.env.EMAIL_FROM_NAME || "Comandiva",
  // Fora de produção, nunca manda e-mail de verdade pro destinatário real —
  // se preenchido, redireciona todo envio pra cá (pra poder ver o resultado
  // de verdade sem arriscar mandar pra um cliente real); se vazio, só loga.
  emailDevRecipient: process.env.EMAIL_DEV_RECIPIENT ?? "",
  // Origem do site comercial/Painel Master — usada só pra montar o link de
  // ação (`actionUrl`) dos e-mails disparados fora do contexto de uma
  // requisição (ex.: webhook, sem `returnOrigin` do cliente pra reaproveitar
  // como em server/routers/public.ts::signup).
  commercialSiteUrl: (process.env.COMMERCIAL_SITE_URL ?? "").replace(/\/+$/, ""),
  // Assistente de manutenção só-leitura (tela Manutenção do Painel Master,
  // ver server/_core/maintenanceAssistant.ts) — em branco = recurso desligado,
  // a tela mostra que precisa ser configurado em vez de travar.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? "",
  // Notificações operacionais pro dono (novo cliente pago, restaurante
  // entregue) via Telegram — ver server/_core/telegramService.ts. Em branco =
  // desligado, só loga (nunca derruba o fluxo que disparou a notificação).
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
  telegramChatId: process.env.TELEGRAM_CHAT_ID ?? "",
  // Taxa de implementação cobrada no cadastro (Checkout Pro), a mesma pra
  // qualquer plano — configurável só pra permitir um teste real de ponta a
  // ponta (Pix/cartão) com valor baixo sem precisar mexer em código; em
  // branco = R$150,00 (padrão real). NUNCA deixar configurada baixa em
  // produção fora de uma janela de teste deliberada.
  // Padrão R$100 (pedido do dono, 2026-09-29) — antes dependia de
  // IMPLEMENTATION_FEE_CENTS=10000 no .env de produção pra valer R$100 (o
  // "padrão" de código era R$150); essa variável sumiu do .env em algum
  // momento e a cobrança voltou pro padrão antigo sem ninguém notar.
  // Trocado o padrão em si pra não depender de env var pra ficar certo.
  implementationFeeCents: Number(process.env.IMPLEMENTATION_FEE_CENTS) || 10000,
  // Restaurante(s) de uso interno/demonstração do dono da plataforma (ex.:
  // Comandiva) — nunca perdem acesso por fim de trial: em vez de "ended",
  // applyDueScheduledChanges renova o período de 30 dias a partir de agora,
  // então o aviso "faltam N dias" continua aparecendo (útil pra mostrar a
  // clientes em potencial) mas nunca vira o bloqueio total. Lista separada
  // por vírgula de restaurantId; em branco = nenhum restaurante tem esse
  // tratamento especial.
  // Tecnocel (fase 3 do plano MASTER_LOJAS): endereço da instância única (https) e o segredo HMAC do cadastro de loja
  // (o mesmo TECNOCEL_PROVISION_SECRET do .env do Tecnocel, 32+ caracteres). Em branco = cadastro de loja desligado.
  // TECNOCEL_ALLOW_HTTP=true só fora de produção, para o teste local de ponta a ponta (http://localhost).
  tecnocelUrl: (process.env.TECNOCEL_URL ?? "").trim().replace(/\/+$/, ""),
  tecnocelProvisionSecret: process.env.TECNOCEL_PROVISION_SECRET ?? "",
  tecnocelAllowHttp: process.env.NODE_ENV !== "production" && process.env.TECNOCEL_ALLOW_HTTP === "true",
  internalDemoRestaurantIds: (process.env.INTERNAL_DEMO_RESTAURANT_IDS ?? "").split(",").map(id => Number(id.trim())).filter(id => Number.isInteger(id) && id > 0),
};

// `ENV.commercialSiteUrl` é só a origem, compartilhada com o Painel Master —
// usar ela sozinha como link de e-mail pro CLIENTE cai em "/" (Dashboard do
// Painel Master, exige login de super-admin). Isto aponta pra home pública
// de fato (rota /comercial, ver client/src/App.tsx), pro fallback de
// `actionUrl` quando o restaurante ainda não tem `deploymentUrl` cadastrado.
export const commercialHomeUrl = ENV.commercialSiteUrl ? `${ENV.commercialSiteUrl}/comercial` : "";
