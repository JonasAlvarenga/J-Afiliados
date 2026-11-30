// Utilitários das Edge Functions (Deno). A chave service_role só existe aqui,
// lida do ambiente do Supabase; nunca é enviada ao navegador.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export type Papel = "dono" | "editor" | "leitor";

const ORIGEM = Deno.env.get("ALLOWED_ORIGIN") ?? "*";

export const CORS = {
  "Access-Control-Allow-Origin": ORIGEM,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

export function json(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

export class ErroHttp extends Error {
  status: number;
  codigo: string;
  constructor(status: number, codigo: string, mensagem: string) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
  }
}

export function clienteServico(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const chave = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !chave) throw new ErroHttp(500, "config", "Ambiente do servidor incompleto.");
  return createClient(url, chave, { auth: { persistSession: false, autoRefreshToken: false } });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Valida o token do usuário no servidor de Auth (funciona com chaves JWT
 * legadas e novas) e confere o papel dele no workspace.
 */
export async function autenticar(
  req: Request, svc: SupabaseClient, workspaceId: unknown, papeis: Papel[],
): Promise<{ usuarioId: string; papel: Papel }> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new ErroHttp(401, "sem_token", "Faça login para continuar.");
  const { data, error } = await svc.auth.getUser(token);
  if (error || !data.user) throw new ErroHttp(401, "token_invalido", "Sessão expirada. Faça login novamente.");
  if (typeof workspaceId !== "string" || !UUID.test(workspaceId)) {
    throw new ErroHttp(400, "workspace_invalido", "workspace_id inválido.");
  }
  const { data: m, error: e2 } = await svc.from("workspace_membros")
    .select("papel").eq("workspace_id", workspaceId).eq("usuario_id", data.user.id).maybeSingle();
  if (e2) throw new ErroHttp(500, "db", "Falha ao verificar permissões.");
  if (!m || !papeis.includes(m.papel as Papel)) {
    throw new ErroHttp(403, "sem_permissao", "Você não tem permissão para esta ação neste workspace.");
  }
  return { usuarioId: data.user.id, papel: m.papel as Papel };
}

export async function lerJson(req: Request, maxBytes = 2_500_000): Promise<Record<string, unknown>> {
  const tamanho = Number(req.headers.get("content-length") ?? "0");
  if (tamanho > maxBytes) throw new ErroHttp(413, "muito_grande", "Envio maior que o permitido.");
  const texto = await req.text();
  if (texto.length > maxBytes) throw new ErroHttp(413, "muito_grande", "Envio maior que o permitido.");
  try {
    const v = JSON.parse(texto);
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new ErroHttp(400, "json_invalido", "Corpo da requisição inválido.");
  }
}

/** Envolve o handler: CORS, só POST, erros padronizados e sem vazar detalhes internos. */
export function servir(handler: (req: Request) => Promise<Response>) {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (req.method !== "POST") return json({ erro: "metodo", mensagem: "Use POST." }, 405);
    try {
      return await handler(req);
    } catch (e) {
      if (e instanceof ErroHttp) return json({ erro: e.codigo, mensagem: e.message }, e.status);
      console.error("erro_interno", e instanceof Error ? e.message : String(e));
      return json({ erro: "interno", mensagem: "Erro interno. Tente novamente." }, 500);
    }
  });
}

export async function registrarLog(
  svc: SupabaseClient, workspaceId: string, nivel: "info" | "aviso" | "erro",
  origem: string, mensagem: string, contexto: Record<string, unknown> = {},
) {
  // Nunca incluir tokens/segredos em mensagem ou contexto.
  await svc.from("logs_sistema").insert({
    workspace_id: workspaceId, nivel, origem, mensagem: mensagem.slice(0, 4000), contexto,
  });
}
