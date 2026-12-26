// Dart: import, export e part, relativos ou por package: de um pacote do próprio repositório.
import { juntar, limpar, pasta } from './texto.mjs';

export const extensoes = ['dart'];

export function ligar(arquivos, marcar, { indices, extras }) {
  const pacotes = new Map(extras.filter((x) => /(^|\/)pubspec\.yaml$/.test(x.f))
    .map((x) => [/^name:\s*['"]?(\w+)/m.exec(x.texto)?.[1], pasta(x.f)]));
  for (const { f, i, texto } of arquivos) {
    for (const [, resto] of limpar(texto, 'triplas').matchAll(/^[ \t]*(?:import|export|part(?!\s+of\b))\b([^;]*);/gm)) {
      // Import condicional traz mais de um endereço; todos são ligações possíveis.
      for (const [, alvo] of resto.matchAll(/(?<!==\s*)['"]([^'"\n]+)['"]/g)) {
        const [, pacote, dentro] = /^package:(\w+)\/(.+)$/.exec(alvo) ?? [];
        const caminho = pacote ? pacotes.has(pacote) && juntar(pacotes.get(pacote), `lib/${dentro}`) : !alvo.includes(':') && juntar(pasta(f), alvo);
        if (caminho) marcar(i, indices.get(caminho));
      }
    }
  }
}
