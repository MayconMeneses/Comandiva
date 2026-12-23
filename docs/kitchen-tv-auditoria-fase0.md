# Comandiva Kitchen TV: auditoria (Fase 0)

22/12/2026. Leitura do código nesta branch. Nada do Master, de dispositivos ou de modalidades foi implementado.

## Decisões do dono que valem sobre o documento original

1. **Impressora e TV podem funcionar juntas.** Isso substitui a seção 5.3 (exclusividade). São três modalidades: **só impressora**, **só TV** e **as duas**.
2. **A modalidade é definida no Master**, por restaurante.
3. **Atende presencial (mesa) e delivery**, além de retirada, em qualquer modalidade.
4. **A cozinha marca "pronto" por teclado numérico** (ou tablet). Já implementado; ver o fim deste documento.

## Arquitetura encontrada

| Tema | Como é hoje |
|---|---|
| Aplicativos | `Sistema de restaurante` (um por cliente) e `Master` (um só, para todos) |
| Stack | React 19, Vite 7, TypeScript 5.9, tRPC 11, Express 4, Drizzle 0.45, MySQL 8.4, Vitest 4 |
| Isolamento entre clientes | Cada restaurante tem instalação e banco próprios. Só o Master conhece vários clientes |
| Planos | `essencial` (Entrada), `profissional`, `premium`, em `Master/scripts/seed-plans.ts` |
| Autorização | O Master calcula os recursos em `computeSnapshotForRestaurant`; o restaurante guarda uma cópia e consulta a cada 5 minutos, com botão de sincronização imediata |
| Recurso da cozinha | `kitchen`, do Profissional para cima. Libera a cozinha **e** o painel do atendente |
| Exceção por cliente | Não existe para recursos. A coluna de preço próprio existe (`restaurants.monthlyPriceCents`), mas o Master só aceita usá-la em lojas do Tecnocel |
| Auditoria do Master | `platform_audit_log`: quem, ação, antes, depois e data |
| Login da equipe | Cookie JWT de 30 dias, ligado a uma pessoa. Não há identidade de aparelho |
| Atualização da tela | Consulta a cada 10 segundos. Não há WebSocket nem SSE |
| PWA | `vite-plugin-pwa`, um único manifesto que abre em `/`, atualização automática |
| Testes | 76 arquivos em `server/`, mais os de `client/src` e `shared`; CI separada por aplicativo |

### Fluxo do pedido

Recebido → aceito (já entra em produção) → pronto → servido, retirado ou enviado → concluído. As regras ficam em `shared/orderDomain.ts` e no servidor.

### Fluxo da impressão

- O comprovante é impresso pelo **navegador do atendente**, no aceite feito em `/painel-pedidos` (`RestaurantOrders.tsx` abre `Receipt.tsx?autoprint=1`). O sistema não fala com a impressora.
- O aceite feito em `/admin/pedidos` não imprime sozinho.
- O fechamento da comanda também abre comprovante. É impressão de caixa e **não pode** ser desligada junto com a da cozinha.
- Existe uma fila no servidor (`print_jobs`), desligada por padrão (`PRINT_QUEUE_ENABLED`), sem programa que a consuma.

## O que dá para reaproveitar

Tela da cozinha, som, cancelados, número do pedido, "pronto", consulta única dos pedidos, cálculo de recursos do Master, sincronização, auditoria do Master e permissões da equipe do Master.

## Riscos e incompatibilidades

1. **Não usar o recurso `kitchen` para liberar a TV.** Ele também libera o painel do atendente. A TV precisa de uma autorização separada.
2. **Liberação por engano.** Sem licença sincronizada, o sistema libera todos os recursos de propósito. Para a TV a regra tem de ser o contrário: sem resposta do Master, não libera. Quem já estava autorizado continua.
3. **Restaurante no Entrada com exceção.** O painel do atendente depende de `kitchen`, que ele não tem. A exceção precisa dizer se libera também o painel; sem ele, não há onde receber o aviso de "pronto".
4. **Dados pessoais.** A consulta da cozinha envia o telefone do cliente, que a tela não mostra. A TV deve receber só número, mesa ou primeiro nome, itens e observações.
5. **TV com login de funcionário.** Hoje a TV dependeria do login de uma pessoa, com o acesso dela. É o motivo principal da fase de dispositivos.
6. **Fire TV Stick novo não aceita aplicativo próprio.** Os modelos com Vega OS (4K Select e o HD de 2026) só instalam pela loja da Amazon. Há dois aparelhos chamados "Fire TV Stick HD", um de cada sistema. Fontes: [AFTVnews](https://www.aftvnews.com/these-are-the-fire-tvs-that-dont-support-sideloading-or-downloader-due-to-vega-os-replacing-fire-os/), [Tecnoblog](https://tecnoblog.net/noticias/amazon-lanca-novo-fire-tv-stick-hd-com-vega-os-no-brasil/). Não encontrei confirmação de teclado Bluetooth com o navegador no Vega OS.
7. **Limites da tela.** A TV mostra a fila inteira, mas o que não cabe exige rolagem. O topo mostra total, atrasados e maior espera. Paginação ou rolagem automática fica para a Fase 2.

## Recomendações

- **Abrir pelo navegador (PWA), sem aplicativo Android agora.** Um código só, atualização automática. Aplicativo só se o teste em aparelho real mostrar que o navegador não serve.
- **Manter a consulta a cada 10 segundos.** Há poucas telas por restaurante. WebSocket só se a espera incomodar no uso real.
- **Aparelhos no banco do restaurante**, não no Master. O isolamento já vem da instalação separada. O Master recebe só a contagem e a situação.

## Fase 1

A especificação detalhada está em [kitchen-tv-fase1-especificacao.md](kitchen-tv-fase1-especificacao.md).

## Já implementado nesta branch: "pronto" da cozinha

- Aceitar já põe o pedido em produção, com número curto e fixo (os três últimos dígitos do pedido).
- Teclado numérico na TV: número + Enter marca pronto; "−" desfaz (até 5 minutos). Em tablet, "Usar toque" mostra o botão.
- O painel do atendente toca e mostra o aviso até alguém servir, concluir ou enviar.
- Funciona para os três tipos, com etiqueta de cor e texto no cartão da TV:

| Tipo | Depois do "pronto", o atendente vê | Botão |
|---|---|---|
| Mesa (presencial) | "Mesa 7: pronto para servir" | Marcar como servido |
| Entrega (delivery) | "pronto, aguardando entregador" | Enviar para entrega |
| Retirada | "pronto para retirada" | Concluir retirada |

- Servir a mesa não fecha a conta: a comanda segue aberta. O cliente do delivery só vê "Saiu para entrega" quando o entregador sai.
- Banco: uma coluna nova, `orders.readyAt` (migration `0047_order_ready_at`).
- **Vale para todo restaurante com o recurso `kitchen`**, inclusive quem só imprime: o passo "Iniciar produção" deixou de existir para pedidos novos.
