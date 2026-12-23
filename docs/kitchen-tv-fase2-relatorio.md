# Comandiva Kitchen TV: relatório técnico da entrega C

22/12/2026. Atende ao Prompt Complementar 2.1. Continua a [auditoria](kitchen-tv-auditoria-fase0.md) e a [especificação](kitchen-tv-fase1-especificacao.md). Instalação: [guia](kitchen-tv-guia-instalacao.md).

**Situação:** o software está programado e testado nesta máquina. **Nada foi publicado e nenhum hardware foi homologado.**

## 1. Diagnóstico inicial

| Funcionalidade | Antes | Agora | Onde |
|---|---|---|---|
| Autenticação da equipe | Implementada | Sem mudança | `server/_core/context.ts`, `sdk.ts` |
| Gestão de restaurantes no Master | Implementada | Sem mudança | `masterPanel/restaurants` |
| Autorização da Kitchen TV e modalidade | Implementada (entrega A) | Sem mudança | `restaurant_kitchen_settings` |
| Interface de cozinha (`/cozinha`) | Implementada | Sem mudança de uso | `pages/Kitchen.tsx` |
| Interface para TV | Ausente | Implementada | `/cozinha/tv` |
| Identidade de aparelho | Ausente | Implementada | `kitchen_devices` (Master e loja) |
| Pareamento | Ausente | Implementado | `kitchen_pairing_requests`, `kitchen_pairings` |
| Sessão persistente do aparelho | Ausente | Implementada | `kitchen_device_sessions` |
| Revogação | Ausente | Implementada | Master, conferida pela loja |
| Operação por teclado | Parcial (com login de equipe) | Implementada na TV | `useKitchenKeypad.ts` |
| Início automático | Ausente | Procedimento documentado, sem teste em aparelho | guia de instalação |

## 2. Reaproveitado

Cartão, indicadores, faixa do teclado, sons e aviso de cancelamento da cozinha; regra de "pronto" e "desfazer"; consulta da fila; chave de API entre loja e Master; auditoria, permissões e diálogo de confirmação do Master; limite de tentativas.

## 3. Implementado

- Tela `/cozinha/tv`: confere o aparelho, mostra o código ou abre a fila. Sem rolagem, em páginas, letra proporcional à tela.
- Código de vinculação, confirmação no Master, credencial própria com renovação rotativa e revogação.
- Menu **Aparelhos da cozinha** no Master e o mesmo quadro na aba Plano de cada restaurante.

## 4. Arquivos principais

- **Master:** `drizzle/schema/kitchenDevices.ts`, `server/db/kitchenDevices.ts`, `server/routers/kitchenDevice.ts`, `server/routers/masterPanel/kitchenDevices.ts`, `client/src/components/kitchen-devices/`, `client/src/pages/Aparelhos.tsx`.
- **Loja:** `server/_core/kitchenDeviceAuth.ts`, `server/_core/kitchenDeviceMaster.ts`, `server/db/kitchenDevices.ts`, `kitchenDeviceQueue.ts`, `kitchenReady.ts` (regra extraída de `admin/kitchen.ts`), `server/routers/kitchenDevice.ts`, `client/src/pages/KitchenTv.tsx`, `client/src/components/kitchen/tv/`, `client/src/hooks/useKitchenDevice.ts`, `useKitchenPairing.ts`, `useTvPages.ts`, `useTvScreen.ts`.

## 5. Banco

| Migration | Tabelas |
|---|---|
| Master `0021_kitchen_devices` | `kitchen_devices`, `kitchen_pairing_requests` |
| Loja `0049_kitchen_devices` | `kitchen_devices`, `kitchen_pairings`, `kitchen_device_sessions` |

Só criam tabelas. Códigos com mais de 24 h, sessões vencidas e renovações aposentadas há mais de 7 dias são apagados quando alguém pede um código novo.

## 6. Rotas

| Rota | Quem chama |
|---|---|
| Loja `kitchenDevice.connect`, `requestCode`, `pairingStatus` | Navegador da TV, sem autorização |
| Loja `kitchenDevice.queue`, `markReady`, `undoReady` | Só TV autorizada |
| Master `kitchenDevice.requestPairing`, `pairingStatus`, `check`, `reportReuse` | Servidor da loja, pela chave de API |
| Master `masterPanel.kitchenDevices.*` | Administrador com a área Restaurantes |

## 7. Autenticação e persistência

- A TV não é funcionário: não tem senha, não preenche o usuário da sessão e é recusada em rotas de equipe e admin.
- Dois cookies `HttpOnly`, `SameSite=Strict` e `Secure` em HTTPS: acesso de 15 min e renovação de 90 dias, trocada a cada uso. O banco guarda só o hash.
- Uma renovação antiga usada de novo, depois de 60 s e com a nova já em uso, indica cópia: o aparelho é revogado e o Master registra. Resposta perdida por queda de rede não conta como cópia.
- `SameSite=Strict` com chamadas só em JSON é a proteção contra CSRF.
- Não há token em endereço, em log ou no armazenamento do navegador.

## 8. Pareamento

Código de 8 caracteres sorteados entre 30 (cerca de 656 bilhões), validade de 10 min, uso único, gravado como HMAC. Gerar outro cancela o anterior. Estados gravados: `pending`, `approved`, `rejected`, `cancelled`; `expired` é calculado pelo prazo.

- O código pertence ao restaurante que o pediu (pela chave de API). Escolher outro no Master é recusado.
- Ver o código na tela não dá acesso: só o navegador que o pediu resgata a credencial.
- Limites: 10 códigos errados por administrador em 15 min; 20 pedidos por endereço em 15 min; 20 códigos abertos por restaurante. Código errado fica na auditoria.

## 9. Revogação

A loja confere em toda chamada: credencial, revogação gravada localmente, liberação da TV e, com cache de 15 s, a situação no Master. **Na demonstração a TV saiu da fila em 9,9 s; o máximo previsto é 25 s.** Se o Master estiver fora do ar, a cozinha continua e uma revogação já recebida segue valendo. Uma revogação feita enquanto a loja não alcança o Master só vale quando a ligação voltar.

TV não liberada (plano, assinatura ou modalidade "só impressora") é diferente de revogada: os pedidos somem, o vínculo fica, e a tela volta sozinha.

## 10. Integração com o Master

Vincular com conferência (restaurante, horário, navegador), nome e estação; recusar; renomear; revogar; desvincular; situação (ativo, sem sinal há mais de 24 h, nunca conectou, revogado), último sinal, detalhes e histórico.

## 11. Integração com a cozinha

- Mesma regra de "pronto" da equipe. O histórico registra o nome da TV.
- A resposta da fila é montada campo a campo: **sem telefone, valores ou nome completo**.
- **Não há etapa "iniciar o preparo".** Aceitar o pedido já o põe em produção; a cozinha só marca pronto. Criar outra etapa mudaria a regra atual.
- Atualização por consulta a cada 10 s, o mecanismo que já existia.

## 12. Testes executados

| Verificação | Resultado |
|---|---|
| Master, suíte completa com MySQL real | PASS, 617 de 617 |
| Loja, suíte completa com MySQL real | PASS, 664 de 664 |
| Tipos e lint dos dois | PASS |
| Migrations em banco vazio (Master 22, loja 50) | PASS |
| Vinculação real entre os dois sistemas, no navegador | PASS |
| Código trocado por outro na TV: o antigo é recusado no Master | PASS |
| Fila sem rolagem e contagem de páginas em 960x540, 1280x720 e 1920x1080 | PASS, após corrigir a contagem |
| "Só impressora" no Master esconde a fila; ao voltar, a TV abre sem novo código | PASS |
| Teclado, páginas, pronto, desfazer, servidor fora do ar, volta com acesso vencido, revogação | PASS, no navegador do computador |

O aviso de pronto na tela do atendente foi conferido por teste automatizado, não visualmente nesta rodada.

Negativos cobertos: código de outro restaurante, vencido, repetido, recusado e chutado; outro navegador; credencial adulterada, revogada e copiada; identificador enviado pelo cliente; rotas de equipe e admin pela TV; administrador sem a área ou de outro sistema; duas aprovações simultâneas.

## 13. Situação por item

- **Implementado e testado:** itens 3 a 11 acima.
- **Implementado, sem teste em hardware:** tela cheia, manter a tela acesa, som, teclado USB e controle remoto na TV Box.
- **Parcial:** início automático (só procedimento).
- **Não implementado:** aplicativo Android próprio e modo quiosque.
- **Depende de decisão ou ação externa:** compra e teste do aparelho; aplicativo de quiosque de terceiros; preço; publicação.

Limitações conhecidas:

- Uma TV aberta por semanas só recebe versão nova da tela ao recarregar, e às vezes só na segunda vez: a primeira ainda abre a versão guardada. Desligar e ligar todo dia resolve.
- A primeira fila depois de recarregar precisa de internet: os pedidos não ficam guardados na TV, por privacidade.
- Pedido parado na página 2 não chama atenção sozinho; o topo mostra quantos estão fora da tela.

## 14. Homologação pendente

Os 18 itens do aparelho estão no [guia](kitchen-tv-guia-instalacao.md#homologação), todos **NOT_RUN**.

Ordem para publicar, quando autorizado: Master primeiro, loja depois. Com o Master antigo, a TV só informa que não conseguiu gerar o código; o resto do sistema não muda.

## 15. Primeiro aparelho

Passo a passo no [guia de instalação](kitchen-tv-guia-instalacao.md).
