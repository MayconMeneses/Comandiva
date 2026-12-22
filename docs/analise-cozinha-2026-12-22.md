# Análise do Comandiva e da cozinha (22/12/2026)

Somente leitura: nenhum código do sistema foi alterado. Os cenários rodaram num banco MySQL descartável, com dados fictícios.

## Saúde geral

| Verificação | Sistema de restaurante | Master |
|---|---|---|
| Tipos (`tsc`) | PASS | PASS |
| Lint | PASS | NOT_RUN |
| Testes | PASS (1 estourou o tempo com a máquina carregada e passou sozinho) | PASS (3 falharam sem o passo de sincronização do site e passaram com ele) |
| Testes com banco real | PASS (8 arquivos, 21 testes, antes pulados) | NOT_RUN |
| Build | PASS (só o front) | NOT_RUN |

### Telas abertas no navegador

| Área | Resultado |
|---|---|
| 10 páginas públicas (cardápio, FAQ, termos, 404 etc.) | PASS: abrem sem erro de rede |
| Compra completa para retirada, até o acompanhamento | PASS |
| Pedido pelo QR da mesa | PASS |
| Painel de pedidos e 14 telas do admin, incluindo comprovante | PASS: abrem sem erro de rede. Os formulários de cada uma não foram testados |
| Cozinha | FAIL: defeitos abaixo |

Não cobertos: compra com entrega, reservas e formulários do admin, login de atendente (só o admin foi usado), modo offline, celular, telas do Master, os dois sites comerciais, pagamento em gateway real, impressora física e produção.

## Defeitos na cozinha

### Reproduzidos em execução

1. **Complementos não aparecem (grave).** Pedido com "Ponto da carne: Bem passada" e "Queijo extra" aparece só como "2× Bacon da Casa". O servidor envia o dado; `Kitchen.tsx:62` não mostra. O cartão de `RestaurantOrders.tsx:105` tem a mesma falha (visto no código). O comprovante e o detalhe do pedido mostram.
2. **Pedido some da fila em dia cheio (grave).** A tela recebe os 80 pedidos mais novos de qualquer status (`server/db/orders.ts:114`, `operations.ts:26`). Com 80 pedidos mais novos, um pedido aceito e não feito sumiu, justamente o mais atrasado. Um pedido ainda não aceito também sumiu do painel. No código há um segundo corte: atendente sem permissão de relatórios só vê as últimas 24 horas.
3. **Comanda cancelada continua na cozinha e vira faturamento (grave).** `cancelTableSession` (`tableSessions.ts:271`) não cancela os pedidos. O prato segue na fila e, quando concluído, entra no faturamento: no teste, foi de R$ 0 para R$ 54,90 com o pagamento ainda pendente.
4. **Comanda fecha com prato não servido, sem aviso.** Pode ser proposital (cliente paga antes); falta avisar.

### Vistos no código

5. **Nenhum aviso sonoro** em pedido novo, na cozinha ou no painel. A tela só consulta a cada 10 segundos.
6. **Cancelamento silencioso.** O pedido cancelado apenas some; quem está cozinhando não é avisado.
7. **"Pronto" do delivery já avisa "Saiu para entrega".** Não existe o estado "pronto, aguardando entregador".
8. **Tempo de preparo do produto é ignorado.** `preparationMinutes` é cadastrado, mas o alerta usa 20/40 minutos fixos para tudo.
9. **Sem desfazer.** Um toque errado não volta: `ALLOWED_STATUS_TRANSITIONS` só avança.
10. **Dados demais na cozinha.** A resposta inclui telefone, pagamento e histórico do cliente, e a resposta inteira é gravada no aparelho para uso offline. Ela é ignorada após 2 horas, mas só é apagada ao sair da conta.
11. **Tela pouco prática na parede.** Uma coluna, cerca de 2 pedidos por tela em 1024×768, letras pequenas e nada que impeça a tela de apagar.

12. **O cliente da mesa lê "Pedido enviado para a cozinha!" antes da hora.** O pedido entra como "Aguardando aceite", e a cozinha só o vê depois que alguém aceita (reproduzido).

## Outros problemas

- `customer.lookupByPhone` devolve `undefined` para cliente novo, e o checkout registra erro no console. Não impede a compra.
- O painel do admin diz "Boa noite, equipe." a qualquer hora: o texto é fixo (`Overview.tsx:10`).
- `pnpm dev` não respondeu em duas tentativas neste computador; o mesmo servidor sem o modo `watch` subiu. Causa desconhecida.

## Código morto

Sistema de restaurante:
- `client/src/components/CategoryScrollMenu.tsx`: nenhum uso.
- Dependência `@radix-ui/react-toggle`: nenhum uso.
- `pendingPrintJobs` e `confirmPrintJob`: nenhuma tela chama; a fila fica desligada por padrão. Pode servir à impressora da cozinha, então decidir antes de apagar.
- `support.exit`: rota sem chamada no cliente; a saída usa o logout.
- `getStaffCredentialActiveStatus` (`server/db/users.ts:102`): nunca chamada.

Master:
- Dependência `otpauth`: sobra do login antigo por aplicativo.
- Dependência `qrcode`: nenhum import no Master.
- `createSignupPayment`: só um teste cita.

Não apagar: tabelas e colunas fiscais (legado mantido de propósito) e as peças de `components/ui`.

Também encontrado: `pnpm run seed` não lê o `.env` sozinho e falha com "Banco de dados indisponível" se a variável não estiver no ambiente.

## Evolução proposta

**Etapa 1: corrigir (sem mudar o banco)** - implementada em 22/12/2026 no código, ainda não publicada. Os defeitos 1 a 4 e a falta de aviso descritos acima mostram o estado anterior.
- Mostrar complementos na cozinha e no painel.
- Buscar todos os pedidos ativos, sem os cortes de 80 pedidos e de 24 horas, com só os campos de que a cozinha precisa.
- Cancelar os pedidos em aberto junto com a comanda e avisar ao fechar com prato pendente.
- Som e destaque para pedido novo; aviso visível de cancelamento.

**Etapa 2: tela de cozinha de verdade**
Grade para TV, estado "Pronto" próprio e desfazer já foram implementados; ver [kitchen-tv-auditoria-fase0.md](kitchen-tv-auditoria-fase0.md).

- Grade de cartões grandes para tablet ou TV, com a tela sempre ligada.
- Marcar item por item como pronto.
- Estado "Pronto" próprio, separado de "Saiu para entrega".
- Desfazer o último toque.
- Alerta de atraso pelo tempo de cada produto.

**Etapa 3: gestão**
- Praças (chapa, pizza, bebidas), cada tela com seus itens.
- Total a produzir ("8× Marguerita agora").
- Relatório de tempo médio por produto e por horário.
- Impressão automática na cozinha, usando a fila que já existe.

As etapas 2 e 3 pedem mudanças no banco, todas aditivas.
