// Função "mail": a caixa de e-mail de cada pessoa da equipe, direto pelo IMAP (sem IA, não gasta crédito).
// Cada usuário conecta o próprio e-mail; a senha vai para o cofre com o id do usuário e nunca volta ao navegador.
// Ler não altera nada: a caixa é aberta em modo somente leitura, então nada é apagado nem marcado como lido.
// Responder: a pessoa escreve e envia pela própria conta (SMTP, porta 465); a cópia vai para Enviados.
import { createClient } from "npm:@supabase/supabase-js@2";
import { ImapFlow } from "npm:imapflow@1";
import PostalMime from "npm:postal-mime@2";
import nodemailer from "npm:nodemailer@6";
import MailComposer from "npm:nodemailer@6/lib/mail-composer/index.js";
import { Buffer } from "node:buffer";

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

async function list(c: ImapFlow, page: number, q: string) {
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
  const items: unknown[] = [];
  if (seqs.length) {
    for await (const m of c.fetch(seqs.join(","), { uid: true, envelope: true, flags: true, internalDate: true, size: true })) {
      items.push({
        uid: m.uid,
        from: addr(m.envelope?.from),
        subject: m.envelope?.subject || "(sem assunto)",
        date: m.envelope?.date ?? m.internalDate ?? null,
        unread: !m.flags?.has("\\Seen"),
      });
    }
  }
  items.sort((a, b) => ((b as { uid: number }).uid - (a as { uid: number }).uid));
  const more = q ? false : total - (page + 1) * PAGE > 0;
  const status = await c.status("INBOX", { unseen: true }).catch(() => ({ unseen: undefined }));
  return { items, total, unseen: status.unseen ?? null, more };
}

async function read(c: ImapFlow, uid: number) {
  await c.mailboxOpen("INBOX", { readOnly: true });
  const m = await c.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
  if (!m || !m.source) throw new UserError("Mensagem não encontrada. Ela pode ter sido apagada ou movida.");
  const p = await PostalMime.parse(m.source);
  const html = p.html && p.html.length < 400000 ? p.html : null;
  return {
    uid,
    subject: p.subject || "(sem assunto)",
    from: p.from ? (p.from.name ? `${p.from.name} <${p.from.address ?? ""}>` : p.from.address ?? "") : "",
    to: addr(p.to as { name?: string; address?: string }[]),
    cc: addr(p.cc as { name?: string; address?: string }[]),
    date: p.date ?? null,
    text: (p.text ?? "").slice(0, 100000),
    html,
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
      await c.messageFlagsAdd(String(uid), ["\\Answered"], { uid: true });
    } catch (e) { console.error("flag", e); }
  }).catch((e) => console.error("pos-envio", e));
  return { ok: true, to: to.map((x) => x.address), cc: cc.map((x) => x.address), saved };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth?.user) return json({ error: "Faça login." }, 401);
  const uid = auth.user.id;
  const { data: profile } = await admin.from("profiles").select("active").eq("id", uid).maybeSingle();
  if (profile && !profile.active) return json({ error: "Seu acesso está desativado." }, 403);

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
        return json(await reply(cfg, pass, n, text, body.all === true));
      }
      case "disconnect": {
        await admin.rpc("secret_delete", { p_name: pwKey(uid) });
        await admin.from("settings").delete().eq("key", cfgKey(uid));
        return json({ ok: true });
      }
      case "list":
      case "read": {
        const cfg = await getCfg(uid), pass = await getPw(uid);
        if (!cfg || !pass) throw new UserError("Conecte o seu e-mail primeiro.");
        if (body.action === "read") {
          const n = Number(body.uid);
          if (!Number.isInteger(n) || n < 1) throw new UserError("Mensagem inválida.");
          return json(await withImap(cfg, pass, (c) => read(c, n)));
        }
        const page = Math.max(0, Math.min(200, Number(body.page) || 0));
        return json(await withImap(cfg, pass, (c) => list(c, page, str(body.q, 100))));
      }
      default:
        return json({ error: "Ação desconhecida." }, 400);
    }
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Erro inesperado ao consultar o e-mail." }, 500);
  }
});
