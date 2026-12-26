// C, C++ e Objective-C: #include e #import de arquivos do projeto.
import { juntar, limpar, pasta } from './texto.mjs';

export const extensoes = ['c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'm', 'mm', 'ino'];

const emComum = (a, b) => {
  const [x, y] = [a.split('/'), b.split('/')];
  let n = 0;
  while (n < x.length && x[n] === y[n]) n++;
  return n;
};

/** No empate, a pasta include/ costuma ser a indicada ao compilador. */
const publica = (f) => (/(^|\/)inc(lude)?\//.test(f) ? 1 : 0);

export function ligar(arquivos, marcar, { indices }) {
  const porNome = new Map();
  for (const { f } of arquivos) {
    const nome = f.split('/').pop();
    porNome.set(nome, [...(porNome.get(nome) ?? []), f]);
  }
  /** As pastas de inclusão ficam no sistema de compilação; aqui vale o arquivo cujo caminho termina igual, o mais próximo. */
  const procurar = (de, alvo) => {
    const fim = alvo.replace(/^(\.{1,2}\/)+/, '');
    return (porNome.get(fim.split('/').pop()) ?? []).filter((f) => f === fim || f.endsWith(`/${fim}`))
      .sort((a, b) => emComum(b, de) - emComum(a, de) || publica(b) - publica(a) || a.length - b.length || (a < b ? -1 : 1))[0];
  };
  for (const { f, i, texto } of arquivos) {
    for (const [, aspas, sinais] of limpar(texto, 'barras').matchAll(/^[ \t]*#[ \t]*(?:include|import)[ \t]*(?:"([^"\n]+)"|<([^>\n]+)>)/gm)) {
      const alvo = aspas ?? sinais;
      const aoLado = aspas && juntar(pasta(f), aspas);
      // <string.h> é da linguagem, mesmo que o projeto tenha um arquivo com esse nome; <projeto/x.h> é do projeto.
      const achado = aoLado && indices.has(aoLado) ? aoLado : aspas || sinais.includes('/') ? procurar(f, alvo) : undefined;
      marcar(i, indices.get(achado));
    }
  }
}
