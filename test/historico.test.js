// Testes do histórico sincronizado (sem Firestore: repositório em memória).
// Rodar: npm test
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import { aplicarLote, validarLote } from "../src/historico/aplicar.js";
import { criarRepositorioMemoria } from "../src/historico/repositorios.js";
import { rotasHistorico } from "../src/routes/historico.js";

const AGORA = Date.now();
const item = (vezes, acertos, ultima = AGORA - 1000) => ({ vezes, acertos, ultima });

describe("aplicarLote", () => {
  test("soma respostas de aparelhos diferentes em vez de sobrescrever", () => {
    let { doc } = aplicarLote(null, { id: "celular-0001", itens: { "1.2-01": item(2, 1, 100) } });
    ({ doc } = aplicarLote(doc, { id: "web-00000001", itens: { "1.2-01": item(1, 1, 200), "1.3-02": item(1, 0, 150) } }));
    assert.deepEqual(doc.questoes, { "1.2-01": { vezes: 3, acertos: 2, ultima: 200 }, "1.3-02": { vezes: 1, acertos: 0, ultima: 150 } });
  });

  test("o mesmo lote reenviado não conta duas vezes", () => {
    const lote = { id: "repetido-01", itens: { q: item(1, 1) } };
    const primeiro = aplicarLote(null, lote);
    const segundo = aplicarLote(primeiro.doc, lote);
    assert.equal(segundo.mudou, false);
    assert.equal(segundo.doc.questoes.q.vezes, 1);
  });

  test("zerar apaga o que havia e descarta respostas mais antigas que a data", () => {
    let { doc } = aplicarLote(null, { id: "lote-antigo", itens: { a: item(5, 5, 100) } });
    ({ doc } = aplicarLote(doc, { id: "lote-zerar1", zerar: 300, itens: { b: item(1, 1, 400) } }));
    assert.deepEqual(Object.keys(doc.questoes), ["b"]);
    // Outro aparelho, que ainda não sabia do zerar, manda respostas de antes e de depois.
    ({ doc } = aplicarLote(doc, { id: "lote-outro1", itens: { a: item(2, 0, 200), c: item(1, 0, 500) } }));
    assert.deepEqual(Object.keys(doc.questoes).sort(), ["b", "c"]);
    assert.equal(doc.zeradoEm, 300);
  });

  test("lembra só os últimos lotes", () => {
    let doc = null;
    for (let i = 0; i < 40; i++) ({ doc } = aplicarLote(doc, { id: `lote-${String(i).padStart(4, "0")}`, itens: {} }));
    assert.equal(doc.lotes.length, 30);
    assert.equal(doc.lotes.at(-1), "lote-0039");
  });
});

describe("validarLote", () => {
  test("aceita lote nulo e lote correto", () => {
    assert.equal(validarLote(null), null);
    assert.deepEqual(validarLote({ id: "abcdefgh", itens: { "1.1-01": item(2, 1) } }).itens["1.1-01"].vezes, 2);
  });

  test("recusa ids, contagens, datas e chaves inválidas", () => {
    const ruins = [
      [],
      { id: "curto", itens: {} },
      { id: "abcdefgh", itens: [] },
      { id: "abcdefgh", itens: { q: item(0, 0) } },
      { id: "abcdefgh", itens: { q: item(1, 2) } },
      { id: "abcdefgh", itens: { q: item(1.5, 1) } },
      { id: "abcdefgh", itens: { q: item(1, 1, AGORA + 3 * 24 * 3600 * 1000) } },
      { id: "abcdefgh", itens: { "a/b": item(1, 1) } },
      { id: "abcdefgh", itens: JSON.parse('{"__proto__": {"vezes":1,"acertos":1,"ultima":1}}') },
      { id: "abcdefgh", zerar: "ontem", itens: {} },
    ];
    for (const lote of ruins) assert.throws(() => validarLote(lote), undefined, JSON.stringify(lote));
  });
});

describe("POST /historico/:concursoId", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const chavePublica = publicKey.export({ type: "spki", format: "pem" });
  const token = (opcoes = {}) =>
    jwt.sign({ nome: "MARIA" }, opcoes.chave ?? privateKey, {
      algorithm: "ES256",
      subject: "MARIA",
      issuer: "contas-api",
      audience: opcoes.aud ?? ["listas", "fatura", "questoes"],
      expiresIn: "1h",
    });

  let servidor;
  let base;
  before(async () => {
    const app = express();
    app.use("/historico", rotasHistorico({ repo: criarRepositorioMemoria(), chavePublica }));
    app.use((err, req, res, next) => res.status(err.status ?? 500).json({ erro: err.message }));
    servidor = app.listen(0);
    await new Promise((ok) => servidor.once("listening", ok));
    base = `http://localhost:${servidor.address().port}`;
  });
  after(() => servidor.close());

  const chamar = async (caminho, corpo, tk) => {
    const r = await fetch(base + caminho, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
      body: JSON.stringify(corpo),
    });
    return { status: r.status, dados: await r.json() };
  };

  test("exige token da contas-api válido para o app questoes", async () => {
    assert.equal((await chamar("/historico/cgu-2026", {})).status, 401);
    assert.equal((await chamar("/historico/cgu-2026", {}, token({ aud: ["listas"] }))).status, 401);
    const outra = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    assert.equal((await chamar("/historico/cgu-2026", {}, token({ chave: outra }))).status, 401);
  });

  test("sincroniza, devolve o consolidado e separa por concurso", async () => {
    const vazio = await chamar("/historico/cgu-2026", { lote: null }, token());
    assert.deepEqual(vazio.dados, { questoes: {}, zeradoEm: null });

    const r = await chamar("/historico/cgu-2026", { lote: { id: "abcdefgh", itens: { "1.1-01": item(1, 1) } } }, token());
    assert.equal(r.status, 200);
    assert.equal(r.dados.questoes["1.1-01"].acertos, 1);
    assert.equal(r.dados.lotes, undefined);

    const outro = await chamar("/historico/ms-pss-2026-analista", {}, token());
    assert.deepEqual(outro.dados.questoes, {});
  });

  test("recusa concurso inexistente e lote inválido", async () => {
    assert.equal((await chamar("/historico/nao-existe", {}, token())).status, 404);
    assert.equal((await chamar("/historico/cgu-2026", { lote: { id: "x" } }, token())).status, 400);
  });

  test("sem chave pública configurada, falha fechada", async () => {
    const app = express();
    app.use("/historico", rotasHistorico({ repo: criarRepositorioMemoria(), chavePublica: null }));
    const s = app.listen(0);
    await new Promise((ok) => s.once("listening", ok));
    const r = await fetch(`http://localhost:${s.address().port}/historico/cgu-2026`, { method: "POST", headers: { Authorization: `Bearer ${token()}` } });
    s.close();
    assert.equal(r.status, 503);
  });
});
