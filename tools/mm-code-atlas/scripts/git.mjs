// Leitura do índice do Git: exatamente o que vai para o commit, sem mudança solta da pasta.
import { execFileSync } from 'node:child_process';

const git = (raiz, args, extra = {}) => execFileSync('git', ['-C', raiz, ...args], { maxBuffer: 1e9, stdio: ['pipe', 'pipe', 'ignore'], ...extra });

export function raizDoProjeto(pasta) {
  try {
    return git(pasta, ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error('Esta pasta não é um projeto Git. Entre na pasta do projeto (ou rode "git init" e "git add .") e tente de novo.');
  }
}

export function listar(raiz) {
  return git(raiz, ['ls-files', '-s', '-z'], { encoding: 'utf8' }).split('\0')
    .map((l) => /^100\d+ (\w+) 0\t(.+)$/s.exec(l)).filter(Boolean).map((m) => ({ id: m[1], f: m[2] }));
}

export function lerTextos(raiz, itens) {
  if (!itens.length) return [];
  const saida = git(raiz, ['cat-file', '--batch'], { input: itens.map((x) => x.id).join('\n') + '\n' });
  let pos = 0;
  return itens.map((x) => {
    const fim = saida.indexOf(10, pos);
    const tamanho = Number(saida.toString('utf8', pos, fim).split(' ')[2]);
    const texto = saida.toString('utf8', fim + 1, fim + 1 + tamanho).replace(/\r\n/g, '\n');
    pos = fim + 2 + tamanho;
    return { f: x.f, texto };
  });
}

export const adicionar = (raiz, arquivo, ...opcoes) => void git(raiz, ['add', ...opcoes, '--', arquivo]);

export function configuracao(raiz, chave, valor) {
  if (valor !== undefined) return void git(raiz, ['config', chave, valor]);
  try {
    return git(raiz, ['config', chave], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}
