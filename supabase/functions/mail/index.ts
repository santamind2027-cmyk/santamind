// Função "mail": a caixa de e-mail de cada pessoa da equipe, direto pelo IMAP.
// Ler, buscar e enviar não usam IA. A IA entra em "triage", "draft" e "scan", quando a pessoa clica,
// e em "cron", nos horários que a própria pessoa ligou. A função confere o login ela mesma (verify_jwt desligado por causa do cron).
// Cada usuário conecta o próprio e-mail; a senha vai para o cofre com o id do usuário e nunca volta ao navegador.
// Listar, buscar e a IA não alteram a caixa (somente leitura). Abrir uma mensagem marca como lida; responder marca como lida e respondida.
// Responder: a pessoa escreve e envia pela própria conta (SMTP, porta 465); a cópia vai para Enviados.
import { createClient } from "npm:@supabase/supabase-js@2";
import { canUse, NOT_ALLOWED } from "../_shared/access.ts";
import { ImapFlow } from "npm:imapflow@1";
import PostalMime from "npm:postal-mime@2";
import nodemailer from "npm:nodemailer@6";
import MailComposer from "npm:nodemailer@6/lib/mail-composer/index.js";
import { Buffer } from "node:buffer";
import { AIError } from "../_shared/ai.ts";
import { draft, htmlToText, type MailText, triage } from "../_shared/mail-ai.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const str = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
class UserError extends Error {}

// Padrão da Locaweb; dá para trocar na tela se o e-mail for de outro provedor.
const DEFAULT = { host: "email-ssl.com.br", port: 993, tls: true };
const PAGE = 30;
type Cfg = { host: string; port: number; tls: boolean; user: string };

const cfgKey = (uid: string) => `mail:${uid}`;
const pwKey = (uid: string) => `mail_password_${uid}`;

async function getCfg(uid: string): Promise<Cfg | null> {
  const { data } = await admin.from("settings").select("value").eq("key", cfgKey(uid)).maybeSingle();
  const v = data?.value as Cfg | undefined;
  return v?.user ? v : null;
}
async function getPw(uid: string): Promise<string | null> {
  const { data } = await admin.rpc("secret_get", { p_name: pwKey(uid) });
  return (data as string | null) ?? null;
}

async function withImap<T>(cfg: Cfg, pass: string, fn: (c: ImapFlow) => Promise<T>): Promise<T> {
  const client = new ImapFlow({
    host: cfg.host, port: cfg.port, secure: cfg.tls, auth: { user: cfg.user, pass },
    logger: false, socketTimeout: 25000, greetingTimeout: 10000, connectionTimeout: 10000,
  });
  try {
    await client.connect();
  } catch (e) {
    const m = (e as { authenticationFailed?: boolean; message?: string });
    throw new UserError(m.authenticationFailed || /auth|login|credential/i.test(m.message ?? "")
      ? "O servidor recusou o e-mail ou a senha. Confira e tente de novo."
      : `Não consegui conectar ao servidor de e-mail (${m.message ?? "erro"}).`);
  }
  try { return await fn(client); }
  finally { await client.logout().catch(() => {}); }
}

const addr = (a?: { name?: string; address?: string }[]) =>
  (a ?? []).map((x) => (x.name ? `${x.name} <${x.address ?? ""}>` : x.address ?? "")).join(", ");

async function list(c: ImapFlow, page: number, q: string, owner: string, account: string) {
  const box = await c.mailboxOpen("INBOX", { readOnly: true });
  const total = box.exists ?? 0;
  let seqs: number[];
  if (q) {
    const found = await c.search({ or: [{ subject: q }, { from: q }, { body: q }] }) || [];
    seqs = (Array.isArray(found) ? found : []).sort((a, b) => b - a).slice(page * PAGE, page * PAGE + PAGE);
  } else {
    const hi = total - page * PAGE, lo = Math.max(1, hi - PAGE + 1);
    seqs = [];
    for (let i = hi; i >= lo; i--) seqs.push(i);
  }
  const items: { uid: number; [k: string]: unknown }[] = [];
  if (seqs.length) {
    for await (const m of c.fetch(seqs.join(","), { uid: true, envelope: true, flags: true, internalDate: true, size: true })) {
      items.push({
        uid: m.uid,
        from: addr(m.envelope?.from),
        subject: m.envelope?.subject || "(sem assunto)",
        date: m.envelope?.date ?? m.internalDate ?? null,
        unread: !m.flags?.has("\\Seen"),
        answered: !!m.flags?.has("\\Answered"),
      });
    }
  }
  items.sort((a, b) => b.uid - a.uid);
  const saved = await savedTriage(owner, account, String(box.uidValidity), items.map((i) => i.uid));
  for (const i of items) {
    const t = saved.get(i.uid);
    if (t) Object.assign(i, { priority: t.priority, summary: t.summary, suggested: !!t.draft });
  }
  const more = q ? false : total - (page + 1) * PAGE > 0;
  const status = await c.status("INBOX", { unseen: true }).catch(() => ({ unseen: undefined }));
  return { items, total, unseen: status.unseen ?? null, more };
}

const BATCH = 15; // e-mails por chamada de IA
type Saved = { priority: string; summary: string; draft: string | null };

// Prioridades já guardadas. Se a consulta falhar, a caixa abre do mesmo jeito, só sem as etiquetas.
async function savedTriage(owner: string, account: string, validity: string, uids: number[]) {
  if (!uids.length) return new Map<number, Saved>();
  const { data, error } = await admin.from("mail_triage").select("uid, priority, summary, draft")
    .eq("user_id", owner).eq("account", account).eq("uidvalidity", validity).in("uid", uids);
  if (error) console.error("triage", error);
  return new Map<number, Saved>((data ?? []).map((r) => [Number(r.uid), { priority: r.priority, summary: r.summary, draft: r.draft }]));
}

// Texto das mensagens para a IA. Baixa só o começo de cada uma, para não trazer anexos.
async function texts(c: ImapFlow, uids: number[], maxLength: number): Promise<MailText[]> {
  const out: MailText[] = [];
  for await (const m of c.fetch(uids.join(","), { uid: true, envelope: true, source: { start: 0, maxLength } }, { uid: true })) {
    if (!m.source) continue;
    const p = await PostalMime.parse(m.source);
    out.push({
      uid: m.uid,
      from: addr(m.envelope?.from),
      subject: m.envelope?.subject || "(sem assunto)",
      date: m.envelope?.date ? new Date(m.envelope.date).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "",
      text: p.text?.trim() || htmlToText(p.html ?? ""),
    });
  }
  return out;
}

// Lê com a IA só o que ainda não tem prioridade guardada.
async function organize(owner: string, cfg: Cfg, pass: string, uids: number[]) {
  const { validity, done, mails } = await withImap(cfg, pass, async (c) => {
    const box = await c.mailboxOpen("INBOX", { readOnly: true });
    const validity = String(box.uidValidity);
    const done = await savedTriage(owner, cfg.user, validity, uids);
    const todo = uids.filter((u) => !done.has(u));
    return { validity, done, mails: todo.length ? await texts(c, todo, 60000) : [] };
  });
  const fresh = await classify(owner, cfg.user, validity, mails);
  return { items: [...[...done].map(([uid, t]) => ({ uid, priority: t.priority, summary: t.summary, suggested: !!t.draft })), ...fresh] };
}

async function classify(owner: string, account: string, validity: string, mails: MailText[]) {
  const fresh = await triage(admin, owner, mails);
  if (fresh.length) {
    const { error } = await admin.from("mail_triage").upsert(fresh.map((t) => ({ user_id: owner, account, uidvalidity: validity, ...t })));
    if (error) console.error("triage", error);
  }
  return fresh;
}

// Varredura: e-mails não lidos e não respondidos dos últimos dias. Os limites seguram o gasto e o tempo de cada rodada;
// o que passar deles fica para a próxima.
const SCAN_DAYS = 3, SCAN_MAX = 30, DRAFT_MAX = 10;
const NO_REPLY = /(no|not|nao|não)[-_.]?(reply|responda|responder)|mailer-daemon|postmaster/i;
type ScanResult = { novos: number; urgente: number; normal: number; espera: number; respostas: number; faltam: number; erro?: string };

async function scan(owner: string, cfg: Cfg, pass: string, drafts: boolean): Promise<ScanResult> {
  const { validity, saved, fresh, waiting, left } = await withImap(cfg, pass, async (c) => {
    const box = await c.mailboxOpen("INBOX", { readOnly: true });
    const validity = String(box.uidValidity);
    const found = await c.search({ seen: false, answered: false, since: new Date(Date.now() - SCAN_DAYS * 86400000) }, { uid: true }) || [];
    const uids = (Array.isArray(found) ? found : []).sort((a, b) => b - a).slice(0, 200);
    const saved = await savedTriage(owner, cfg.user, validity, uids);
    const todo = uids.filter((u) => !saved.has(u));
    // Já classificados em outra rodada, mas ainda sem resposta sugerida.
    const late = drafts ? uids.filter((u) => saved.has(u) && saved.get(u)!.priority !== "espera" && !saved.get(u)!.draft).slice(0, DRAFT_MAX) : [];
    const now = todo.slice(0, SCAN_MAX);
    const all = now.length || late.length ? await texts(c, [...now, ...late], 100000) : [];
    return { validity, saved, left: todo.length - now.length, fresh: all.filter((m) => !saved.has(m.uid)), waiting: all.filter((m) => saved.has(m.uid)) };
  });
  const batches: MailText[][] = [];
  for (let i = 0; i < fresh.length; i += BATCH) batches.push(fresh.slice(i, i + BATCH));
  const got = (await Promise.all(batches.map((b) => classify(owner, cfg.user, validity, b)))).flat();
  const prio = new Map<number, string>([...[...saved].map(([u, t]) => [u, t.priority] as const), ...got.map((t) => [t.uid, t.priority] as const)]);
  const count = (p: string) => got.filter((t) => t.priority === p).length;
  const result: ScanResult = { novos: got.length, urgente: count("urgente"), normal: count("normal"), espera: count("espera"), respostas: 0, faltam: left + fresh.length - got.length };
  if (!drafts) return result;

  // Urgentes primeiro, três de cada vez. Um erro (ex.: saldo) para a fila, sem perder o que já foi feito.
  const queue = [...fresh, ...waiting]
    .filter((m) => ["urgente", "normal"].includes(prio.get(m.uid) ?? "") && !NO_REPLY.test(m.from))
    .sort((a, b) => Number(prio.get(b.uid) === "urgente") - Number(prio.get(a.uid) === "urgente") || b.uid - a.uid);
  result.faltam += Math.max(0, queue.length - DRAFT_MAX);
  queue.length = Math.min(queue.length, DRAFT_MAX);
  await Promise.all([1, 2, 3].map(async () => {
    for (let m = queue.shift(); m && !result.erro; m = queue.shift()) {
      try {
        const text = await draft(admin, owner, m, "");
        const { error } = await admin.from("mail_triage").update({ draft: text })
          .eq("user_id", owner).eq("account", cfg.user).eq("uidvalidity", validity).eq("uid", m.uid);
        if (error) throw error;
        result.respostas++;
      } catch (e) {
        console.error("draft", e);
        result.erro = e instanceof AIError ? e.message : "Não consegui escrever uma das respostas.";
      }
    }
  }));
  return result;
}

// Roda a varredura com trava por pessoa e guarda o resultado, para a tela mostrar o que houve mesmo quando foi no automático.
async function runScan(owner: string, cfg: Cfg, pass: string): Promise<ScanResult> {
  await admin.from("mail_schedule").upsert({ user_id: owner }, { onConflict: "user_id", ignoreDuplicates: true });
  const { data, error } = await admin.from("mail_schedule").update({ running_at: new Date().toISOString() })
    .eq("user_id", owner).or(`running_at.is.null,running_at.lt.${new Date(Date.now() - 5 * 60000).toISOString()}`).select("drafts");
  if (error) throw error;
  if (!data?.length) throw new UserError("Já há uma varredura em andamento. Aguarde um pouco e clique em Atualizar.");
  let last: Partial<ScanResult> = { erro: "A varredura foi interrompida." };
  try {
    const r = await scan(owner, cfg, pass, data[0].drafts);
    last = r;
    return r;
  } catch (e) {
    last = { erro: e instanceof UserError || e instanceof AIError ? e.message : "Erro inesperado na varredura." };
    throw e;
  } finally {
    await admin.from("mail_schedule").update({ running_at: null, last_run_at: new Date().toISOString(), last_result: last }).eq("user_id", owner);
  }
}

// Chamada do agendador do banco: confere a senha do cofre e responde logo; a varredura segue em segundo plano.
async function fromCron(given: string, owner: unknown) {
  const { data: secret } = await admin.rpc("secret_get", { p_name: "mail_cron_secret" });
  if (!secret || given !== secret || typeof owner !== "string") return json({ error: "Não autorizado." }, 401);
  const { data: profile } = await admin.from("profiles").select("active, role, agents").eq("id", owner).maybeSingle();
  const cfg = profile?.active && canUse(profile, "email") ? await getCfg(owner) : null, pass = cfg ? await getPw(owner) : null;
  if (!cfg || !pass) return json({ skipped: true });
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime.waitUntil(runScan(owner, cfg, pass).catch((e) => console.error("cron", e)));
  return json({ started: true }, 202);
}

async function getSchedule(owner: string) {
  const { data } = await admin.from("mail_schedule").select("enabled, times, drafts, last_run_at, last_result").eq("user_id", owner).maybeSingle();
  return data ?? { enabled: false, times: [], drafts: true, last_run_at: null, last_result: null };
}

async function read(c: ImapFlow, uid: number, owner: string, account: string) {
  const box = await c.mailboxOpen("INBOX");
  const m = await c.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
  if (!m || !m.source) throw new UserError("Mensagem não encontrada. Ela pode ter sido apagada ou movida.");
  // A pessoa abriu: conta como lida, aqui e no webmail. Se falhar, a mensagem abre do mesmo jeito.
  const seen = await c.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true }).catch((e) => { console.error("seen", e); return false; });
  const p = await PostalMime.parse(m.source);
  const saved = (await savedTriage(owner, account, String(box.uidValidity), [uid])).get(uid);
  const html = p.html && p.html.length < 400000 ? p.html : null;
  return {
    uid,
    seen,
    subject: p.subject || "(sem assunto)",
    from: p.from ? (p.from.name ? `${p.from.name} <${p.from.address ?? ""}>` : p.from.address ?? "") : "",
    to: addr(p.to as { name?: string; address?: string }[]),
    cc: addr(p.cc as { name?: string; address?: string }[]),
    date: p.date ?? null,
    text: (p.text ?? "").slice(0, 100000),
    html,
    draft: saved?.draft ?? null,
    attachments: (p.attachments ?? []).map((a) => ({ name: a.filename ?? "anexo", type: a.mimeType })),
  };
}

type Addr = { name?: string; address?: string };
const escH = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

// Resposta escrita pela pessoa: monta a mensagem, envia pelo SMTP e guarda a cópia em Enviados.
async function reply(cfg: Cfg, pass: string, uid: number, text: string, all: boolean) {
  const orig = await withImap(cfg, pass, async (c) => {
    await c.mailboxOpen("INBOX", { readOnly: true });
    const m = await c.fetchOne(String(uid), { source: true }, { uid: true });
    if (!m || !m.source) throw new UserError("Mensagem não encontrada. Ela pode ter sido apagada ou movida.");
    return await PostalMime.parse(m.source);
  });
  const me = cfg.user.toLowerCase();
  const list = (a?: Addr[]) => (a ?? []).filter((x) => x.address && x.address.toLowerCase() !== me);
  const rt = (orig.replyTo as Addr[] | undefined)?.length ? orig.replyTo as Addr[] : orig.from ? [orig.from as Addr] : [];
  const to = list(rt);
  if (!to.length) throw new UserError("Não encontrei o endereço para responder nesta mensagem.");
  const seen = new Set(to.map((x) => x.address!.toLowerCase()));
  const cc = all ? list([...(orig.to as Addr[] ?? []), ...(orig.cc as Addr[] ?? [])]).filter((x) => !seen.has(x.address!.toLowerCase()) && (seen.add(x.address!.toLowerCase()), true)) : [];
  const subj = orig.subject || "";
  const subject = /^\s*(re|res)\s*:/i.test(subj) ? subj : `Re: ${subj}`;
  const fromTxt = orig.from ? (orig.from.name ? `${orig.from.name} <${orig.from.address ?? ""}>` : orig.from.address ?? "") : "";
  const quoteHead = `Em ${orig.date ? new Date(orig.date).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : ""}, ${fromTxt} escreveu:`;
  const origText = (orig.text ?? "").slice(0, 50000);
  const refs = [orig.references, orig.messageId].filter(Boolean).join(" ").trim();
  const fmt = (a: Addr[]) => a.map((x) => (x.name ? { name: x.name, address: x.address! } : x.address!));
  const mail = {
    from: cfg.user,
    to: fmt(to), cc: cc.length ? fmt(cc) : undefined,
    subject,
    inReplyTo: orig.messageId || undefined,
    references: refs || undefined,
    text: `${text}\n\n${quoteHead}\n${origText.split("\n").map((l) => "> " + l).join("\n")}`,
    html: `<div style="white-space:pre-wrap">${escH(text)}</div><br><div>${escH(quoteHead)}</div>` +
      `<blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${orig.html && orig.html.length < 400000 ? orig.html : `<div style="white-space:pre-wrap">${escH(origText)}</div>`}</blockquote>`,
  };
  const raw: Buffer = await new Promise((ok, no) => new MailComposer(mail).compile().build((e: Error | null, b: Buffer) => (e ? no(e) : ok(b))));
  const smtp = nodemailer.createTransport({ host: cfg.host, port: 465, secure: true, auth: { user: cfg.user, pass },
    connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 30000 });
  try {
    await smtp.sendMail({ envelope: { from: cfg.user, to: [...to, ...cc].map((x) => x.address!) }, raw });
  } catch (e) {
    const m = (e as { code?: string; responseCode?: number; message?: string });
    console.error("smtp", m.code, m.responseCode, m.message);
    throw new UserError(m.code === "EAUTH" ? "O servidor de envio recusou o e-mail ou a senha." : `Não consegui enviar a resposta (${m.message ?? "erro no servidor de envio"}).`);
  }
  // Cópia em Enviados e marca a original como respondida. Se falhar, o envio já aconteceu.
  let saved = false;
  await withImap(cfg, pass, async (c) => {
    try {
      const boxes = await c.list();
      const sent = boxes.find((b) => b.specialUse === "\\Sent") ?? boxes.find((b) => /(^|[./])(sent|enviad)/i.test(b.path));
      if (sent) { await c.append(sent.path, raw, ["\\Seen"]); saved = true; }
    } catch (e) { console.error("append", e); }
    try {
      await c.mailboxOpen("INBOX");
      await c.messageFlagsAdd(String(uid), ["\\Seen", "\\Answered"], { uid: true });
    } catch (e) { console.error("flag", e); }
  }).catch((e) => console.error("pos-envio", e));
  return { ok: true, to: to.map((x) => x.address), cc: cc.map((x) => x.address), saved };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const cron = req.headers.get("x-cron-secret");
  if (cron) return await fromCron(cron, (await req.json().catch(() => ({}))).user_id);

  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth?.user) return json({ error: "Faça login." }, 401);
  const uid = auth.user.id;
  const { data: profile } = await admin.from("profiles").select("active, role, agents").eq("id", uid).maybeSingle();
  if (profile && !profile.active) return json({ error: "Seu acesso está desativado." }, 403);
  if (!canUse(profile, "email")) return json({ error: NOT_ALLOWED }, 403);

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  try {
    switch (body.action) {
      case "status": {
        const cfg = await getCfg(uid);
        return json({ connected: !!cfg, user: cfg?.user ?? null, host: cfg?.host ?? null, suggest: auth.user.email ?? "", defaults: DEFAULT });
      }
      case "connect": {
        const user = str(body.user, 200).toLowerCase();
        if (!/^\S+@\S+\.\S+$/.test(user)) throw new UserError("Digite o e-mail completo.");
        const old = await getCfg(uid);
        const pass = str(body.password, 300) || (old?.user === user ? await getPw(uid) : null);
        if (!pass) throw new UserError("Digite a senha do e-mail.");
        const port = Number(body.port) || DEFAULT.port;
        const cfg: Cfg = { host: str(body.host, 200) || DEFAULT.host, port, tls: port !== 143, user };
        const info = await withImap(cfg, pass, async (c) => await c.status("INBOX", { messages: true, unseen: true }));
        const { error } = await admin.rpc("secret_set", { p_name: pwKey(uid), p_value: pass });
        if (error) throw error;
        await admin.from("settings").upsert({ key: cfgKey(uid), value: cfg, updated_at: new Date().toISOString() });
        return json({ ok: true, user, messages: info.messages ?? 0, unseen: info.unseen ?? 0 });
      }
      case "unseen": {
        // Só o número de não lidas da caixa de entrada, para o selo no agente Email.
        const cfg = await getCfg(uid), pass = cfg ? await getPw(uid) : null;
        if (!cfg || !pass) return json({ connected: false, unseen: 0 });
        const st = await withImap(cfg, pass, (c) => c.status("INBOX", { unseen: true }));
        return json({ connected: true, unseen: st.unseen ?? 0 });
      }
      case "reply": {
        const cfg = await getCfg(uid), pass = await getPw(uid);
        if (!cfg || !pass) throw new UserError("Conecte o seu e-mail primeiro.");
        const n = Number(body.uid), text = str(body.text, 20000);
        if (!Number.isInteger(n) || n < 1) throw new UserError("Mensagem inválida.");
        if (!text) throw new UserError("Escreva a resposta.");
        const sent = await reply(cfg, pass, n, text, body.all === true);
        await admin.from("mail_triage").update({ draft: null }).eq("user_id", uid).eq("account", cfg.user).eq("uid", n);
        return json(sent);
      }
      case "schedule.get":
        return json(await getSchedule(uid));
      case "schedule.save": {
        const times = [...new Set(Array.isArray(body.times) ? body.times.map((t) => str(t, 5)) : [])].sort();
        if (times.some((t) => !/^([01]\d|2[0-3]):[0-5][05]$/.test(t))) throw new UserError("Use horários de 5 em 5 minutos, como 08:00 ou 14:35.");
        if (times.length > 6) throw new UserError("Escolha no máximo 6 horários por dia.");
        if (body.enabled === true && !times.length) throw new UserError("Adicione pelo menos um horário.");
        // last_slot = agora: um horário que acabou de passar só vale a partir do próximo dia.
        const { error } = await admin.from("mail_schedule").upsert({ user_id: uid, enabled: body.enabled === true, times, drafts: body.drafts !== false, last_slot: new Date().toISOString() });
        if (error) throw error;
        return json(await getSchedule(uid));
      }
      case "scan": {
        const cfg = await getCfg(uid), pass = await getPw(uid);
        if (!cfg || !pass) throw new UserError("Conecte o seu e-mail primeiro.");
        return json(await runScan(uid, cfg, pass));
      }
      case "triage": {
        const cfg = await getCfg(uid), pass = await getPw(uid);
        if (!cfg || !pass) throw new UserError("Conecte o seu e-mail primeiro.");
        const uids = [...new Set(Array.isArray(body.uids) ? body.uids.map(Number) : [])].filter((n) => Number.isInteger(n) && n > 0).slice(0, BATCH);
        if (!uids.length) throw new UserError("Nenhuma mensagem para organizar.");
        return json(await organize(uid, cfg, pass, uids));
      }
      case "draft": {
        // Só escreve o texto para a pessoa revisar; o envio continua sendo a ação "reply".
        const cfg = await getCfg(uid), pass = await getPw(uid);
        if (!cfg || !pass) throw new UserError("Conecte o seu e-mail primeiro.");
        const n = Number(body.uid);
        if (!Number.isInteger(n) || n < 1) throw new UserError("Mensagem inválida.");
        const [mail] = await withImap(cfg, pass, async (c) => {
          await c.mailboxOpen("INBOX", { readOnly: true });
          return await texts(c, [n], 300000);
        });
        if (!mail) throw new UserError("Mensagem não encontrada. Ela pode ter sido apagada ou movida.");
        return json({ text: await draft(admin, uid, mail, str(body.notes, 4000)) });
      }
      case "disconnect": {
        await admin.rpc("secret_delete", { p_name: pwKey(uid) });
        await admin.from("settings").delete().eq("key", cfgKey(uid));
        await admin.from("mail_triage").delete().eq("user_id", uid);
        await admin.from("mail_schedule").delete().eq("user_id", uid);
        return json({ ok: true });
      }
      case "list":
      case "read": {
        const cfg = await getCfg(uid), pass = await getPw(uid);
        if (!cfg || !pass) throw new UserError("Conecte o seu e-mail primeiro.");
        if (body.action === "read") {
          const n = Number(body.uid);
          if (!Number.isInteger(n) || n < 1) throw new UserError("Mensagem inválida.");
          return json(await withImap(cfg, pass, (c) => read(c, n, uid, cfg.user)));
        }
        const page = Math.max(0, Math.min(200, Number(body.page) || 0));
        return json(await withImap(cfg, pass, (c) => list(c, page, str(body.q, 100), uid, cfg.user)));
      }
      default:
        return json({ error: "Ação desconhecida." }, 400);
    }
  } catch (e) {
    if (e instanceof UserError || e instanceof AIError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Erro inesperado ao consultar o e-mail." }, 500);
  }
});
