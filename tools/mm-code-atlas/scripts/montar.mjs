// Junta tudo: lê o projeto, acha as ligações e preenche o modelo do desenho.
import { readFileSync } from 'node:fs';
import { IDIOMAS, PASTA_DO_MOTOR } from './config.mjs';
import { lerTextos, listar } from './git.mjs';
import { EXTENSOES, extensao, ligacoes, semLigacoes } from './linguagens/index.mjs';
import { dividir } from './modulos.mjs';

const IGNORADAS = /(^|\/)(\.[^/]+\/skills|node_modules|vendor|third_party|dist|build|out|target|coverage|\.next|\.nuxt|__pycache__|\.venv|venv|Pods|Carthage|\.dart_tool)\//;
const GERADOS = /(\.min\.(js|css)|\.bundle\.js|\.d\.ts|\.generated\.\w+|\.g\.(cs|dart)|\.freezed\.dart|_pb2?\.(py|go)|\.pb\.go|\.designer\.cs)$/i;
const EXTRAS = /(^|\/)((ts|js)config[^/]*\.json|go\.mod|Cargo\.toml|pubspec\.yaml|project\.godot)$/;

const recurso = (nome) => readFileSync(new URL(`../assets/${nome}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const comeca = (f, lista) => lista.some((p) => f === p || f.startsWith(p.replace(/\/?$/, '/')));

export function montar(raiz, config) {
  const textos = Object.fromEntries(IDIOMAS.map((l) => [l, JSON.parse(recurso(`textos.${l}.json`))]));
  const nosDois = (nome) => Object.fromEntries(IDIOMAS.map((l) => [l, textos[l][nome]]));
  // Nunca usar o nome da pasta aqui: ele muda de um computador para outro e a conferência falharia.
  const titulo = config.titulo || nosDois('titulo');
  const todos = listar(raiz);
  const codigo = todos.filter(({ f }) => EXTENSOES.has(extensao(f)) && !IGNORADAS.test(f) && !GERADOS.test(f)
    && !comeca(f, [PASTA_DO_MOTOR, ...config.ignorar]) && (!config.pastas.length || comeca(f, config.pastas)));
  if (!codigo.length) throw new Error('Nenhum arquivo de código encontrado no índice do Git. Rode "git add" nos arquivos e confira "pastas" e "ignorar".');

  const { modulos, grupos } = dividir(lerTextos(raiz, codigo), config, { outros: nosDois('outros'), raiz: nosDois('raiz') });
  const arquivos = modulos.flatMap((m, k) => m.lista.sort((a, b) => (a.f < b.f ? -1 : 1)).map((x) => ({ ...x, m: k })));
  arquivos.forEach((x, i) => { x.i = i; });
  const passos = config.caminho.map((p) => {
    const i = arquivos.findIndex((x) => x.f === p.arquivo);
    if (i < 0) throw new Error(`O "caminho" aponta para ${p.arquivo}, que não está no desenho. Ajuste o "caminho" em atlas.config.json.`);
    return { q: p.responsavel, t: p.titulo, d: p.texto, i };
  });
  const dados = {
    titulo, idioma: config.idioma, assinatura: config.assinatura !== false, textos, grupos, quem: config.responsaveis,
    mods: modulos.map((m) => ({ n: m.n, g: m.g })),
    files: arquivos.map((x) => [x.f, x.m, x.texto.split('\n').length]),
    links: ligacoes(arquivos, lerTextos(raiz, todos.filter(({ f }) => EXTRAS.test(f) && !IGNORADAS.test(f)))),
    passos, semLigacoes: semLigacoes(arquivos),
  };
  const partes = {
    IDIOMA: config.idioma, TITULO: (titulo[config.idioma] ?? titulo[IDIOMAS.find((l) => titulo[l])] ?? titulo).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), ESTILO: recurso('atlas.css').trimEnd(),
    DADOS: JSON.stringify(dados).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' '), PROGRAMA: recurso('atlas.js').trimEnd(),
    ICONE: `data:image/svg+xml,${encodeURIComponent(recurso('icone.svg').trim())}`,
  };
  const html = recurso('modelo.html').replace(/\{\{([A-Z]+)\}\}/g, (_, nome) => partes[nome]);
  return { dados, html };
}
