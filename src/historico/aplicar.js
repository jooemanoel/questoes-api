// Regras do histórico sincronizado (sem banco: funções puras, testadas à parte).
//
// Documento de um usuário num concurso:
//   { questoes: { "<idQuestao>": { vezes, acertos, ultima } }, zeradoEm, lotes: [ids] }
//
// O aparelho não manda o histórico inteiro, e sim um LOTE com o que mudou desde o último
// envio: para cada questão, quantas vezes foi respondida e quantas acertou. O servidor SOMA.
// Assim, respostas dadas sem internet no celular e no computador se juntam, em vez de
// uma apagar a outra.
//
// Cada lote tem um id. Se a resposta se perder na rede, o aparelho reenvia o mesmo lote,
// e o id (guardado em `lotes`) impede que ele seja somado duas vezes.
//
// `zerar` (data em ms) vem quando o usuário apaga o histórico: o servidor esquece tudo o que
// tinha e, daí em diante, descarta respostas mais antigas que essa data.

export const LIMITES = {
  questoesPorLote: 5000,
  lotesLembrados: 30,
  vezesPorQuestao: 100000,
};

const ID_LOTE = /^[A-Za-z0-9_-]{8,64}$/;
const ID_QUESTAO = /^[A-Za-z0-9._-]{1,80}$/;
// Nomes que, como chave de objeto, mexeriam no protótipo.
const PROIBIDOS = new Set(["__proto__", "constructor", "prototype"]);
// Tolerância para o relógio do aparelho adiantado.
const UM_DIA = 24 * 60 * 60 * 1000;

export class ErroLote extends Error {}

const inteiro = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const data = (v, agora) => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= agora + UM_DIA;

/** Confere o corpo vindo do aparelho. Devolve o lote válido (ou null) ou lança ErroLote. */
export function validarLote(lote, agora = Date.now()) {
  if (lote == null) return null;
  if (typeof lote !== "object" || Array.isArray(lote)) throw new ErroLote('Campo "lote" inválido');
  if (typeof lote.id !== "string" || !ID_LOTE.test(lote.id)) throw new ErroLote('Campo "lote.id" inválido');
  if (lote.zerar != null && !data(lote.zerar, agora)) throw new ErroLote('Campo "lote.zerar" inválido');

  const itens = lote.itens ?? {};
  if (typeof itens !== "object" || Array.isArray(itens)) throw new ErroLote('Campo "lote.itens" inválido');
  const chaves = Object.keys(itens);
  if (chaves.length > LIMITES.questoesPorLote) {
    throw new ErroLote(`No máximo ${LIMITES.questoesPorLote} questões por lote`);
  }

  const validos = {};
  for (const id of chaves) {
    const item = itens[id];
    if (!ID_QUESTAO.test(id) || PROIBIDOS.has(id)) throw new ErroLote(`Questão "${id}" inválida`);
    if (
      !item ||
      !inteiro(item.vezes, 1, LIMITES.vezesPorQuestao) ||
      !inteiro(item.acertos, 0, item.vezes) ||
      !data(item.ultima, agora)
    ) {
      throw new ErroLote(`Registro da questão "${id}" inválido`);
    }
    validos[id] = { vezes: item.vezes, acertos: item.acertos, ultima: item.ultima };
  }
  return { id: lote.id, zerar: lote.zerar ?? null, itens: validos };
}

const vazio = () => ({ questoes: {}, zeradoEm: null, lotes: [] });

/**
 * Aplica o lote ao documento atual (ou null, se ainda não existe).
 * Devolve { doc, mudou }; não altera o documento recebido.
 */
export function aplicarLote(atual, lote) {
  const doc = atual ? { ...vazio(), ...atual, questoes: { ...(atual.questoes ?? {}) } } : vazio();
  if (!lote || doc.lotes.includes(lote.id)) return { doc, mudou: false };

  if (lote.zerar && lote.zerar > (doc.zeradoEm ?? 0)) {
    doc.questoes = {};
    doc.zeradoEm = lote.zerar;
  }

  for (const [id, item] of Object.entries(lote.itens)) {
    // Resposta dada antes de o histórico ser apagado (em outro aparelho, por exemplo).
    if (doc.zeradoEm && item.ultima <= doc.zeradoEm) continue;
    const antes = doc.questoes[id] ?? { vezes: 0, acertos: 0, ultima: 0 };
    doc.questoes[id] = {
      vezes: antes.vezes + item.vezes,
      acertos: antes.acertos + item.acertos,
      ultima: Math.max(antes.ultima, item.ultima),
    };
  }

  doc.lotes = [...doc.lotes, lote.id].slice(-LIMITES.lotesLembrados);
  return { doc, mudou: true };
}

/** O que vai para o aparelho (os ids dos lotes ficam só no servidor). */
export const paraResposta = ({ questoes, zeradoEm }) => ({ questoes, zeradoEm: zeradoEm ?? null });
