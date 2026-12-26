#!/usr/bin/env node
// MM Code Atlas, por MM System Creator. Licença Apache 2.0.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ARQUIVO, lerConfig } from './config.mjs';
import { adicionar, raizDoProjeto } from './git.mjs';
import { instalar } from './instalar.mjs';
import { montar } from './montar.mjs';

const AJUDA = `MM Code Atlas, por MM System Creator

Uso: node atlas.mjs <comando> [pasta do projeto]

  gerar       cria ou refaz o atlas (com --adicionar, já inclui no commit)
  conferir    só confere; sai com erro se o atlas não corresponder ao código
  iniciar     cria um ${ARQUIVO} para você ajustar título, módulos e caminho
  instalar    copia o gerador para o projeto e liga a atualização automática`;

const args = process.argv.slice(2);
const [comando, pasta = '.'] = args.filter((a) => !a.startsWith('--'));

function resumo({ files, links, mods, semLigacoes }) {
  const aviso = semLigacoes.length ? ` Sem ligações para: ${semLigacoes.join(', ')}.` : '';
  return `${files.length} arquivos, ${mods.length} módulos, ${links.length} ligações.${aviso}`;
}

function executar() {
  if (!['gerar', 'conferir', 'iniciar', 'instalar'].includes(comando)) return console.log(AJUDA);
  const raiz = raizDoProjeto(pasta);
  if (comando === 'instalar') return console.log(instalar(raiz));
  if (comando === 'iniciar') {
    const destino = join(raiz, ARQUIVO);
    if (existsSync(destino)) throw new Error(`${ARQUIVO} já existe; não mexi nele.`);
    const { saida, idioma } = lerConfig(raiz);
    writeFileSync(destino, JSON.stringify({ titulo: `Atlas de ${basename(raiz)}`, saida, idioma, ignorar: [], grupos: {}, modulos: [], responsaveis: {}, caminho: [] }, null, 2) + '\n');
    return console.log(`Criado: ${destino}`);
  }
  const config = lerConfig(raiz);
  const { dados, html } = montar(raiz, config);
  const destino = join(raiz, config.saida);
  if (comando === 'conferir') {
    const atual = existsSync(destino) ? readFileSync(destino, 'utf8').replace(/\r\n/g, '\n') : '';
    if (atual !== html) throw new Error(`Atlas desatualizado: ${config.saida}. Rode o comando "gerar" e envie de novo.`);
    return console.log(`Atlas em dia: ${resumo(dados)}`);
  }
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, html);
  if (args.includes('--adicionar')) adicionar(raiz, config.saida);
  return console.log(`Atlas gerado em ${config.saida}: ${resumo(dados)}`);
}

try {
  executar();
} catch (erro) {
  console.error(erro.message);
  process.exitCode = 1;
}
