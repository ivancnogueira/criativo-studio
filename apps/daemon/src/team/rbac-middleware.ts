import type { IncomingMessage } from "node:http";
import type { TeamRole } from "@criativo/contracts";
import type { TeamService } from "./team-service.ts";

const ROLE_WEIGHT: Record<TeamRole, number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
  owner: 4,
};

export interface ResolvedTeamActor {
  mode: "single_user" | "team_member";
  memberId: string | null;
  label: string;
  role: TeamRole;
}

export class TeamRbacError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 403) {
    super(message);
    this.name = "TeamRbacError";
    this.statusCode = statusCode;
  }
}

export interface ResolveTeamActorOptions {
  /** Verdadeiro quando a requisição veio autenticada pelo token administrativo do servidor/owner. */
  hasServerOwnerToken?: boolean;
}

/**
 * Resolve o ator da requisição HTTP:
 * - No modo single-user (sem membros não-owner ativos), permite operação local como `owner`.
 * - Quando há membros de equipe ativos, exige `X-Criativo-Member-Token` (ou token owner do servidor),
 *   bloqueando escalonamento por omissão do cabeçalho (SEC-C04).
 */
export function resolveTeamActor(
  req: IncomingMessage,
  teamService?: TeamService,
  options?: ResolveTeamActorOptions,
): ResolvedTeamActor {
  const headerVal = req.headers["x-criativo-member-token"];
  const token = Array.isArray(headerVal) ? headerVal[0] : headerVal;

  if (!token || !token.trim() || !teamService) {
    if (
      teamService &&
      !options?.hasServerOwnerToken &&
      teamService.hasActiveNonOwnerMembers()
    ) {
      throw new TeamRbacError(
        "Autenticação de equipe obrigatória: informe o cabeçalho X-Criativo-Member-Token.",
        401,
      );
    }
    return {
      mode: "single_user",
      memberId: null,
      label: "owner",
      role: "owner",
    };
  }

  const member = teamService.authenticateMemberToken(token);
  if (!member) {
    throw new TeamRbacError("Token de membro da equipe inválido ou revogado.", 401);
  }

  return {
    mode: "team_member",
    memberId: member.memberId,
    label: member.displayName,
    role: member.role,
  };
}

export function assertTeamRoleAtLeast(
  actor: ResolvedTeamActor,
  minimumRole: TeamRole,
): void {
  if (ROLE_WEIGHT[actor.role] < ROLE_WEIGHT[minimumRole]) {
    throw new TeamRbacError(
      `Permissão insuficiente: papel '${actor.role}' não pode executar esta ação (requer '${minimumRole}').`,
      403,
    );
  }
}

/**
 * Aplica controle de acesso RBAC global e permissões granulares por agente/MCP
 * nas rotas `/api/*` quando o modo equipe está ativo (SEC-C04).
 */
export function enforceGlobalTeamRbac(params: {
  req: IncomingMessage;
  method: string;
  path: string;
  teamService?: TeamService;
  hasServerOwnerToken?: boolean;
}): void {
  const { req, method, path, teamService, hasServerOwnerToken } = params;
  if (!teamService || !path.startsWith("/api/")) return;
  if (
    path === "/api/health" ||
    path === "/api/team/capabilities" ||
    path === "/api/team/invites/accept" ||
    path === "/api/rotinas/feed.ics" ||
    path === "/api/mcps/oauth/callback" ||
    path.startsWith("/api/instagram/t/")
  ) {
    return;
  }

  const actor = resolveTeamActor(req, teamService, { hasServerOwnerToken });
  if (actor.mode !== "team_member" || !actor.memberId) return;

  const isMutating = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
  if (isMutating) {
    assertTeamRoleAtLeast(actor, "editor");
  }

  const isAdminOnlyPath =
    path.startsWith("/api/vault") ||
    path.startsWith("/api/cofre") ||
    path.startsWith("/api/sistema") ||
    path.startsWith("/api/studio/updates") ||
    path.startsWith("/api/studio/servers") ||
    path.startsWith("/api/studio/license") ||
    path.startsWith("/api/provedores") ||
    (path.startsWith("/api/conectores/") && path.endsWith("/configurar"));

  if (
    isAdminOnlyPath &&
    (isMutating ||
      path.startsWith("/api/vault") ||
      path.startsWith("/api/cofre") ||
      path.startsWith("/api/sistema"))
  ) {
    assertTeamRoleAtLeast(actor, "admin");
  }

  const agentMatch = path.match(/^\/api\/agentes\/([^/]+)(?:\/|$)/);
  if (agentMatch?.[1]) {
    let agentId = agentMatch[1];
    try {
      agentId = decodeURIComponent(agentId);
    } catch {
      return;
    }
    if (!teamService.canMemberAccessTarget(actor.memberId, "agent", agentId)) {
      throw new TeamRbacError(
        `Acesso negado ao agente '${agentId}' para o membro '${actor.label}'.`,
        403,
      );
    }
  }

  const mcpMatch = path.match(/^\/api\/mcps\/([^/]+)(?:\/|$)/);
  if (mcpMatch?.[1] && mcpMatch[1] !== "oauth") {
    let mcpId = mcpMatch[1];
    try {
      mcpId = decodeURIComponent(mcpId);
    } catch {
      return;
    }
    if (!teamService.canMemberAccessTarget(actor.memberId, "mcp", mcpId)) {
      throw new TeamRbacError(
        `Acesso negado ao servidor MCP '${mcpId}' para o membro '${actor.label}'.`,
        403,
      );
    }
  }
}
