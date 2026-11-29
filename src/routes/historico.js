// Histórico de respostas sincronizado entre o web e o celular (exige login na conta única).
//
//   POST /historico/:concursoId   { lote: { id, itens: { idQuestao: { vezes, acertos, ultima } }, zerar } | null }
//     -> { questoes: { idQuestao: { vezes, acertos, ultima } }, zeradoEm }
//
// Sem lote, só devolve o histórico guardado. Ver src/historico/aplicar.js.
import express from "express";
import { exigirLogin } from "../autenticacao.js";
import { resolverConcurso } from "../concursos.js";
import { ErroLote, paraResposta, validarLote } from "../historico/aplicar.js";

export function rotasHistorico({ repo, chavePublica }) {
  const router = express.Router();

  // O primeiro envio pode trazer o histórico inteiro do aparelho (milhares de questões).
  router.use(express.json({ limit: "1mb" }));

  router.post("/:concursoId", exigirLogin(chavePublica), resolverConcurso, async (req, res, next) => {
    try {
      let lote;
      try {
        lote = validarLote(req.body?.lote);
      } catch (erro) {
        if (erro instanceof ErroLote) return res.status(400).json({ erro: erro.message });
        throw erro;
      }
      const doc = await repo.sincronizar(req.usuario.id, req.concurso.id, lote);
      res.set("Cache-Control", "no-store");
      res.json(paraResposta(doc));
    } catch (erro) {
      next(erro); // Express 4 não encaminha sozinho os erros de funções async
    }
  });

  return router;
}
