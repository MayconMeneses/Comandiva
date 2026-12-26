import * as c from './c.mjs';
import * as csharp from './csharp.mjs';
import * as dart from './dart.mjs';
import * as go from './go.mjs';
import * as godot from './godot.mjs';
import * as java from './java.mjs';
import * as javascript from './javascript.mjs';
import * as php from './php.mjs';
import * as python from './python.mjs';
import * as ruby from './ruby.mjs';
import * as rust from './rust.mjs';
import * as swift from './swift.mjs';

const COM_LIGACOES = [php, javascript, python, java, csharp, go, c, rust, ruby, swift, dart, godot];

/** Aparecem como arquivos, sem as ligações entre eles. */
const SO_ARQUIVOS = ['scala', 'ex', 'exs', 'lua', 'r', 'sql', 'sh', 'ps1', 'tf', 'proto', 'graphql', 'conf'];

export const extensao = (f) => /\.([a-z0-9]+)$/i.exec(f)?.[1].toLowerCase() ?? '';
export const EXTENSOES = new Set([...COM_LIGACOES.flatMap((l) => l.extensoes), ...SO_ARQUIVOS]);

/** Ligações reais entre arquivos: pares [quem usa, quem é usado], sem repetir e em ordem fixa. */
export function ligacoes(arquivos, extras) {
  const achadas = new Set();
  const marcar = (a, b) => { if (b !== undefined && a !== b) achadas.add(a * 1e6 + b); };
  const indices = new Map(arquivos.map((x) => [x.f, x.i]));
  for (const l of COM_LIGACOES) {
    const meus = arquivos.filter((x) => l.extensoes.includes(extensao(x.f)));
    if (meus.length) l.ligar(meus, marcar, { indices, extras });
  }
  return [...achadas].sort((a, b) => a - b).map((n) => [Math.floor(n / 1e6), n % 1e6]);
}

/** Extensões presentes no projeto que entram no desenho sem ligações. */
export const semLigacoes = (arquivos) => [...new Set(arquivos.map((x) => extensao(x.f)).filter((e) => SO_ARQUIVOS.includes(e)))].sort();
