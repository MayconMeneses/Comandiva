// Limpeza de texto comum às linguagens: tira comentários e, se pedido, o conteúdo das cadeias de caracteres.
const COMENTARIO = {
  barras: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*',
  php: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*|#(?!\\[)[^\\n]*',
  cerquilha: '#[^\\n]*',
  triplas: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*',
  rust: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*',
};
// Em Rust, 'a também é tempo de vida: só é caractere quando fecha logo em seguida.
const CADEIA = {
  triplas: '"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
  rust: 'r#+"[\\s\\S]*?"#+|"(?:\\\\[\\s\\S]|[^"\\\\])*"|\'(?:\\\\[^\\n]{1,9}?|[^\'\\\\\\n])\'',
  barras: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'|`(?:\\\\.|[^`\\\\])*`',
  php: '"(?:\\\\[\\s\\S]|[^"\\\\])*"|\'(?:\\\\[\\s\\S]|[^\'\\\\])*\'',
  cerquilha: '"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
};

export function limpar(texto, estilo, { semCadeias = false } = {}) {
  const re = new RegExp(`(${CADEIA[estilo]})|${COMENTARIO[estilo]}`, 'g');
  return texto.replace(re, (_, cadeia) => (cadeia === undefined ? ' ' : semCadeias ? '""' : cadeia));
}

/** Identificadores que começam com maiúscula e não são membro de outro (Foo e ...Foo, mas não a.Foo nem \Foo). */
export const nomesDeTipo = (codigo) => new Set([...codigo.matchAll(/(?<![\w\\$>]|(?<!\.\.)\.)([A-Z]\w*)/g)].map((m) => m[1]));

export const pasta = (arquivo) => arquivo.slice(0, Math.max(0, arquivo.lastIndexOf('/')));

/** Resolve "." e ".." em caminho com barras; devolve null se sair da raiz. */
export function juntar(base, alvo) {
  const partes = base ? base.split('/') : [];
  for (const p of alvo.split('/')) {
    if (p === '' || p === '.') continue;
    if (p !== '..') partes.push(p);
    else if (partes.pop() === undefined) return null;
  }
  return partes.join('/');
}
