// GET /saude — chamado todo dia pelo GitHub Actions: mantém o projeto ativo e mede há quantos dias não entra pedido
import { admin, cors, json } from "./lib.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const db = admin();
  const { data, error } = await db.from("pedidos").select("criado_em").order("criado_em", { ascending: false }).limit(1);
  if (error) return json(req, { ok: false }, 500);
  const ultimo = data?.[0]?.criado_em ?? null;
  const dias = ultimo ? Math.floor((Date.now() - new Date(ultimo).getTime()) / 86400000) : null;
  return json(req, { ok: true, ultimo_pedido: ultimo, dias_sem_pedido: dias });
});
