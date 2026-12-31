// GET /disponibilidade — o que o site pode oferecer agora: datas com capacidade, sabores com estoque e regras de frete
import { admin, datasDisponiveis, estoqueLivre, json, lerConfig, cors } from "./lib.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const db = admin();
    const cfg = await lerConfig(db);
    const [datas, { data: rec }, { data: cro }, { data: cx }] = await Promise.all([
      datasDisponiveis(db, cfg),
      db.from("recheios").select("id, ficha_id, ativo").order("ordem"),
      db.from("crostas").select("id, ficha_id, ativo").order("ordem"),
      db.from("caixas").select("id, tamanho, preco_cents, ativo").order("tamanho"),
    ]);

    // Quantas unidades de cada recheio/crosta o estoque livre permite (só com controle de estoque ligado)
    let maxRecheio: Record<string, number> | null = null;
    let maxCrosta: Record<string, number> | null = null;
    if (cfg.controle_estoque === true) {
      const livre = await estoqueLivre(db);
      const { data: fichas } = await db.from("fichas").select("id, rendimento_un");
      const { data: itens } = await db.from("ficha_itens").select("ficha_id, ingrediente_id, qtd");
      const rend = Object.fromEntries((fichas ?? []).map((f: any) => [f.id, Number(f.rendimento_un)]));
      const maxFicha = (ficha: string | null) => {
        if (!ficha) return 100000;
        let m = Infinity;
        for (const i of (itens ?? []).filter((x: any) => x.ficha_id === ficha)) {
          const porUn = Number(i.qtd) / rend[ficha];
          if (porUn > 0) m = Math.min(m, Math.floor(Math.max(livre[i.ingrediente_id] ?? 0, 0) / porUn));
        }
        return m === Infinity ? 100000 : m;
      };
      maxRecheio = Object.fromEntries((rec ?? []).map((r: any) => [r.id, r.ativo ? maxFicha(r.ficha_id) : 0]));
      maxCrosta = Object.fromEntries((cro ?? []).map((c: any) => [c.id, c.ativo ? maxFicha(c.ficha_id) : 0]));
    }

    const minimo = 9; // menor caixa
    return json(req, {
      datas,
      janelas: cfg.janelas_entrega ?? [],
      frete_cents: Number(cfg.frete_cents ?? 1500),
      frete_gratis_a_partir_cents: Number(cfg.frete_gratis_a_partir_cents ?? 30000),
      gst_pct: Number(cfg.gst_pct ?? 0),
      caixas: (cx ?? []).filter((c: any) => c.ativo),
      recheios_indisponiveis: (rec ?? []).filter((r: any) => !r.ativo || (maxRecheio && maxRecheio[r.id] < minimo)).map((r: any) => r.id),
      crostas_indisponiveis: (cro ?? []).filter((c: any) => !c.ativo || (maxCrosta && maxCrosta[c.id] < minimo)).map((c: any) => c.id),
      max_recheio: maxRecheio,
      max_crosta: maxCrosta,
    });
  } catch (e) {
    console.error(e);
    return json(req, { erro: "indisponivel" }, 500);
  }
});
