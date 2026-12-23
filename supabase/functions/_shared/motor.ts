// Motor de reservas do hotel (Niara/Omnibees): consulta de quartos e tarifas à venda no site.
// Usa o mesmo acesso anônimo que o site dá a qualquer visitante. Só consulta: não cria carrinho nem reserva.
const SITE = "https://reservas.hfsbarbara.com.br";
const LOCATOR = "hotelfazendasantabarbara";
const HOTEL = "HOTEL_OMNI_7971";
const AUTH_URL = "https://niara-auth.niara.tech/prod/generateAccessToken";
const SEARCH_URL = `https://innerapi-paper.niara.tech/booking/otabuilder/${LOCATOR}/hotels/availability`;
const MAX_NIGHTS = 30;

export class MotorError extends Error {}

export type Stay = { from: string; to: string; adults: number; ages: number[] };
export type Room = {
  nome: string; descricao: string; unidades: number | null; tarifa: string;
  cartao: number | null; parcelas: number | null; pix: number | null;
  cancelaAte: string | null; naoReembolsavel: boolean;
};

const DAY = 86400000;
const time = (s: unknown) => {
  const t = typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN;
  // Recusa datas que não existem, como 31 de fevereiro
  return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === s ? t : NaN;
};
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

export function readStay(b: Record<string, unknown>): Stay {
  const a = time(b.from), z = time(b.to), adults = Number(b.adults);
  if (isNaN(a) || isNaN(z)) throw new MotorError("Escolha a chegada e a saída.");
  if (z <= a) throw new MotorError("A saída precisa ser depois da chegada.");
  if (String(b.from) < today()) throw new MotorError("A chegada não pode ser uma data passada.");
  if ((z - a) / DAY > MAX_NIGHTS) throw new MotorError(`Escolha no máximo ${MAX_NIGHTS} noites.`);
  if (!Number.isInteger(adults) || adults < 1 || adults > 10) throw new MotorError("Informe de 1 a 10 adultos.");
  const ages = Array.isArray(b.ages) ? b.ages : [];
  if (ages.length > 6 || ages.some((x) => !Number.isInteger(x) || x < 0 || x > 17)) throw new MotorError("Informe até 6 crianças, com idades de 0 a 17 anos.");
  return { from: String(b.from), to: String(b.to), adults, ages };
}

async function post(url: string, body: unknown, token?: string) {
  let r: Response;
  try {
    r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    console.error("motor", e);
    throw new MotorError("O motor de reservas não respondeu. Tente de novo em instantes.");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) {
    console.error("motor", r.status, JSON.stringify(data)?.slice(0, 500));
    throw new MotorError(`O motor de reservas recusou a consulta (erro ${r.status}).`);
  }
  return data;
}

// deno-lint-ignore no-explicit-any
function toRoom(r: any): Room {
  // deno-lint-ignore no-explicit-any
  const pay = (kind: string) => (r.paymentOptions ?? []).find((p: any) => p.enabled && String(p.id).includes(`__${kind}__`));
  const card = pay("ON_CC"), pix = pay("ON_PIX"), rule = card?.oncc_conditions?.[0];
  const total = card?.paymentValue ?? null;
  // O número de parcelas é limitado pelo valor mínimo de cada uma
  const inst = rule && total ? Math.max(1, Math.min(rule.maxInst ?? 1, rule.minInstValue ? Math.floor(total / rule.minInstValue) : Infinity)) : null;
  const c = r.cancelPolicy ?? {};
  return {
    nome: String(r.roomType?.name ?? "Quarto"),
    descricao: String(r.descriptions?.roomType?.[0]?.description ?? ""),
    unidades: r.roomType?.units ?? null,
    tarifa: String(r.ratePlan?.name ?? ""),
    cartao: total,
    parcelas: inst,
    pix: pix?.paymentValue ?? null,
    cancelaAte: c.nonRefundable || c.inPenalty ? null : (c.penaltyDate ?? "").slice(0, 10) || null,
    naoReembolsavel: !!c.nonRefundable,
  };
}

export async function availability(s: Stay) {
  const { access_token } = await post(AUTH_URL, { landingPageLocator: LOCATOR });
  if (!access_token) throw new MotorError("O motor de reservas não liberou a consulta.");
  const data = await post(SEARCH_URL, {
    engineRuleVersion: "1",
    isThirdPartyReservation: false,
    criteria: {
      destinations: { hotelIds: [HOTEL], contentType: "property" },
      time: { startDate: s.from, endDate: s.to },
      landingPage: LOCATOR,
      clientId: "MOTOR_NIARA",
      occupancy: { adults: s.adults, children: s.ages.length, childrenAges: s.ages, quantity: 1 },
      selfBooking: true,
      b2c: true,
      limit: 10,
      offset: 0,
    },
  }, access_token);
  // Resposta em formato novo não pode virar "sem quartos"
  const rates = data.hotels?.[0]?.roomRates;
  if (!Array.isArray(rates)) throw new MotorError("O motor de reservas respondeu em um formato novo. Avise quem cuida do hub.");
  const quartos = rates.filter((r) => r.available !== false).map(toRoom)
    .sort((a, b) => (a.pix ?? a.cartao ?? Infinity) - (b.pix ?? b.cartao ?? Infinity));
  const guests = `a${s.adults}${s.ages.length ? `c${s.ages.join(",")}` : ""}`;
  const q = new URLSearchParams({ q: "7971", locale: "pt", currencyId: "16", mysite: "ob", startDate: s.from, endDate: s.to, adults: String(s.adults), children: String(s.ages.length), "rooms[]": guests });
  return { noites: (time(s.to) - time(s.from)) / DAY, quartos, link: `${SITE}/hotels/${HOTEL}?${q}` };
}
