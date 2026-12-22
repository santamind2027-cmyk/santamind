// ==UserScript==
// @name         Santa Mind – Garantias de reservas do TOTVS
// @namespace    https://github.com/santamind2027-cmyk/santamind
// @version      1.1.0
// @description  Envia ao Santa Mind os relatórios "Controle de Garantias de Reservas Previstas" e "Receita de Hospedagem no Período (Analítico)" do TOTVS PMS (próximos 30 dias, a cada hora).
// @match        https://gestaopms.totvshospitalidade.com/*
// @run-at       document-start
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @connect      ebs.totvshospitalidade.com
// @connect      metabase.totvshospitalidade.com
// @connect      zrolohiliupyiuywtelz.supabase.co
// ==/UserScript==

(function () {
  "use strict";

  // ============ CONFIGURAÇÃO ============
  const DAYS = [30, 15, 7]; // dias à frente; usa um período menor se o relatório passar do limite de linhas
  const EVERY_MIN = 60; // de quanto em quanto tempo atualiza
  const HOURS = [7, 23]; // só atualiza sozinho entre estes horários
  const FILTERS_URL = "https://ebs.totvshospitalidade.com/report/api/FiltersReport";
  const REPORT_URL = "https://ebs.totvshospitalidade.com/report/MetabaseReport";
  const METABASE = "https://metabase.totvshospitalidade.com";
  const SAVE_URL = "https://zrolohiliupyiuywtelz.supabase.co/rest/v1/rpc";
  const PUBLIC_KEY = "sb_publishable_gUtrDLAOKSfR2fDl9AmXvg_2i8sgB-h"; // chave pública do hub (a mesma que o site usa)
  const ROW_LIMIT = 2000; // o servidor de relatórios corta a tabela neste número de linhas
  // =====================================

  const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const JWT_RE = /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g;

  // ---------- 1) Login do PMS: fica só na memória desta aba ----------
  let authorization = null;
  const remember = (url, name, value) => {
    try {
      const host = new URL(String(url), page.location.href).hostname;
      if (/^authorization$/i.test(name) && value && /(^|\.)totvshospitalidade\.com$/i.test(host)) authorization = value;
    } catch (e) {}
  };
  const XHR = page.XMLHttpRequest.prototype;
  const { open: xhrOpen, setRequestHeader: xhrSet } = XHR;
  XHR.open = function (method, url) {
    this.__smgUrl = url;
    return xhrOpen.apply(this, arguments);
  };
  XHR.setRequestHeader = function (k, v) {
    remember(this.__smgUrl, k, v);
    return xhrSet.apply(this, arguments);
  };

  // ---------- 2) Busca o relatório ----------
  const request = (what, opts) =>
    new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        timeout: 120000,
        ...opts,
        onload: (r) => (r.status >= 200 && r.status < 300 ? resolve(r) : reject(Object.assign(new Error(`${what} respondeu ${r.status}`), { status: r.status, body: r.responseText }))),
        onerror: () => reject(new Error(`sem conexão com ${what}`)),
        ontimeout: () => reject(new Error(`${what} demorou demais`)),
      });
    });

  const claims = (token) => {
    try {
      return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    } catch (e) {
      return {};
    }
  };

  const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  const fetchTable = async (reportId, start, end) => {
    // a) login novo deste relatório, como o PMS faz
    const r1 = await request("o TOTVS", { method: "GET", url: `${FILTERS_URL}/${reportId}?culture=pt-BR`, headers: { Accept: "application/json", Authorization: authorization } });
    const login = ((r1.responseText || "").match(JWT_RE) || [])[0];
    if (!login) throw new Error("o TOTVS não liberou o relatório");
    // b) a página do relatório traz o login da tabela, já com o período escolhido
    const query = new URLSearchParams({ auth: login, StartDate: start, EndDate: end });
    const r2 = await request("o relatório", { method: "GET", url: `${REPORT_URL}?${query}` });
    const token = (`${r2.finalUrl || ""} ${r2.responseText || ""}`.match(JWT_RE) || []).find((t) => claims(t).resource);
    if (!token) throw new Error("não achei a tabela do relatório (o TOTVS pode ter mudado a tela)");
    // c) os dados da tabela
    const r3 = await request("a tabela do relatório", { method: "GET", url: `${METABASE}/api/embed/card/${token}/query`, headers: { Accept: "application/json" } });
    const data = JSON.parse(r3.responseText);
    if (data.error || !data.data || !Array.isArray(data.data.rows) || !Array.isArray(data.data.cols)) throw new Error("o relatório não gerou a tabela");
    return data.data;
  };

  // ---------- 3) Converte as linhas ----------
  const plain = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z ]/g, "").trim();
  const text = (v) => (v == null || /^-*$/.test(String(v).trim()) ? null : String(v).trim());
  const date = (v) => {
    const s = text(v);
    if (!s) return null;
    const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (br) return `${br[3]}-${br[2]}-${br[1]}`;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    throw new Error("uma data do relatório veio em formato novo");
  };
  // A tabela traz número puro. Texto como "2.410" seria ambíguo, então para em vez de gravar um valor errado.
  const number = (v) => {
    if (v == null || typeof v === "number") return v ?? null;
    if (/^-?\d+(\.\d{1,2})?$/.test(v)) return Number(v);
    throw new Error("um valor do relatório veio em formato novo");
  };
  // Só as colunas que o hub usa saem do PMS
  const REPORTS = [
    {
      name: "Garantias", // Controle de Garantias de Reservas Previstas
      id: "26bffe47-fb3d-4311-a79f-2f4972b2e87c",
      save: "pms_save_guarantees",
      unit: "lançamentos de garantia",
      columns: {
        reservation: [/^n[o ]* ?reserva$/, text],
        status: [/^status rsv$/, text],
        uh: [/^uh$/, text],
        date_in: [/^data in$/, date],
        date_out: [/^data out$/, date],
        guarantee_type: [/^tipo garantia$/, text],
        guaranteed: [/^garantida$/, text],
        guarantee_value: [/^valor garantia$/, number],
        deadline: [/^deadline$/, text],
        payment_type: [/^tipo pagamento$/, text],
        amount: [/^valor lancado$/, number],
        paid_on: [/^data$/, date],
        account: [/^conta$/, text],
      },
    },
    {
      name: "Receita", // Receita de Hospedagem no Período (Analítico)
      id: "4c039a07-efb5-4208-8717-10deb9f35ac5",
      save: "pms_save_revenue",
      unit: "linhas de receita",
      columns: {
        reservation: [/^reserva$/, text],
        status: [/^statusrsvcompl$/, text],
        uh: [/^uh$/, text],
        guest: [/^hospede$/, text],
        date_in: [/^datachegada$/, date],
        date_out: [/^datapartida$/, date],
        nights: [/^totalpernoites$/, number],
        total_expected: [/^totalprev$/, number],
        total_actual: [/^totalreal$/, number],
        lodging_total: [/^receitahosptotal$/, number],
      },
    },
  ];
  const toRows = (columns, { cols, rows }) => {
    const names = cols.map((c) => plain(c.display_name || c.name));
    const picks = Object.entries(columns).map(([key, [re, convert]]) => {
      const i = names.findIndex((n) => re.test(n));
      if (i < 0) throw new Error(`o relatório mudou: falta a coluna ${key}`);
      return [key, i, convert];
    });
    return rows.map((r) => Object.fromEntries(picks.map(([key, i, convert]) => [key, convert(r[i])]))).filter((r) => r.reservation);
  };

  // ---------- 4) Envia ao Santa Mind ----------
  const save = async (fn, key, start, end, rows) => {
    try {
      await request("o Santa Mind", {
        method: "POST",
        url: `${SAVE_URL}/${fn}`,
        headers: { "Content-Type": "application/json", apikey: PUBLIC_KEY },
        data: JSON.stringify({ p_key: key, p_start: start, p_end: end, p_rows: rows }),
      });
    } catch (e) {
      if (/Chave inválida/.test(e.body || "")) throw new Error("a chave não vale mais. Gere outra na tela Pagamentos do hub");
      throw e;
    }
  };

  const ymdBr = (s) => s.split("-").reverse().join("/");
  const syncReport = async (report, key, today) => {
    const start = ymd(today);
    let end, table;
    for (const days of DAYS) {
      end = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, 12));
      table = await fetchTable(report.id, start, end);
      if (table.rows.length < ROW_LIMIT) break;
    }
    if (table.rows.length >= ROW_LIMIT) throw new Error("o relatório passou do limite de linhas");
    const rows = toRows(report.columns, table);
    await save(report.save, key, start, end, rows);
    return `${rows.length} ${report.unit}, até ${ymdBr(end)}`;
  };

  let running = false;
  const run = async (force = false) => {
    const key = GM_getValue("syncKey", "");
    if (running) return;
    if (!key) return show("Falta a chave. Gere na tela Pagamentos do hub e cole aqui.", "wait");
    const last = GM_getValue("lastSync", null);
    const hour = new Date().getHours();
    if (!force) {
      if (last) show(last.text, "ok");
      if (hour < HOURS[0] || hour >= HOURS[1]) return;
      // vale para todas as abas do PMS abertas neste navegador
      if (Date.now() - GM_getValue("lastTry", 0) < (last && last.at >= GM_getValue("lastTry", 0) ? EVERY_MIN : 10) * 60000) return;
    }
    if (!authorization) return show("Aguardando o login do PMS…", "wait");
    running = true;
    GM_setValue("lastTry", Date.now());
    show("Atualizando os relatórios…", "wait");
    try {
      const today = new Date();
      const done = [], failed = [];
      // Um relatório com problema não impede o outro de atualizar
      for (const report of REPORTS) {
        try {
          done.push(await syncReport(report, key, today));
        } catch (e) {
          console.warn(`[Santa Mind ${report.name}]`, e.message);
          failed.push(`${report.name}: ${e.message}`);
        }
      }
      const when = today.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      const text = done.length ? `Atualizado em ${when}: ${done.join("; ")}.` : "";
      if (failed.length) return show(`Não deu certo em ${failed.join("; ")}. ${text}`.trim(), "error");
      GM_setValue("lastSync", { at: Date.now(), text });
      show(text, "ok");
    } finally {
      running = false;
    }
  };

  // ---------- 5) Aviso no canto esquerdo (o da Recreação fica no direito) ----------
  const COLORS = { ok: "#61A11F", wait: "#F08416", error: "#AC3341" };
  let ui = null;
  const show = (message, state) => {
    if (!ui) return;
    ui.status.textContent = message;
    ui.dot.style.background = COLORS[state];
    ui.toggle.title = message;
  };
  const build = () => {
    const el = (tag, css, content) => {
      const n = document.createElement(tag);
      n.style.cssText = css;
      if (content) n.textContent = content;
      return n;
    };
    const buttonCss = "padding:7px 12px;border:0;border-radius:8px;font:600 13px system-ui,sans-serif;cursor:pointer;";
    const root = el("div", "position:fixed;left:70px;bottom:12px;z-index:2147483647;font:13px/1.4 system-ui,sans-serif");
    const panel = el("div", "display:none;box-sizing:border-box;width:300px;padding:14px;margin-bottom:8px;border-radius:12px;background:#00142F;color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.35)");
    const status = el("div", "margin-bottom:10px;overflow-wrap:anywhere");
    const label = el("label", "display:block;margin-bottom:10px;font-weight:600", "Chave do Santa Mind");
    const input = el("input", "box-sizing:border-box;display:block;width:100%;margin-top:4px;padding:7px;border:0;border-radius:8px;background:#fff;color:#111;font:13px system-ui,sans-serif");
    input.type = "password";
    input.autocomplete = "off";
    input.placeholder = GM_getValue("syncKey", "") ? "Já cadastrada" : "Cole a chave aqui";
    label.append(input);
    const sync = el("button", buttonCss + "background:#BEE123;color:#00142F", "Atualizar agora");
    const toggle = el("button", buttonCss + "display:flex;align-items:center;gap:8px;background:#00142F;color:#fff");
    const dot = el("span", `width:10px;height:10px;border-radius:50%;background:${COLORS.wait}`);
    toggle.append(dot, "Santa Mind");
    toggle.addEventListener("click", () => (panel.style.display = panel.style.display === "none" ? "block" : "none"));
    sync.addEventListener("click", () => {
      const key = input.value.trim();
      if (key) {
        GM_setValue("syncKey", key);
        input.value = "";
        input.placeholder = "Já cadastrada";
      }
      run(true);
    });
    panel.append(status, label, sync);
    root.append(panel, toggle);
    document.body.appendChild(root);
    ui = { status, dot, toggle };
    show("Aguardando o PMS carregar…", "wait");
    setTimeout(() => run(), 15000); // espera o PMS fazer as primeiras chamadas
    setInterval(() => run(), 5 * 60000); // confere se já está na hora
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build);
  else build();
})();
