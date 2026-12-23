# Comandiva Kitchen TV: especificação técnica (Fase 1)

22/12/2026. Base: [auditoria da Fase 0](kitchen-tv-auditoria-fase0.md). A **entrega A está programada** (seção 11), sem publicar.

> **Atualização (Prompt 2.1, 22/12/2026):** as entregas B e C foram programadas. Quem autoriza o aparelho é o **Master**, não o admin do restaurante. Onde as seções 2, 3, 5, 6, 7 e 11 divergirem, vale o [relatório da entrega C](kitchen-tv-fase2-relatorio.md).

## 1. Regras de negócio

- Cada restaurante tem uma modalidade: **só impressora**, **só TV** ou **as duas**. Quem define é o Master.
- Vale igual para mesa, entrega e retirada.
- **Decisão do dono (22/12/2026): a tela `/cozinha` continua no plano em todas as modalidades.** A autorização do Master libera os aparelhos de TV com credencial própria e as modalidades com TV.
- Três conceitos separados:

| Conceito | Onde fica | Regra |
|---|---|---|
| Elegibilidade | Plano | O plano inclui o recurso `kitchen` (hoje, Profissional e Premium). Nenhum cadastro novo |
| Autorização | Master, por restaurante | Desligada até alguém autorizar |
| Modalidade | Master, por restaurante | Impressora, TV ou as duas |

- **TV liberada** = assinatura em dia **e** autorizada **e** (plano elegível **ou** exceção registrada).
- Sem TV liberada, a modalidade em vigor é "só impressora", qualquer que seja a escolhida. A escolha fica guardada e volta quando a liberação voltar.

| Modalidade em vigor | Comprovante no aceite | Aparelhos de TV | Tela `/cozinha` com login |
|---|---|---|---|
| Só impressora | sim | não | sim, conforme o plano |
| Só TV | não | sim | sim, conforme o plano |
| As duas | sim | sim | sim, conforme o plano |

A impressão do fechamento de conta e a reimpressão manual nunca mudam.

**Onde a modalidade precisa agir na impressão:**

- No painel do atendente (`RestaurantOrders.tsx`), que abre o comprovante no aceite.
- Na fila do servidor (`print_jobs`), quando `PRINT_QUEUE_ENABLED` estiver ligado.
- Nos aceites feitos em `/admin/pedidos` e na Visão Geral, que antes não imprimiam. Agora os três aceites se comportam igual (`useAcceptReceipt`).
- Limite conhecido: um aceite que ficou pendente numa queda de internet e é reenviado pelo aviso "Tentar enviar agora", depois de recarregar a página, não imprime sozinho. Vale a reimpressão manual.

### Exceção do plano Entrada

- Exige justificativa. Fica marcada como exceção, com autor e data.
- Libera também o recurso `kitchen`, que dá o painel do atendente e a tela da cozinha. Sem o painel, ninguém recebe o aviso de "pronto".
- Não altera o plano. Revogar tira os aparelhos, o painel e a tela.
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
- Histórico em `platform_audit_log`, com antes e depois. Ações: `kitchen_tv.authorized`, `.revoked`, `.exception_granted`, `.mode_changed`, `.updated`.
- Migration só acrescenta. Voltar atrás é apagar a tabela.

## 3. Banco do restaurante

Na cópia local da licença: `kitchenTvJson`, com `{ allowed, mode }`. Nulo enquanto o Master não informar.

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
  T->>R: aparelho lê a fila (o servidor confere a autorização)
```

- `sync.mySnapshot` ganha `kitchenTv: { allowed, mode }`. É um campo à parte, e não um recurso do catálogo: no catálogo, marcar o recurso no plano liberaria todos os clientes de uma vez.
- **Versões misturadas:** restaurante antigo ignora o campo novo. Restaurante novo com Master antigo não recebe o campo e mantém o que faz hoje, com os aparelhos de TV fechados.
- **Master fora do ar:** vale a última autorização conhecida.
- Os três casos de "sem informação" hoje se confundem no código e precisam ser separados:

| Situação | Aparelhos de TV |
|---|---|
| Master não configurado (desenvolvimento) | liberados |
| Configurado, mas nunca sincronizou | fechados |
| Sincronizou, mas sem o campo `kitchenTv` | fechados |

Nos três casos o comprovante sai no aceite, como hoje.

- Prazo de uma revogação: na hora, se a sincronização imediata funcionar; senão, até 5 minutos.

## 5. Rotas

Tudo em tRPC, nos padrões existentes.

**Master** (`masterPanel/kitchenTv.ts`, área `restaurantes`)

| Rota | Faz |
|---|---|
| `kitchenTv.get` | plano, elegibilidade, autorização, modalidade, exceção |
| `kitchenTv.update` | grava autorização, modalidade e justificativa numa transação, registra e pede sincronização |

A auditoria grava na mesma transação do `update`; hoje `recordPlatformAuditLog` abre a própria conexão e precisa aceitar a transação. O pedido de sincronização sai só depois de gravar.

`update` recusa: cliente de outro sistema, modalidade enviada sem autorização e plano não elegível sem justificativa (mínimo de 10 letras). A exceção é decidida pelo servidor: autorizar um plano sem cozinha já é uma exceção.

**Restaurante**

| Rota | Quem | Faz |
|---|---|---|
| `admin.operationalSnapshot`, `markOrderReady`, `undoOrderReady` | equipe | já existem e não mudam: seguem o recurso `kitchen` do plano |
| `admin.kitchenTv` | equipe | feita: só a modalidade em vigor, para o comprovante no aceite |
| `admin.kitchenDevices.list`, `.confirmCode`, `.rename`, `.revoke` | administrador | gestão dos aparelhos |
| `kitchenDevice.requestCode`, `.pollCode` | público, com limite de tentativas | vinculação |
| `kitchenDevice.refresh` | aparelho | troca a credencial |
| `kitchenDevice.queue`, `.markReady`, `.undoReady` | aparelho | só a cozinha, com a trava da autorização e sem telefone |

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

Nada muda para eles. A tela `/cozinha` segue no plano e o comprovante segue saindo no aceite, que é o que "só impressora" faz. Não é preciso autorizar ninguém em massa: todos começam em "só impressora", e o Master muda um por um.

Ordem de publicação: Master primeiro (migration `0020`), restaurantes depois (`0047` e `0048`). Em cada um, a migration roda antes do código novo.

## 10. Testes

| Área | Casos |
|---|---|
| Liberação | três planos × autorizado ou não × exceção; assinatura vencida; revogação; troca de plano |
| Bloqueio no servidor | aparelho sem autorização, por URL direta e por chamada direta à API; `/cozinha` continua aberta para a equipe em todas as modalidades |
| Modalidades | três opções × mesa, entrega e retirada; conta da mesa sempre imprime |
| Compatibilidade | Master novo com restaurante antigo e o contrário; Master fora do ar |
| Aparelhos | código vencido, usado, errado; troca e reuso de credencial; revogação; reinício |
| Fila | 1, 5, 20, 50, 100 e 200 pedidos; pedido novo não muda a página |
| Regressão | suítes completas dos dois aplicativos |

Aparelho real (TV, Stick, teclado) só conta como testado quando for testado de fato.

## 11. Ordem de implementação

| Entrega | Conteúdo | Fase do documento original |
|---|---|---|
| A (feita) | Master: autorização, exceção e modalidade. No restaurante: liga ou desliga o comprovante nos três aceites | 3 e parte da 5 |
| B | TV: páginas, controle remoto, sem conexão | 2 |
| C | Aparelhos com código e credencial | 4 |
| D | Teste em aparelho real e escolha do modelo | 6 e 7 |
| E | Mensalidade negociada no Comandiva | 4.2 |

A entrega A vem antes da tela porque é ela que atende ao pedido de definir impressora e TV no Master.

## 12. Decisões

Tomadas pelo dono em 22/12/2026:

1. Impressora e TV podem funcionar juntas, e a modalidade é definida no Master.
2. A tela `/cozinha` continua no plano em qualquer modalidade.

3. A exceção do Entrada libera também o painel do atendente e a tela da cozinha.
4. A mensalidade negociada no Comandiva fica para a entrega E.

Preço, hardware, instalação e suporte continuam em aberto e não travam as entregas A a C.
