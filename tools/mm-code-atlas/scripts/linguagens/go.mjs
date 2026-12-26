// Go: pacote.Nome de imports internos (pelo go.mod) e nomes do mesmo pacote.
import { juntar, limpar, pasta } from './texto.mjs';

export const extensoes = ['go'];

export function ligar(arquivos, marcar, { extras }) {
  const modulos = extras.filter((e) => /(^|\/)go\.mod$/.test(e.f))
    .map((e) => ({ raiz: pasta(e.f), nome: /^module\s+(\S+)/m.exec(e.texto)?.[1] })).filter((m) => m.nome);
  const pacotes = new Map();
  const lidos = arquivos.map((x) => {
    const codigo = limpar(x.texto, 'barras');
    const semTexto = limpar(codigo, 'barras', { semCadeias: true }).replace(/^package\s+\w+/m, '');
    const dir = pasta(x.f);
    if (!pacotes.has(dir)) pacotes.set(dir, new Map());
    if (!x.f.endsWith('_test.go')) {
      for (const m of semTexto.matchAll(/^(?:func|type|var|const)\s+(\w+)/gm)) pacotes.get(dir).set(m[1], x.i);
      for (const [, corpo] of semTexto.matchAll(/^(?:type|var|const)\s*\(([\s\S]*?)^\)/gm)) {
        for (const m of corpo.matchAll(/^\t(\w+)/gm)) pacotes.get(dir).set(m[1], x.i);
      }
    }
    return { x, codigo, semTexto, dir };
  });
  for (const { x, codigo, semTexto, dir } of lidos) {
    for (const [, nome] of semTexto.matchAll(/(?<![\w.])([A-Za-z_]\w*)/g)) marcar(x.i, pacotes.get(dir).get(nome));
    const blocos = [...codigo.matchAll(/^import\s*(?:\(([\s\S]*?)\)|([^\n]+))/gm)].map((m) => m[1] ?? m[2]).join('\n');
    for (const [, apelido, caminho] of blocos.matchAll(/(?:([\w.]+)[ \t]+)?"([^"]+)"/g)) {
      const mod = modulos.find((m) => caminho === m.nome || caminho.startsWith(m.nome + '/'));
      const alvo = mod && pacotes.get(juntar(mod.raiz, caminho.slice(mod.nome.length)));
      if (!alvo) continue;
      const nome = apelido ?? caminho.split('/').pop();
      if (/^\w+$/.test(nome)) for (const m of semTexto.matchAll(new RegExp(`(?<![\\w.])${nome}\\.(\\w+)`, 'g'))) marcar(x.i, alvo.get(m[1]));
    }
  }
}
