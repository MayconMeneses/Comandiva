# Comandiva Kitchen TV: especificação técnica (Fase 1)

22/12/2026. Base: [auditoria da Fase 0](kitchen-tv-auditoria-fase0.md). Este documento só define; nada daqui está programado.

## 1. Regras de negócio

- Cada restaurante tem uma modalidade: **só impressora**, **só TV** ou **as duas**. Quem define é o Master.
- Vale igual para mesa, entrega e retirada.
- Três conceitos separados:

| Conceito | Onde fica | Regra |
|---|---|---|
| Elegibilidade | Plano | O plano inclui o recurso `kitchen` (hoje, Profissional e Premium). Nenhum cadastro novo |
| Autorização | Master, por restaurante | Desligada até alguém autorizar |
| Modalidade | Master, por restaurante | Impressora, TV ou as duas |

- **TV liberada** = assinatura em dia **e** autorizada **e** (plano elegível **ou** exceção registrada).
- Sem TV liberada, a modalidade em vigor é "só impressora", qualquer que seja a escolhida. A escolha fica guardada e volta quando a liberação voltar.

| Modalidade em vigor | Comprovante no aceite | Tela da cozinha |
|---|---|---|
| Só impressora | sim | não |
| Só TV | não | sim |
| As duas | sim | sim |

A impressão do fechamento de conta e a reimpressão manual nunca mudam.

**Onde a modalidade precisa agir na impressão:**

- No painel do atendente (`RestaurantOrders.tsx`), que abre o comprovante no aceite.
- Na fila do servidor (`print_jobs`), quando `PRINT_QUEUE_ENABLED` estiver ligado.
- Nos aceites feitos em `/admin/pedidos` e na Visão Geral, que **hoje não imprimem**. Em "só impressora", um pedido aceito por ali não chegaria à cozinha nem em papel nem na tela. A entrega A faz os três aceites se comportarem igual.

### Exceção do plano Entrada

- Exige justificativa. Fica marcada como exceção, com autor e data.
- Libera também o recurso `kitchen`, que dá o painel do atendente. Sem o painel, ninguém recebe o aviso de "pronto".
- Não altera o plano. Revogar tira a TV e o painel.
- **Valor negociado:** o Master hoje só aceita mensalidade própria para lojas do Tecnocel (`masterPanel/billing.ts`). Estender ao Comandiva mexe em cobrança no Mercado Pago e fica como entrega separada, com testes próprios.

## 2. Banco do Master

Tabela nova `restaurant_kitchen_settings`:

| Coluna | Tipo | Observação |
|---|---|---|
| `restaurantId` | int, chave primária | uma linha por restaurante |
| `tvAuthorized` | booleano, padrão falso | |
| `isException` | booleano, padrão falso | |
| `justification` | varchar(500), nulo | obrigatória quando for exceção |
| `mode` | `PRINT`, `TV`, `BOTH`; padrão `PRINT` | |
| `authorizedAt`, `authorizedByAdminId` | bigint, int; nulos | |
| `updatedAt` | bigint | |

- Restaurante sem linha = não autorizado, só impressora.
- Histórico em `platform_audit_log`, com antes e depois. Ações: `kitchen_tv.authorized`, `.revoked`, `.exception_granted`, `.mode_changed`.
- Migration só acrescenta. Voltar atrás é apagar a tabela.

## 3. Banco do restaurante

Na cópia local da licença: `kitchenTvAllowed` (booleano) e `kitchenMode`. Ambos nulos até a primeira sincronização nova.

Para os aparelhos (Fase 4):

| Tabela | Colunas principais |
|---|---|
| `kitchen_devices` | id, nome, tipo, sistema, versão, `lastSeenAt`, `revokedAt`, `createdAt` |
| `kitchen_device_sessions` | id, `deviceId`, `refreshTokenHash` (único), `expiresAt`, `rotatedAt`, `revokedAt` |
| `kitchen_pairing_codes` | id, `codeHash` (único), `deviceSecretHash`, `expiresAt`, tentativas, `usedAt`, `confirmedByUserId` |

Não levam `restaurant_id`: cada banco já é de um restaurante só.

```mermaid
erDiagram
  restaurants ||--o| restaurant_kitchen_settings : "Master"
  restaurants ||--|| subscriptions : "Master"
  kitchen_devices ||--o{ kitchen_device_sessions : "Restaurante"
  kitchen_devices |o--o| kitchen_pairing_codes : "Restaurante"
```

## 4. Como a autorização chega ao restaurante

```mermaid
sequenceDiagram
  participant M as Master
  participant R as Restaurante
  participant T as TV
  M->>M: autoriza e escolhe a modalidade
  M->>R: pede sincronização imediata
  R->>M: sync.mySnapshot
  M-->>R: recursos + kitchenTv
  R->>R: guarda na licença local
  T->>R: lê a fila (o servidor confere a licença)
```

- `sync.mySnapshot` ganha `kitchenTv: { allowed, mode }`. É um campo à parte, e não um recurso do catálogo: no catálogo, marcar o recurso no plano liberaria todos os clientes de uma vez.
- **Versões misturadas:** restaurante antigo ignora o campo novo. Restaurante novo com Master antigo não recebe o campo e mantém o que faz hoje (cozinha pelo plano, comprovante no aceite).
- **Master fora do ar:** vale a última autorização conhecida.
- Os três casos de "sem informação" hoje se confundem no código e precisam ser separados:

| Situação | Tela da cozinha |
|---|---|
| Master não configurado (desenvolvimento) | aberta |
| Configurado, mas nunca sincronizou | fechada |
| Sincronizou, mas sem o campo `kitchenTv` | como hoje |

- Prazo de uma revogação: na hora, se a sincronização imediata funcionar; senão, até 5 minutos.

## 5. Rotas

Tudo em tRPC, nos padrões existentes.

**Master** (`masterPanel/kitchenTv.ts`, área `restaurantes`)

| Rota | Faz |
|---|---|
| `kitchenTv.get` | plano, elegibilidade, autorização, modalidade, exceção |
| `kitchenTv.update` | grava autorização, modalidade e justificativa numa transação, registra e pede sincronização |
| `kitchenTv.list` | visão geral dos restaurantes |

A auditoria grava na mesma transação do `update`; hoje `recordPlatformAuditLog` abre a própria conexão e precisa aceitar a transação. O pedido de sincronização sai só depois de gravar.

`update` recusa: cliente de outro sistema, TV ou "as duas" sem autorização, plano não elegível sem exceção e exceção sem justificativa.

**Restaurante**

| Rota | Quem | Faz |
|---|---|---|
| `admin.operationalSnapshot` | equipe | já existe; continua sem a trava da TV, porque também atende o painel e o mapa de mesas |
| `admin.kitchenQueue` | equipe | nova: só a fila e os cancelados, com a trava da TV e sem telefone |
| `admin.markOrderReady`, `admin.undoOrderReady` | equipe | já existem; ganham a trava da TV |
| `admin.kitchenDevices.list`, `.confirmCode`, `.rename`, `.revoke` | administrador | gestão dos aparelhos |
| `kitchenDevice.requestCode`, `.pollCode` | público, com limite de tentativas | vinculação |
| `kitchenDevice.refresh` | aparelho | troca a credencial |
| `kitchenDevice.queue`, `.markReady`, `.undoReady` | aparelho | só a cozinha |

As rotas de "pronto" do aparelho e da equipe chamam a mesma função. Regra não se duplica.

## 6. Aparelhos: vinculação e segurança

1. A TV abre `/tv` e mostra um código de 8 caracteres, válido por 10 minutos.
2. O administrador digita o código em "Aparelhos da cozinha" e dá um nome.
3. A TV recebe a credencial própria e abre a fila. Não pede login de novo.

- Credencial em cookie `HttpOnly`, `Secure`, `SameSite=Strict`. Acesso de 15 minutos; renovação de 90 dias, trocada a cada uso.
- Usar uma renovação já trocada revoga o aparelho. Tolerância de 60 segundos para a resposta perdida em queda de rede.
- O banco guarda só hashes. O código aceita 5 tentativas e serve uma vez.
- O aparelho não acessa nada além da fila e do "pronto".
- A fila da TV não leva telefone, endereço, valores nem nome completo: só número, tipo, mesa ou primeiro nome, itens e observações.

## 7. Telas

**Master, no detalhe do restaurante:** cartão "Kitchen TV" com situação do plano, chave de autorização, três opções de modalidade, justificativa e histórico. Vai em componente próprio (`RestaurantDetail.tsx` já tem 494 linhas). Antes de gravar, uma confirmação diz o que muda: por exemplo, "A cozinha para de receber comprovante no aceite".

**Restaurante, "Meu Plano":** mostra a modalidade, sem editar.

**TV (Fase 2):**

- Pedidos em páginas, do mais antigo ao mais novo, com "Página 1 de 4" e quantos estão fora da tela.
- Setas do controle trocam a página. Pedido novo não muda a página nem a seleção.
- Depois de 30 segundos sem uso, volta à primeira página, onde estão os mais antigos.
- Atraso com cor e texto. Sem conexão, uma faixa diz a hora da última atualização.

## 8. Troca de modalidade

- É uma gravação só no Master. Se falhar, vale a anterior.
- Não toca em pedidos. Os que estão em produção continuam na fila e no painel do atendente, que existe em todas as modalidades com `kitchen`.
- Ao tirar a TV, pedidos já aceitos não são reimpressos sozinhos. A confirmação avisa e lembra da reimpressão manual.
- Aparelhos ficam cadastrados e sem acesso; voltam a funcionar se a TV for liberada de novo.
- Mostrar no Master quantos pedidos estão em produção exige uma rota nova do restaurante para o Master. Proposta: deixar para a Fase 5; até lá, o aviso é fixo.

## 9. Quem já usa a cozinha hoje

Hoje todo Profissional e Premium abre `/cozinha` sem autorização. Se a regra nova entrar sem cuidado, eles perdem a tela no dia da publicação.

**Proposta:** a migration do Master cadastra os restaurantes atuais com plano elegível como **autorizados, com as duas modalidades**. Ninguém perde nada, e o que fazem hoje é exatamente isso. Clientes novos nascem só com impressora.

Ordem de publicação: Master primeiro, restaurantes depois.

## 10. Testes

| Área | Casos |
|---|---|
| Liberação | três planos × autorizado ou não × exceção; assinatura vencida; revogação; troca de plano |
| Bloqueio no servidor | URL direta e chamada direta à API sem autorização |
| Modalidades | três opções × mesa, entrega e retirada; conta da mesa sempre imprime |
| Compatibilidade | Master novo com restaurante antigo e o contrário; Master fora do ar |
| Aparelhos | código vencido, usado, errado; troca e reuso de credencial; revogação; reinício |
| Fila | 1, 5, 20, 50, 100 e 200 pedidos; pedido novo não muda a página |
| Regressão | suítes completas dos dois aplicativos |

Aparelho real (TV, Stick, teclado) só conta como testado quando for testado de fato.

## 11. Ordem de implementação

| Entrega | Conteúdo | Fase do documento original |
|---|---|---|
| A | Master: autorização, exceção, modalidade e efeito no restaurante | 3 e parte da 5 |
| B | TV: páginas, controle remoto, sem conexão | 2 |
| C | Aparelhos com código e credencial | 4 |
| D | Teste em aparelho real e escolha do modelo | 6 e 7 |
| E | Mensalidade negociada no Comandiva | 4.2 |

A entrega A vem antes da tela porque é ela que atende ao pedido de definir impressora e TV no Master.

## 12. Decisões para o dono aprovar

1. **A autorização vale para quê?** Hoje a tela `/cozinha` já vem no plano Profissional. Este documento assume que ela passa a depender da autorização: em "só impressora", a tela fecha. A alternativa é manter a tela no plano e cobrar autorização só dos aparelhos de TV com credencial própria. Esta decisão trava a entrega A.
2. Restaurantes atuais entram autorizados com as duas modalidades (seção 9).
3. Só o Master troca a modalidade; o restaurante apenas vê.
4. A exceção do Entrada libera também o painel do atendente.
5. A mensalidade negociada fica para a entrega E.

Preço, hardware, instalação e suporte continuam em aberto e não travam as entregas A a C.
