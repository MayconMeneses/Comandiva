// Divide os arquivos em módulos: primeiro os da configuração, depois pelas pastas do projeto.
import { PALETA } from './config.mjs';

const MAXIMO = 28;
const dentro = (f, prefixo) => f === prefixo || f.startsWith(prefixo.replace(/\/?$/, '/'));
const contar = (lista, chave) => lista.reduce((m, x) => m.set(chave(x), [...(m.get(chave(x)) ?? []), x]), new Map());

/** Abre as pastas grandes até que nenhuma domine o desenho; as menores se juntam em "Outros". */
function porPastas(arquivos, outros) {
  const nivel = (f, n) => f.split('/').slice(0, -1).slice(0, n).join('/') || '/';
  let grupos = contar(arquivos, (x) => nivel(x.f, 1));
  for (let volta = 0; volta < 60 && grupos.size < MAXIMO; volta++) {
    const [nome, lista] = [...grupos].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
      .find(([n, l]) => l.length > Math.max(6, arquivos.length * 0.07) && l.some((x) => x.f.split('/').length - 1 > (n === '/' ? 0 : n.split('/').length))) ?? [];
    if (!nome || nome === '/') break;
    grupos.delete(nome);
    for (const [n, l] of contar(lista, (x) => nivel(x.f, nome.split('/').length + 1))) grupos.set(n, l);
  }
  const ordenado = [...grupos].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
  const sobra = ordenado.slice(MAXIMO).flatMap(([, l]) => l);
  const ficam = ordenado.slice(0, MAXIMO).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return sobra.length ? [...ficam, [outros, sobra]] : ficam;
}

export function dividir(arquivos, config, textos) {
  const modulos = config.modulos.map((m) => ({ n: m.nome, g: m.grupo, lista: [] }));
  const restantes = [];
  for (const x of arquivos) {
    // O caminho mais específico ganha: "app/Http/Auth" vem antes de "app/Http".
    let melhor = -1, tamanho = -1;
    config.modulos.forEach((m, k) => m.caminhos.forEach((c) => {
      if (c.length > tamanho && (c === '' || dentro(x.f, c))) [melhor, tamanho] = [k, c.length];
    }));
    (melhor < 0 ? restantes : modulos[melhor].lista).push(x);
  }
  // As duas chaves próprias começam com barra, que nunca aparece no começo de uma pasta do Git.
  const proprias = { '/': textos.raiz, '/outros': textos.outros };
  for (const [nome, lista] of porPastas(restantes, '/outros')) modulos.push({ n: proprias[nome] ?? nome, g: proprias[nome] ? nome : nome.split('/')[0], lista });

  const grupos = { ...config.grupos };
  const usados = modulos.filter((m) => m.lista.length);
  usados.forEach((m, k) => { m.g ??= `modulo-${k}`; });
  const automaticos = [...new Set(usados.map((m) => m.g))].filter((id) => !grupos[id]);
  automaticos.forEach((id) => {
    const k = Object.keys(grupos).length;
    grupos[id] = { nome: proprias[id] ?? usados.find((m) => m.g === id && id.startsWith('modulo-'))?.n ?? id, cor: PALETA[k % PALETA.length] };
  });
  return { modulos: usados, grupos };
}
