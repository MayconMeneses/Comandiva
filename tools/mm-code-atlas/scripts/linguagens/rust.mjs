// Rust: mod, use e caminhos crate::, super:: e self::, inclusive entre pacotes do mesmo repositório (Cargo.toml).
import { juntar, limpar, pasta } from './texto.mjs';

export const extensoes = ['rs'];

const base = (f) => f.split('/').pop().replace(/\.rs$/, '');
const ehRaiz = (f) => ['lib', 'main'].includes(base(f));

/** "a::{b, c::{d, self}}" vira ["a","b"], ["a","c","d"], ["a","c"]. */
export function abrir(arvore, antes = []) {
  const chave = arvore.indexOf('{');
  const partes = (t) => t.replace(/\s+as\s+\w+\s*$/, '').split('::').map((p) => p.trim().replace(/^r#/, '')).filter((p) => p && p !== '*');
  if (chave < 0) {
    const p = partes(arvore);
    return [[...antes, ...(antes.length && p[0] === 'self' ? p.slice(1) : p)]];
  }
  const prefixo = [...antes, ...partes(arvore.slice(0, chave))];
  const itens = [];
  let nivel = 0, inicio = chave + 1;
  for (let k = inicio; k < arvore.length; k++) {
    if (arvore[k] === '{') nivel++;
    const fim = arvore[k] === '}' && nivel-- === 0;
    if (fim || (arvore[k] === ',' && nivel === 0)) {
      if (arvore.slice(inicio, k).trim()) itens.push(...abrir(arvore.slice(inicio, k), prefixo));
      inicio = k + 1;
      if (fim) break;
    }
  }
  return itens;
}

/** Trechos "mod nome { ... }" dentro do arquivo: ali, super:: ainda é este arquivo. */
function modulosInternos(codigo) {
  const pilha = [], trechos = [];
  for (const m of codigo.matchAll(/\bmod\s+\w+\s*\{|[{}]/g)) {
    if (m[0] !== '}') pilha.push(m[0] === '{' ? null : m.index);
    else {
      const inicio = pilha.pop();
      if (inicio != null) trechos.push([inicio, m.index]);
    }
  }
  return (pos) => trechos.filter(([a, b]) => pos > a && pos < b).length;
}

export function ligar(arquivos, marcar, { indices, extras }) {
  const raizes = new Set(arquivos.filter((x) => ehRaiz(x.f)).map((x) => pasta(x.f)));
  const pacotes = new Map();
  for (const { f, texto } of extras.filter((x) => /(^|\/)Cargo\.toml$/.test(x.f))) {
    const nome = /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/m.exec(texto)?.[1];
    const lib = /^\[lib\][^[]*?^path\s*=\s*"([^"]+)"/m.exec(texto)?.[1] ?? 'src/lib.rs';
    const outro = /^\[lib\][^[]*?^name\s*=\s*"([^"]+)"/m.exec(texto)?.[1];
    if (nome) pacotes.set((outro ?? nome).replaceAll('-', '_'), juntar(pasta(f), lib));
  }
  const arquivoDe = (dir, partes) => {
    const c = [dir, ...partes].filter(Boolean).join('/');
    return partes.length ? indices.get(`${c}.rs`) ?? indices.get(`${c}/mod.rs`) : indices.get(juntar(dir, 'lib.rs')) ?? indices.get(juntar(dir, 'main.rs'));
  };
  /** O último pedaço costuma ser um tipo ou função: vale o módulo mais fundo que é um arquivo. */
  const maisFundo = (dir, partes, minimo) => {
    for (let n = partes.length; n >= minimo; n--) {
      const achado = arquivoDe(dir, partes.slice(0, n));
      if (achado !== undefined) return achado;
    }
    return undefined;
  };

  for (const { f, i, texto } of arquivos) {
    let raiz = pasta(f);
    while (raiz && !raizes.has(raiz)) raiz = pasta(raiz);
    if (!raizes.has(raiz)) raiz = pasta(f);
    const aqui = f.slice(raiz ? raiz.length + 1 : 0).replace(/\.rs$/, '').split('/');
    if (aqui.at(-1) === 'mod' || (aqui.length === 1 && (ehRaiz(f) || pasta(f) === raiz && !raizes.has(raiz)))) aqui.pop();

    const codigo = limpar(texto, 'rust');
    const semTexto = limpar(texto, 'rust', { semCadeias: true });
    for (const [, alvo, nome] of codigo.matchAll(/(?:#\[path\s*=\s*"([^"]+)"\]\s*)?(?:pub(?:\([^)]*\))?\s+)?\bmod\s+(?:r#)?(\w+)\s*;/g)) {
      marcar(i, alvo ? indices.get(juntar(pasta(f), alvo)) : arquivoDe(raiz, [...aqui, nome]));
    }
    const internos = modulosInternos(semTexto);
    const seguir = (partes, pos) => {
      const [primeiro, ...resto] = partes;
      if (primeiro === 'crate') return marcar(i, maisFundo(raiz, resto, 0));
      if (primeiro === 'super' || primeiro === 'self') {
        let sobe = 0;
        while (partes[0] === 'super' || partes[0] === 'self') sobe += partes.shift() === 'super' ? 1 : 0;
        sobe -= internos(pos);
        if (sobe > aqui.length) return undefined;
        const dir = sobe > 0 ? aqui.slice(0, -sobe) : aqui;
        return marcar(i, maisFundo(raiz, [...dir, ...partes], sobe > 0 ? dir.length : dir.length + 1));
      }
      if (arquivoDe(raiz, [...aqui, primeiro]) !== undefined) return marcar(i, maisFundo(raiz, [...aqui, ...partes], aqui.length + 1));
      const lib = pacotes.get(primeiro);
      return lib && marcar(i, maisFundo(pasta(lib), resto, 1) ?? indices.get(lib));
    };
    const soltos = semTexto.replace(/\buse\s+[^;]+;/g, (uso, pos) => {
      for (const partes of abrir(uso.slice(3, -1).trim().replace(/^::/, ''))) seguir(partes, pos);
      return ' '.repeat(uso.length);
    });
    for (const m of soltos.matchAll(/(?<![\w:])([a-z_]\w*)((?:::\w+)+)/g)) {
      if (['crate', 'super', 'self'].includes(m[1]) || pacotes.has(m[1])) seguir([m[1], ...m[2].split('::').filter(Boolean)], m.index);
    }
  }
}
