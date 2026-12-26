// Ruby: require, require_relative, autoload e, na pasta app/ do Rails, o nome da classe que corresponde ao arquivo.
import { juntar, limpar, pasta } from './texto.mjs';

export const extensoes = ['rb', 'rake'];

const constante = (caminho) => caminho.split('/').map((p) => p.split('_').map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join('')).join('::').toLowerCase();

export function ligar(arquivos, marcar, { indices }) {
  const rails = new Map();
  const bibliotecas = new Set();
  for (const { f, i } of arquivos) {
    // O Rails acha a classe pelo caminho: app/models/loja/pedido.rb é Loja::Pedido. Sem diferenciar maiúsculas por causa das siglas (API).
    const m = /(?:^|\/)app\/[^/]+\/(?:concerns\/)?(.+)\.rb$/.exec(f);
    if (m) rails.set(constante(m[1]), i);
    const lib = /^(?:.*\/)?lib(?=\/)/.exec(f);
    if (lib) bibliotecas.add(lib[0]);
  }
  const raizes = [...bibliotecas].sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  const rb = (caminho) => (caminho === null ? undefined : indices.get(/\.rb$/.test(caminho) ? caminho : `${caminho}.rb`));

  for (const { f, i, texto } of arquivos) {
    const bruto = texto.replace(/^=begin\b[\s\S]*?^=end\b.*$/gm, '');
    const codigo = limpar(bruto, 'cerquilha');
    for (const [, tipo, alvo] of codigo.matchAll(/\b(require_relative|require|load|autoload)\b[ (]*(?::\w+\s*,\s*)?['"]([^'"\n#]+)['"]/g)) {
      if (tipo === 'require_relative' || /^\.{1,2}\//.test(alvo)) marcar(i, rb(juntar(pasta(f), alvo)));
      else marcar(i, raizes.map((r) => rb(juntar(r, alvo))).find((x) => x !== undefined));
    }
    if (!rails.size) continue;
    const semTexto = limpar(bruto, 'cerquilha', { semCadeias: true });
    // Dentro de "module Loja", Pedido pode ser Loja::Pedido: tenta do espaço mais interno para fora.
    const espacos = [...semTexto.matchAll(/^\s*(?:module|class)\s+([A-Z][\w:]*)/gm)].map((m) => m[1].toLowerCase());
    const donos = espacos.map((_, k) => espacos.slice(0, k + 1).join('::')).reverse().concat(espacos, '');
    for (const nome of new Set([...semTexto.matchAll(/(?<![\w:.@$])(?:::)?([A-Z]\w*(?:::[A-Z]\w*)*)/g)].map((m) => m[1].toLowerCase()))) {
      const partes = nome.split('::');
      busca: for (let n = partes.length; n > 0; n--) {
        for (const d of donos) {
          const achado = rails.get((d ? `${d}::` : '') + partes.slice(0, n).join('::'));
          if (achado !== undefined) { marcar(i, achado); break busca; }
        }
      }
    }
  }
}
