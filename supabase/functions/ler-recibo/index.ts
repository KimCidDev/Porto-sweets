// POST /ler-recibo { path } — lê a foto do recibo (bucket privado "recibos") e devolve itens ligados a ingredientes.
// Só para a equipe: exige sessão com 2FA (aal2) e perfil ativo. Nada é gravado aqui; a compra só entra quando a pessoa confirma no app.
import { createClient } from "npm:@supabase/supabase-js@2";
import { admin, cors, json } from "./lib.ts";

const MODELO = "claude-sonnet-5-5";
const TIPOS = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { erro: "metodo" }, 405);
  const chave = Deno.env.get("ANTHROPIC_API_KEY");
  if (!chave) return json(req, { erro: "leitura_indisponivel" }, 503);

  // quem chama: precisa ser da equipe (a própria RLS diz isso pela função e_equipe)
  const auth = req.headers.get("authorization") ?? "";
  const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!, {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });
  const { data: ok } = await usuario.rpc("e_equipe");
  if (ok !== true) return json(req, { erro: "sem_permissao" }, 403);

  const { path } = await req.json().catch(() => ({}));
  if (typeof path !== "string" || !/^[0-9]{4}-[0-9]{2}\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/.test(path)) return json(req, { erro: "path" }, 400);

  const db = admin();
  const arq = await db.storage.from("recibos").download(path);
  if (arq.error || !arq.data) return json(req, { erro: "arquivo" }, 404);
  const tipo = arq.data.type || (path.endsWith(".pdf") ? "application/pdf" : "image/jpeg");
  if (!TIPOS.includes(tipo)) return json(req, { erro: "formato" }, 415);
  const bytes = new Uint8Array(await arq.data.arrayBuffer());
  let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const b64 = btoa(bin);

  const [{ data: ing }, { data: emb }] = await Promise.all([
    db.from("ingredientes").select("id, nome, unidade, apelidos").eq("ativo", true),
    db.from("embalagens").select("id, nome"),
  ]);
  const catalogo = [
    ...(ing ?? []).map((x) => `i:${x.id} | ${x.nome} | unidade ${x.unidade}${x.apelidos?.length ? ` | no recibo já apareceu como: ${x.apelidos.join("; ")}` : ""}`),
    ...(emb ?? []).map((x) => `e:${x.id} | ${x.nome} | unidade un`),
  ].join("\n");

  const instrucao = `Você lê recibos de compra de uma confeitaria de brigadeiros em Calgary (Costco, Bulk Barn, Superstore, Walmart, Amazon etc.).
Devolva SOMENTE um JSON, sem texto fora dele, no formato:
{"fornecedor": string, "data": "AAAA-MM-DD" ou null, "total_cents": inteiro ou null, "itens": [{"descricao": texto da linha como está no recibo, "item": "i:<id>" ou "e:<id>" ou null, "qtd": número na unidade do item (g, ml ou un), "preco_total_cents": inteiro}]}
Regras:
- Ligue cada linha a um item do catálogo abaixo só quando tiver certeza; senão use null.
- Converta a quantidade para a unidade do item: ex. "COND MILK 12X396G" = 4752 (g); "BUTTER 454G" x2 = 908; "1KG" = 1000; dúzia de limões = 12.
- Se o peso não estiver na linha, use o tamanho de embalagem mais comum do produto e não invente preço.
- Ignore linhas que não são compra (subtotal, impostos, troco, pontos, cartão), mas use o TOTAL do recibo em total_cents.
- preco_total_cents é o valor pago pela linha, já com desconto da própria linha, sem GST.
Catálogo (id | nome | unidade):
${catalogo}`;

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": chave, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODELO, max_tokens: 4000,
      messages: [{ role: "user", content: [
        tipo === "application/pdf"
          ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } }
          : { type: "image", source: { type: "base64", media_type: tipo, data: b64 } },
        { type: "text", text: instrucao },
      ] }],
    }),
  });
  if (!r.ok) { console.error("anthropic", r.status, await r.text()); return json(req, { erro: "leitura_falhou" }, 502); }
  const resp = await r.json();
  const texto = (resp.content ?? []).map((c: { text?: string }) => c.text ?? "").join("");
  let lido: { fornecedor?: string; data?: string | null; total_cents?: number | null; itens?: Array<{ descricao?: string; item?: string | null; qtd?: number; preco_total_cents?: number }> };
  try { lido = JSON.parse(texto.slice(texto.indexOf("{"), texto.lastIndexOf("}") + 1)); } catch { return json(req, { erro: "leitura_ilegivel" }, 422); }

  const ids = new Set([...(ing ?? []).map((x) => `i:${x.id}`), ...(emb ?? []).map((x) => `e:${x.id}`)]);
  const itens = (lido.itens ?? []).slice(0, 80).map((x) => {
    const it = typeof x.item === "string" && ids.has(x.item) ? x.item : null;
    return {
      descricao: String(x.descricao ?? "").slice(0, 120),
      ingrediente_id: it?.startsWith("i:") ? it.slice(2) : null,
      embalagem_id: it?.startsWith("e:") ? it.slice(2) : null,
      qtd: Number(x.qtd) > 0 ? Number(x.qtd) : null,
      preco_total_cents: Number.isInteger(x.preco_total_cents) ? x.preco_total_cents : null,
    };
  });
  console.log("recibo lido:", itens.length, "itens,", itens.filter((i) => i.ingrediente_id || i.embalagem_id).length, "ligados");
  return json(req, {
    fornecedor: String(lido.fornecedor ?? "").slice(0, 80),
    data: /^\d{4}-\d{2}-\d{2}$/.test(String(lido.data)) ? lido.data : null,
    total_cents: Number.isInteger(lido.total_cents) ? lido.total_cents : null,
    itens,
  });
});
