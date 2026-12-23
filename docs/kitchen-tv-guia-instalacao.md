# TV da cozinha: instalação e homologação

Candidato: Proeletronic SmartPRO 4K PROSB-3000 de 16 GB. **Ainda não homologado.**

## O que se sabe do aparelho

- Os anúncios informam Android 10, 16 GB, HDMI e Google Play ([Casas Bahia](https://www.casasbahia.com.br/smart-box-4k-hd-proeletronic-smartpro-prosb-3000-16gb/p/1571803822), [Buscapé](https://www.buscape.com.br/smart-tv-box/smart-tv-box-4k-16gb-proeletronic-prosb3000)).
- Não encontrei confirmação do fabricante sobre navegador incluído nem sobre abrir um aplicativo ao ligar. Confira no aparelho.

## Vincular a primeira TV

1. No Master, abra o restaurante, aba **Plano**, marque **Autorizar a TV** e escolha "Só TV" ou "Impressora e TV". Salve.
2. Na TV Box, conecte HDMI, internet e o receptor USB do teclado. Deixe a data e a hora automáticas: com a data errada, o endereço seguro não abre.
3. Abra o navegador Chrome (não use aba anônima) no endereço do restaurante seguido de `/cozinha/tv`.
4. A TV mostra um código de 8 letras e números, válido por 10 minutos.
5. No Master, abra **Aparelhos da cozinha**, escolha o restaurante, digite o código, confira os dados, dê um nome e clique em **Vincular**.
6. A TV abre a fila em poucos segundos. Aperte **Ativar som** e **Tela cheia**.

## Uso com o teclado

| Tecla | O que faz |
|---|---|
| Número do pedido | Mostra na faixa o pedido, o estado e a ação |
| Enter | Marca como pronto |
| − (menos) | Desfaz o último, em até 5 minutos |
| Apagar | Corrige o número |
| Setas do controle ou do teclado comum | Trocam a página |

Deixe o NumLock ligado.

## Abrir sozinha ao ligar

O sistema web não consegue se abrir sozinho: isso depende do aparelho. Da opção mais simples para a mais complexa:

1. **Página inicial do Chrome.** Nas configurações do Chrome, em Página inicial, coloque o endereço completo com `/cozinha/tv` e salve a página nos favoritos. Depois de ligar, a pessoa abre o Chrome e toca na casinha ou no favorito. Não exige outro aplicativo. **É o procedimento recomendado para começar.** Não use "Instalar app" nem "Adicionar à tela inicial": esse atalho pode abrir o cardápio do cliente, porque o aplicativo da loja começa por ele.
2. **Configuração da própria TV Box** para abrir um aplicativo ao ligar, se ela tiver.
3. **Aplicativo de quiosque de terceiros**, como o Fully Kiosk Browser. Só com autorização do dono: ele pede permissão para aparecer sobre outros aplicativos e pode precisar virar a tela inicial.

Por que não prometo a opção 3: o Android 10 [restringe aplicativos que abrem telas em segundo plano](https://developer.android.com/guide/components/activities/background-starts), e o fabricante do Fully avisa de [restrições sérias em Android TV](https://www.fully-kiosk.com/docs/en/features/known-issues). Só o teste no aparelho responde.

Desative também o protetor de tela e o desligamento automático da TV e da TV Box.

## Se algo der errado

| Tela | O que fazer |
|---|---|
| "O código venceu" | Aperte Enter para gerar outro |
| "TV da cozinha não liberada" | Confira a autorização e a modalidade no Master |
| "O acesso desta TV foi retirado" | O aparelho foi revogado. Vincule de novo com o código |
| Pede código toda vez que liga | O navegador está apagando os dados: saia da aba anônima e desligue a limpeza automática |
| Faixa vermelha "Sem conexão" | Os pedidos na tela podem estar velhos. Confira a internet |

TV perdida, vendida ou trocada: revogue no Master na hora.

## Homologação

Preencha com PASS, FAIL ou BLOCKED, a data e quem testou. Uma falha em item essencial impede homologar.

| # | Item | Resultado |
|---|---|---|
| 1 | Conexão HDMI | NOT_RUN |
| 2 | Inicialização do aparelho | NOT_RUN |
| 3 | Configuração da internet | NOT_RUN |
| 4 | Instalação ou abertura do navegador | NOT_RUN |
| 5 | Acesso ao endereço da TV | NOT_RUN |
| 6 | Exibição correta em Full HD | NOT_RUN |
| 7 | Geração do código | NOT_RUN |
| 8 | Autorização pelo Master | NOT_RUN |
| 9 | Persistência da sessão | NOT_RUN |
| 10 | Reconhecimento do teclado USB sem fio | NOT_RUN |
| 11 | Localização de pedidos | NOT_RUN |
| 12 | Início do preparo (é automático no aceite: confira se o pedido aceito aparece) | NOT_RUN |
| 13 | Finalização do preparo | NOT_RUN |
| 14 | Atualização da fila no caixa | NOT_RUN |
| 15 | Reconexão após queda de internet | NOT_RUN |
| 16 | Revogação | NOT_RUN |
| 17 | Recuperação após reiniciar | NOT_RUN |
| 18 | Limpeza dos dados do navegador (deve voltar ao código) | NOT_RUN |
