// Godot: caminhos res:// em scripts e cenas, class_name e os singletons de autoload do project.godot.
import { juntar, limpar, nomesDeTipo, pasta } from './texto.mjs';

export const extensoes = ['gd', 'tscn'];

export function ligar(arquivos, marcar, { indices, extras }) {
  const projetos = extras.filter((x) => /(^|\/)project\.godot$/.test(x.f)).map((x) => ({ raiz: pasta(x.f), texto: x.texto }))
    .sort((a, b) => b.raiz.length - a.raiz.length);
  const raizDe = (f) => projetos.find((p) => !p.raiz || f.startsWith(`${p.raiz}/`))?.raiz ?? '';
  const lidos = arquivos.map(({ f, i, texto }) => ({ f, i, texto, cena: f.endsWith('.tscn'), raiz: raizDe(f), codigo: limpar(texto, 'cerquilha', { semCadeias: true }) }));

  const nomes = new Map();
  const dono = (raiz, nome, i) => { if (i !== undefined) nomes.set(`${raiz}|${nome}`, i); };
  for (const x of lidos) if (!x.cena) dono(x.raiz, /^\s*class_name\s+(\w+)/m.exec(x.codigo)?.[1], x.i);
  for (const { raiz, texto } of projetos) {
    const secao = /^\[autoload\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(texto)?.[1] ?? '';
    for (const [, nome, alvo] of secao.matchAll(/^(\w+)="\*?res:\/\/([^"]+)"/gm)) dono(raiz, nome, indices.get(juntar(raiz, alvo)));
  }

  for (const { f, i, texto, cena, raiz, codigo } of lidos) {
    for (const [, alvo] of (cena ? texto : limpar(texto, 'cerquilha')).matchAll(/["']res:\/\/([^"'\n]+)["']/g)) marcar(i, indices.get(juntar(raiz, alvo)));
    if (cena) continue;
    for (const [, alvo] of limpar(texto, 'cerquilha').matchAll(/\b(?:preload|load|extends)\b[ (]*["'](?!\w+:)([^"'\n]+)["']/g)) marcar(i, indices.get(juntar(pasta(f), alvo)));
    for (const nome of nomesDeTipo(codigo)) marcar(i, nomes.get(`${raiz}|${nome}`));
  }
}
