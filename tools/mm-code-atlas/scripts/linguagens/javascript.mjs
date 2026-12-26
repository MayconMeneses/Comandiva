// JavaScript e TypeScript (também Vue, Svelte e Astro): import, export from, import() e require().
import { juntar, limpar, pasta } from './texto.mjs';

export const extensoes = ['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'vue', 'svelte', 'astro'];

const FINAIS = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro', '.d.ts'];
const INICIO = ['/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs', '/index.vue'];
const IMPORTA = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(["'`])([^"'`$\n]+)\1/g;

function achar(caminho, indices) {
  if (caminho === null) return undefined;
  const semJs = caminho.replace(/\.([mc]?)jsx?$/, '');
  for (const base of semJs === caminho ? [caminho] : [caminho, semJs]) {
    for (const fim of [...FINAIS, ...INICIO]) {
      const i = indices.get(base + fim);
      if (i !== undefined) return i;
    }
  }
  return undefined;
}

/** Apelidos de tsconfig.json e jsconfig.json (paths e baseUrl). `extends` não é seguido. */
function apelidos(extras) {
  const lista = [];
  for (const { f, texto } of extras) {
    if (!/(^|\/)(ts|js)config[^/]*\.json$/.test(f)) continue;
    let opcoes;
    try {
      opcoes = JSON.parse(limpar(texto, 'barras').replace(/,(\s*[}\]])/g, '$1')).compilerOptions ?? {};
    } catch {
      continue;
    }
    const base = juntar(pasta(f), opcoes.baseUrl ?? '.');
    const regras = Object.entries(opcoes.paths ?? {}).map(([de, para]) => ({ de, para: [para].flat() }));
    lista.push({ raiz: pasta(f), base, regras, livre: opcoes.baseUrl !== undefined });
  }
  return lista.sort((a, b) => b.raiz.length - a.raiz.length);
}

function porApelido(arquivo, nome, configs, indices) {
  for (const c of configs) {
    if (c.raiz && !arquivo.startsWith(c.raiz + '/')) continue;
    for (const { de, para } of c.regras) {
      const [antes, depois] = de.split('*');
      const casa = depois === undefined ? nome === de : nome.startsWith(antes) && nome.endsWith(depois);
      if (!casa) continue;
      const meio = depois === undefined ? '' : nome.slice(antes.length, nome.length - depois.length);
      for (const p of para) {
        const i = achar(juntar(c.base, String(p).replace('*', meio)), indices);
        if (i !== undefined) return i;
      }
    }
    const i = c.livre ? achar(juntar(c.base, nome), indices) : undefined;
    if (i !== undefined) return i;
  }
  return undefined;
}

export function ligar(arquivos, marcar, { indices, extras }) {
  const configs = apelidos(extras);
  for (const x of arquivos) {
    for (const [, , nome] of limpar(x.texto, 'barras').matchAll(IMPORTA)) {
      const limpo = nome.replace(/[?#].*$/, '');
      marcar(x.i, limpo.startsWith('.') ? achar(juntar(pasta(x.f), limpo), indices) : porApelido(x.f, limpo, configs, indices));
    }
  }
}
