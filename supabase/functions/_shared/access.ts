// Agentes liberados por usuário (coluna profiles.agents). null = todos; administradores sempre usam todos.
export const AGENT_IDS = ["email", "social", "grupos", "dayuse", "reservas", "docs", "gestao", "estada"] as const;
export type Access = { role: string; agents: string[] | null };

// A pessoa pode usar algum destes agentes? Sem perfil, não.
export const canUse = (p: Access | null | undefined, ...ids: string[]) =>
  !!p && (p.role === "admin" || !p.agents || ids.some((id) => p.agents!.includes(id)));

export const NOT_ALLOWED = "Este agente não está liberado para você. Peça a um administrador para liberar em Configurações > Usuários.";

// Lista vinda da tela: null = todos; senão, só ids conhecidos, sem repetir.
export const cleanAgents = (v: unknown): string[] | null =>
  Array.isArray(v) ? AGENT_IDS.filter((id) => v.includes(id)) : null;
