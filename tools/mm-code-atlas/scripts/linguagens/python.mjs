// Python: import e from ... import, absolutos e relativos.
import { juntar, limpar, pasta } from './texto.mjs';

export const extensoes = ['py'];

const modulo = (caminho, indices) => (caminho ? indices.get(`${caminho}.py`) ?? indices.get(`${caminho}/__init__.py`) : undefined);

/** Raízes possíveis de um import absoluto: a do projeto, src e as pastas acima do arquivo. */
function raizes(arquivo) {
  const partes = pasta(arquivo).split('/').filter(Boolean);
  return ['', 'src', ...partes.map((_, k) => partes.slice(0, k + 1).join('/')).reverse()];
}

export function ligar(arquivos, marcar, { indices }) {
  for (const x of arquivos) {
    const codigo = limpar(x.texto, 'cerquilha').replace(/\\\n/g, ' ');
    const absoluto = (nome) => {
      for (const r of raizes(x.f)) {
        const i = modulo(juntar(r, nome.replaceAll('.', '/')), indices);
        if (i !== undefined) return i;
      }
      return undefined;
    };
    for (const [, lista] of codigo.matchAll(/^[ \t]*import[ \t]+([^\n;]+)/gm)) {
      for (const item of lista.split(',')) marcar(x.i, absoluto(item.trim().split(/\s+/)[0]));
    }
    for (const [, pontos, nome, lista] of codigo.matchAll(/^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n;]+)/gm)) {
      const base = pontos ? juntar(pasta(x.f), '../'.repeat(pontos.length - 1) + nome.replaceAll('.', '/')) : null;
      const itens = lista.replace(/[()]/g, '').split(',').map((v) => v.trim().split(/\s+/)[0]).filter(Boolean);
      let achou = false;
      for (const item of itens) {
        const i = pontos ? (base === null ? undefined : modulo(juntar(base, item), indices)) : absoluto(`${nome}.${item}`);
        if (i !== undefined) achou = true;
        marcar(x.i, i);
      }
      if (!achou) marcar(x.i, pontos ? modulo(base, indices) : absoluto(nome));
    }
  }
}
