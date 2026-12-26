// Java e Kotlin: import (também com *) e tipo do mesmo pacote.
import { limpar, nomesDeTipo } from './texto.mjs';

export const extensoes = ['java', 'kt'];

export function ligar(arquivos, marcar) {
  const tipos = new Map();
  const lidos = arquivos.map((x) => {
    const codigo = limpar(x.texto, 'barras', { semCadeias: true });
    const pacote = /^\s*package\s+([\w.]+)/m.exec(codigo)?.[1] ?? '';
    for (const m of codigo.matchAll(/^\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:[a-z-]+\s+)*(?:class|interface|enum|record|object|@interface)\s+([A-Z]\w*)/gm)) {
      const nome = pacote ? `${pacote}.${m[1]}` : m[1];
      if (!tipos.has(nome)) tipos.set(nome, x.i);
    }
    return { x, codigo, pacote };
  });
  for (const { x, codigo, pacote } of lidos) {
    const curtos = new Set();
    const pacotes = [pacote];
    for (const [, nome] of codigo.matchAll(/^\s*import\s+(?:static\s+)?(\w+(?:\.\w+)*(?:\.\*)?)/gm)) {
      if (nome.endsWith('.*')) pacotes.push(nome.slice(0, -2));
      const partes = nome.split('.');
      while (partes.length > 1 && !tipos.has(partes.join('.'))) partes.pop();
      if (tipos.has(partes.join('.'))) {
        marcar(x.i, tipos.get(partes.join('.')));
        curtos.add(partes.at(-1));
      } else curtos.add(nome.split('.').pop());
    }
    for (const nome of nomesDeTipo(codigo)) {
      if (curtos.has(nome)) continue;
      for (const p of pacotes) marcar(x.i, tipos.get(p ? `${p}.${nome}` : nome));
    }
  }
}
