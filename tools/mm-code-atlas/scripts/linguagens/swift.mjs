// Swift: os tipos do mesmo módulo se enxergam sem import; a ligação sai do nome do tipo declarado fora de outros tipos.
import { limpar, nomesDeTipo } from './texto.mjs';

export const extensoes = ['swift'];

const DECLARACAO = /\b(?:class|struct|enum|protocol|actor|typealias)\s+([A-Z]\w*)/g;
/** Pasta do Swift Package Manager: Sources/Nome ou Tests/Nome. */
const modulo = (f) => /(?:^|\/)(?:Sources|Tests)\/([^/]+)\//.exec(f)?.[1];

function noTopo(codigo) {
  const nomes = [];
  let nivel = 0;
  for (const m of codigo.matchAll(new RegExp(`[{}]|${DECLARACAO.source}`, 'g'))) {
    if (m[0] === '{') nivel++;
    else if (m[0] === '}') nivel--;
    else if (nivel === 0) nomes.push(m[1]);
  }
  return nomes;
}

export function ligar(arquivos, marcar) {
  const donos = new Map();
  const lidos = arquivos.map(({ f, i, texto }) => {
    const codigo = limpar(texto, 'triplas', { semCadeias: true });
    for (const n of new Set(noTopo(codigo))) donos.set(n, [...(donos.get(n) ?? []), { i, modulo: modulo(f) }]);
    return { i, codigo, meu: modulo(f) };
  });
  for (const { i, codigo, meu } of lidos) {
    const importados = new Set([...codigo.matchAll(/^\s*(?:@\w+\s+)*import[ \t]+(?:(?:class|struct|enum|protocol|typealias|func|let|var)[ \t]+)?(\w+)/gm)].map((m) => m[1]));
    const proprios = new Set([...codigo.matchAll(DECLARACAO)].map((m) => m[1]));
    for (const nome of nomesDeTipo(codigo)) {
      if (proprios.has(nome)) continue;
      const todos = donos.get(nome) ?? [];
      const doMeu = todos.filter((d) => d.modulo === meu);
      const visiveis = doMeu.length ? doMeu : todos.filter((d) => !meu || !d.modulo || importados.has(d.modulo));
      // Nome declarado em mais de um lugar visível: sem compilar não dá para saber qual é, então não liga.
      if (visiveis.length === 1) marcar(i, visiveis[0].i);
    }
  }
}
