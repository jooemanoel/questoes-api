// Servidor local (npm start / npm run dev). Na Vercel, o ponto de entrada é api/index.js.
//   npm run dev:memoria -> o histórico sincronizado fica em memória (as questões continuam
//                          vindo do Firestore, só leitura). Precisa de CONTAS_CHAVE_PUBLICA.
import { criarApp } from "./app.js";
import { criarRepositorioMemoria } from "./historico/repositorios.js";

const memoria = process.argv.includes("--memoria");
const app = criarApp(memoria ? { repoHistorico: criarRepositorioMemoria() } : {});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
});
