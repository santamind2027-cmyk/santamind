// Função "tasks": tarefas agendadas dos agentes. Não chama nenhuma IA e só lê o rooming list e os dados do TOTVS.
// Quem chama é o agendador do banco (senha do cofre) ou a pessoa logada, em "Rodar agora".
// Por causa do agendador, é publicada com verify_jwt desligado: ela confere o login ou a senha por conta própria.
// Guarda só contagens em agent_tasks.last_result, sem nome de hóspede.
import { createClient } from "npm:@supabase/supabase-js@2";
import { type Access, canUse, NOT_ALLOWED } from "../_shared/access.ts";
import { br, compare, STALE_MS, VIEWS } from "../_shared/conferencia.js";
import { DriveError, estadaLookup, roomingPeriod } from "../_shared/drive.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
class UserError extends Error {}
type Result = Record<string, unknown>;
type Profile = Access & { active: boolean };

const LOCK_MS = 3 * 60000;
const dayPlus = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(Date.now() + n * 86400000));

// De qual dia são as chegadas: o próximo dia da semana escolhido (contando hoje) ou hoje/amanhã.
type Target = { day_offset: number; target_dow: number | null };
const targetDay = (t: Target) =>
  dayPlus(t.target_dow == null ? t.day_offset : (t.target_dow - new Date(`${dayPlus(0)}T00:00:00Z`).getUTCDay() + 7) % 7);

// Tabela do TOTVS inteira (a API devolve no máximo 1000 linhas por vez) e quando ela chegou.
async function report(table: string) {
  const { data: sync, error } = await admin.from(`${table}_sync`).select("*").maybeSingle();
  if (error) throw error;
  // deno-lint-ignore no-explicit-any
  const rows: any[] = [];
  for (let from = 0;; from += 1000) {
    const { data, error: e } = await admin.from(table).select("*").order("id").range(from, from + 999);
    if (e) throw e;
    rows.push(...data);
    if (data.length < 1000) return { rows, sync };
  }
}

// Conferir reservas: a mesma conferência da tela Pagamentos, para quem chega no dia.
async function pagamentos(day: string): Promise<Result> {
  const [{ rows, sync }, revenue] = await Promise.all([report("guarantees"), report("lodging_revenue")]);
  if (!sync) throw new UserError("Ainda não chegou nenhum dado do TOTVS.");
  if (day < sync.period_start || day > sync.period_end) {
    throw new UserError(`O TOTVS só trouxe chegadas de ${br(sync.period_start)} a ${br(sync.period_end)}. Abra o PMS para atualizar.`);
  }
  const { reservas } = await roomingPeriod(admin, day, day);
  // deno-lint-ignore no-explicit-any
  const list: any[] = compare(reservas, rows, day, "", { start: sync.period_start, end: sync.period_end }, revenue.rows);
  return {
    // deno-lint-ignore no-explicit-any
    ...Object.fromEntries(VIEWS.map(([k, , , test]: any) => [k, list.filter(test).length])),
    ...(Date.now() - Date.parse(sync.synced_at) > STALE_MS ? { totvs: sync.synced_at } : {}),
  };
}

// Gerar rooming list: as chegadas do dia. A lista em si é lida de novo ao abrir, para sair sempre atualizada.
async function chegadas(day: string): Promise<Result> {
  const r = await estadaLookup(admin, day, day);
  return {
    quartos: r.chegadas.length,
    hospedes: r.chegadas.reduce((n, x) => n + x.a + x.s + x.cm + x.cmenos, 0),
    fora: r.semPeriodo.length, // linhas sem nome ou sem período legível
  };
}

const KINDS = {
  pagamentos: { agent: "reservas", adminOnly: true, doing: "Conferindo reservas de", run: pagamentos },
  chegadas: { agent: "estada", adminOnly: false, doing: "Gerando o rooming list de", run: chegadas },
};
type Kind = keyof typeof KINDS;
const isKind = (k: unknown): k is Kind => typeof k === "string" && Object.hasOwn(KINDS, k);
const allowed = (p: Profile | null, k: Kind) => !!p?.active && canUse(p, KINDS[k].agent) && (!KINDS[k].adminOnly || p.role === "admin");
const profileOf = async (id: string) =>
  (await admin.from("profiles").select("active, role, agents").eq("id", id).maybeSingle()).data as Profile | null;

const status = async (agent: string, state: "work" | "play", task: string | null) => {
  const { error } = await admin.from("agent_status").upsert({ agent_id: agent, state, task, updated_at: new Date().toISOString() });
  if (error) console.error("status", error);
};

// Roda com trava por pessoa e tarefa e guarda o resultado, inclusive quando dá errado. target: dia escolhido na tela; sem ele, vale o agendado.
async function runTask(owner: string, kind: Kind, target?: Target): Promise<Result> {
  await admin.from("agent_tasks").upsert({ user_id: owner, kind }, { onConflict: "user_id,kind", ignoreDuplicates: true });
  const { data, error } = await admin.from("agent_tasks").update({ running_at: new Date().toISOString() })
    .eq("user_id", owner).eq("kind", kind).or(`running_at.is.null,running_at.lt.${new Date(Date.now() - LOCK_MS).toISOString()}`).select("day_offset, target_dow");
  if (error) throw error;
  if (!data?.length) throw new UserError("Esta tarefa já está rodando. Aguarde um pouco.");
  const k = KINDS[kind], dia = targetDay(target ?? data[0]);
  let result: Result;
  await status(k.agent, "work", `${k.doing} ${br(dia).slice(0, 5)}`);
  try {
    result = { dia, ...await k.run(dia) };
  } catch (e) {
    const known = e instanceof UserError || e instanceof DriveError;
    if (!known) console.error(kind, e);
    result = { dia, erro: known ? (e as Error).message : "Erro inesperado ao fazer a busca." };
  }
  const { error: failed } = await admin.from("agent_tasks").update({ running_at: null, last_run_at: new Date().toISOString(), last_result: result })
    .eq("user_id", owner).eq("kind", kind);
  // Só depois de gravar: a tela relê as tarefas quando o agente volta a ficar livre.
  await status(k.agent, "play", null);
  if (failed) throw failed;
  return result;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;

  const cron = req.headers.get("x-cron-secret");
  if (cron) {
    const { data: secret } = await admin.rpc("secret_get", { p_name: "tasks_cron_secret" });
    if (!secret || cron !== secret || typeof body.user_id !== "string" || !isKind(body.kind)) return json({ error: "Não autorizado." }, 401);
    // A pessoa pode ter perdido o acesso depois de agendar.
    if (!allowed(await profileOf(body.user_id), body.kind)) return json({ skipped: true });
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime.waitUntil(runTask(body.user_id, body.kind).catch((e) => console.error("cron", e)));
    return json({ started: true }, 202);
  }

  const { data: auth } = await admin.auth.getUser((req.headers.get("Authorization") ?? "").replace("Bearer ", ""));
  if (!auth?.user) return json({ error: "Faça login." }, 401);
  if (body.action !== "run" || !isKind(body.kind)) return json({ error: "Pedido inválido." }, 400);
  if (!allowed(await profileOf(auth.user.id), body.kind)) return json({ error: NOT_ALLOWED }, 403);
  try {
    const dow = Number.isInteger(body.dow) && (body.dow as number) >= 0 && (body.dow as number) <= 6 ? body.dow as number : null;
    const target = dow != null || body.day === 0 || body.day === 1 ? { day_offset: body.day === 1 ? 1 : 0, target_dow: dow } : undefined;
    return json(await runTask(auth.user.id, body.kind, target));
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Erro inesperado ao rodar a tarefa." }, 500);
  }
});
