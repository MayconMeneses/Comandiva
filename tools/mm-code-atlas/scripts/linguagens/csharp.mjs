// C#: tipos visíveis pelo próprio namespace, pelos de cima e pelos `using` (também os globais).
import { limpar, nomesDeTipo } from './texto.mjs';

export const extensoes = ['cs'];

const acima = (ns) => ns.split('.').map((_, k, p) => p.slice(0, k + 1).join('.'));

export function ligar(arquivos, marcar) {
  const tipos = new Map();
  const globais = [];
  const lidos = arquivos.map((x) => {
    const codigo = limpar(x.texto, 'barras', { semCadeias: true });
    const espacos = [...codigo.matchAll(/^\s*namespace\s+([\w.]+)/gm)].map((m) => m[1]);
    const ns = espacos[0] ?? '';
    for (const m of codigo.matchAll(/\b(?:class|interface|enum|struct|record(?:\s+(?:class|struct))?)\s+([A-Z]\w*)/g)) {
      const chave = `${ns}|${m[1]}`;
      if (!tipos.has(chave)) tipos.set(chave, new Set());
      tipos.get(chave).add(x.i);
    }
    const usos = [];
    for (const m of codigo.matchAll(/^\s*(global\s+)?using\s+([\w.]+)\s*;/gm)) (m[1] ? globais : usos).push(m[2]);
    return { x, codigo, ns, usos };
  });
  for (const { x, codigo, ns, usos } of lidos) {
    const visiveis = new Set(['', ...acima(ns), ...usos, ...globais]);
    for (const nome of nomesDeTipo(codigo)) {
      for (const v of visiveis) for (const i of tipos.get(`${v}|${nome}`) ?? []) marcar(x.i, i);
    }
  }
}
