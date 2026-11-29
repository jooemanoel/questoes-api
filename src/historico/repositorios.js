// Onde fica o histórico sincronizado.
//
// Firestore:
//   questoes_usuarios/{NOME}/historico/{idConcurso}
//     { questoes: { "<idQuestao>": { vezes, acertos, ultima } }, zeradoEm, lotes, atualizadoEm }
//
// {NOME} é o id da conta única (contas-api), o mesmo do listas e do fatura.
// Um documento por concurso: cada sincronização custa 1 leitura e, se houver lote, 1 gravação.
// Os ids das questões têm pontos ("1.3.3.2-01"): o mapa é sempre gravado inteiro com set(),
// porque em update() o ponto seria lido como caminho de campo.
import { aplicarLote } from "./aplicar.js";

export function criarRepositorioFirestore(db) {
  const ref = (usuarioId, concursoId) =>
    db.collection("questoes_usuarios").doc(usuarioId).collection("historico").doc(concursoId);

  return {
    async sincronizar(usuarioId, concursoId, lote) {
      const documento = ref(usuarioId, concursoId);
      if (!lote) {
        const snap = await documento.get();
        return aplicarLote(snap.exists ? snap.data() : null, null).doc;
      }
      // Transação: dois aparelhos sincronizando juntos não perdem a soma um do outro.
      return db.runTransaction(async (t) => {
        const snap = await t.get(documento);
        const { doc, mudou } = aplicarLote(snap.exists ? snap.data() : null, lote);
        if (mudou) t.set(documento, { ...doc, atualizadoEm: new Date() });
        return doc;
      });
    },
  };
}

/** Mesma interface, em memória: para os testes. */
export function criarRepositorioMemoria() {
  const docs = new Map();
  return {
    async sincronizar(usuarioId, concursoId, lote) {
      const chave = `${usuarioId}/${concursoId}`;
      const { doc, mudou } = aplicarLote(docs.get(chave) ?? null, lote);
      if (mudou) docs.set(chave, structuredClone(doc));
      return structuredClone(doc);
    },
  };
}
