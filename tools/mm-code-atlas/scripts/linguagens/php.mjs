// PHP: `use`, nome completo com barras e classe do mesmo namespace.
import { limpar, nomesDeTipo } from './texto.mjs';

export const extensoes = ['php'];

function importados(codigo) {
  const nomes = [];
  for (const [, corpo] of codigo.matchAll(/^\s*use\s+(?!function\b|const\b)([\w\\]+(?:\s*\{[^}]*\})?[^;({]*);/gm)) {
    const grupo = /^([\w\\]+\\)\s*\{([^}]*)\}/.exec(corpo);
    const itens = grupo ? grupo[2].split(',').map((x) => grupo[1] + x.trim()) : corpo.split(',');
    for (const item of itens) {
      const [completo, apelido] = item.trim().split(/\s+as\s+/i);
      if (completo) nomes.push({ completo: completo.replace(/^\\/, ''), curto: apelido ?? completo.split('\\').pop() });
    }
  }
  return nomes;
}

export function ligar(arquivos, marcar) {
  const classes = new Map();
  const lidos = arquivos.map((x) => {
    const codigo = limpar(x.texto, 'php');
    const ns = /^\s*(?:<\?php\s+)?namespace\s+([\w\\]+)\s*[;{]/m.exec(codigo)?.[1] ?? '';
    for (const m of codigo.matchAll(/^\s*(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\s+(\w+)/gm)) {
      const nome = ns ? `${ns}\\${m[1]}` : m[1];
      if (!classes.has(nome)) classes.set(nome, x.i);
    }
    return { x, codigo, ns };
  });
  for (const { x, codigo, ns } of lidos) {
    const usos = importados(codigo);
    // `use Nome;` sem barra costuma ser trait do mesmo namespace: continua valendo a busca pelo nome curto.
    const curtos = new Set(usos.filter((u) => u.completo.includes('\\')).map((u) => u.curto));
    usos.forEach((u) => marcar(x.i, classes.get(u.completo)));
    for (const m of codigo.matchAll(/\\?[A-Za-z_]\w*(?:\\\w+)+/g)) marcar(x.i, classes.get(m[0].replace(/^\\/, '')));
    for (const nome of nomesDeTipo(limpar(codigo, 'php', { semCadeias: true }))) {
      if (!curtos.has(nome)) marcar(x.i, classes.get(ns ? `${ns}\\${nome}` : nome));
    }
  }
}
