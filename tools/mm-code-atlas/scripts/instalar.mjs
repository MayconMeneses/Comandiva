// Liga a atualização automática: gerador dentro do projeto, gancho do Git e conferência no GitHub.
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PASTA_DO_MOTOR } from './config.mjs';
import { adicionar, configuracao } from './git.mjs';

const COMANDO = `node ${PASTA_DO_MOTOR}/scripts/atlas.mjs`;
const GANCHO = `#!/bin/sh
# MM Code Atlas: refaz o atlas com o que vai entrar no commit e o inclui junto.
${COMANDO} gerar --adicionar
`;
const CONFERENCIA = `# MM Code Atlas: avisa quando o atlas não corresponde ao código enviado. Só lê; não grava nada.
name: Atlas
on: [push, pull_request]
permissions: {}
jobs:
  atlas:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - run: ${COMANDO} conferir
`;

export function instalar(raiz) {
  const linhas = [];
  const origem = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const motor = join(raiz, PASTA_DO_MOTOR);
  if (origem !== resolve(motor)) {
    for (const p of ['scripts', 'assets', 'LICENSE', 'NOTICE']) cpSync(join(origem, p), join(motor, p), { recursive: true });
    linhas.push(`Gerador copiado para ${PASTA_DO_MOTOR}.`);
  }
  const gravar = (nome, texto, modo) => {
    const destino = join(raiz, nome);
    if (existsSync(destino)) return void linhas.push(`${nome} já existe; não mexi nele.`);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, texto);
    if (modo) chmodSync(destino, modo);
    linhas.push(`Criado: ${nome}.`);
    return true;
  };
  gravar('.github/workflows/atlas.yml', CONFERENCIA);

  // Projeto que já usa ganchos (Husky, por exemplo) não é alterado: só mostramos a linha a acrescentar.
  const atual = configuracao(raiz, 'core.hooksPath');
  const proprios = join(raiz, '.git', 'hooks');
  const temGancho = (atual && atual !== '.githooks') || (existsSync(proprios) && readdirSync(proprios).some((f) => !f.endsWith('.sample')));
  if (temGancho || !gravar('.githooks/pre-commit', GANCHO, 0o755)) {
    linhas.push(`Este projeto já tem ganchos do Git. Acrescente ao seu pre-commit: ${COMANDO} gerar --adicionar`);
  } else {
    // O Windows não guarda a permissão de execução no arquivo; no índice do Git ela vale para todos.
    adicionar(raiz, '.githooks/pre-commit', '--chmod=+x');
    configuracao(raiz, 'core.hooksPath', '.githooks');
    linhas.push('Atualização a cada commit ligada neste computador. Em outra cópia do projeto: git config core.hooksPath .githooks');
  }
  linhas.push(`Inclua no próximo commit: ${PASTA_DO_MOTOR}, .githooks (se criado) e .github/workflows/atlas.yml. Sem eles a conferência no GitHub falha.`);
  return linhas.join('\n');
}
