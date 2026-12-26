// Lê e confere o atlas.config.json. Tudo é opcional: sem o arquivo, os módulos saem das pastas do projeto.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve, isAbsolute } from 'node:path';

export const ARQUIVO = 'atlas.config.json';
export const IDIOMAS = ['pt-BR', 'en'];
export const PASTA_DO_MOTOR = 'tools/mm-code-atlas';

const PALETA = ['#78b8f0', '#6fe3b4', '#a48ee8', '#f2ab4b', '#ef8fa8', '#d6d27a', '#7fd3d8', '#8098a0', '#e07a5f', '#9ccc65', '#5c9ded', '#d98cd9', '#c9a27e', '#4fb3a1'];
const PADRAO = { saida: 'docs/arquitetura/atlas.html', idioma: 'pt-BR', pastas: [], ignorar: [], modulos: [], grupos: {}, responsaveis: {}, caminho: [], assinatura: true };
/** Texto da pessoa: uma frase só ou uma por idioma. */
const ehTexto = (v) => (typeof v === 'string' ? !!v : !!v && typeof v === 'object' && Object.keys(v).length > 0 && Object.entries(v).every(([l, t]) => IDIOMAS.includes(l) && typeof t === 'string' && t));
const falha = (texto) => { throw new Error(`${ARQUIVO}: ${texto}`); };

function cores(objeto, onde) {
  return Object.fromEntries(Object.entries(objeto).map(([id, v], k) => {
    const item = typeof v === 'string' ? { nome: v } : v;
    const cor = item?.cor ?? PALETA[k % PALETA.length];
    if (!ehTexto(item?.nome)) falha(`${onde}.${id} precisa de "nome".`);
    if (!/^#[0-9a-f]{6}$/i.test(cor)) falha(`${onde}.${id}: a cor deve ser como "#6fe3b4".`);
    return [id, { nome: item.nome, cor }];
  }));
}

export function lerConfig(raiz) {
  const caminho = join(raiz, ARQUIVO);
  let dado = {};
  if (existsSync(caminho)) {
    try {
      dado = JSON.parse(readFileSync(caminho, 'utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      falha(`não é um JSON válido (${e.message}).`);
    }
  }
  const estranha = Object.keys(dado).find((k) => !(k in PADRAO) && k !== 'titulo');
  if (estranha) falha(`não conheço o campo "${estranha}".`);
  const c = { titulo: '', ...PADRAO, ...dado };
  for (const k of ['pastas', 'ignorar', 'modulos', 'caminho']) if (!Array.isArray(c[k])) falha(`"${k}" deve ser uma lista.`);
  if (c.titulo && !ehTexto(c.titulo)) falha('"titulo" deve ser um texto ou um texto por idioma.');
  if (!IDIOMAS.includes(c.idioma)) falha('"idioma" deve ser "pt-BR" ou "en".');
  const destino = relative(raiz, resolve(raiz, c.saida));
  if (!destino || destino.startsWith('..') || isAbsolute(destino) || !/\.html$/i.test(destino)) falha('"saida" deve ser um .html dentro do projeto.');
  c.saida = destino.replaceAll('\\', '/');
  c.grupos = cores(c.grupos, 'grupos');
  c.responsaveis = cores(c.responsaveis, 'responsaveis');
  for (const m of c.modulos) if (!ehTexto(m?.nome) || !Array.isArray(m.caminhos)) falha('cada módulo precisa de "nome" e "caminhos".');
  for (const p of c.caminho) {
    if (!ehTexto(p?.titulo) || !ehTexto(p?.texto) || typeof p?.arquivo !== 'string') falha('cada passo do caminho precisa de "titulo", "texto" e "arquivo".');
    if (!c.responsaveis[p.responsavel]) falha(`o passo de ${p.arquivo} usa o responsável "${p.responsavel}", que não está em "responsaveis".`);
  }
  return c;
}

export { PALETA };
