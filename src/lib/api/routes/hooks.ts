/**
 * Routes entity hooks (CLAUDE.md §6).
 *
 * Lists/reads: `useRoutes({scope})`, `useRoute(id)`, `useRouteActivities(id)`,
 * `useRouteLeaderboard(id)`. Mutations: `useCreateRoute`, `useUpdateRoute`,
 * `useDeleteRoute` — each invalidates via `invalidateRoutes` in `onSuccess`.
 *
 * `useRoute`/`useRouteActivities`/`useRouteLeaderboard` are `enabled` only when an
 * id is present, so screens can call them before the param resolves.
 */
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useApiMutation, useApiQuery } from "@/lib/api/hooks";
import type { ApiError } from "@/lib/api/client";
import type {
  ActivityListResponseDto,
  CheckpointSplitBoardResponseDto,
  GhostResponseDto,
  LeaderboardResponseDto,
  MyRouteEffortsResponseDto,
  RouteDetailResponseDto,
  RouteListResponseDto,
} from "@/lib/api/types";
import type {
  LeaderboardBoard,
  LeaderboardPeriod,
  LeaderboardScope,
} from "@/lib/api/leaderboard";
import { invalidateRoutes } from "./keys";

export type RouteScope = "mine" | "member" | "public";
/** Which recorded effort a ghost replays (route-gamification §A). */
export type GhostSource = "self_pb" | "self_last" | "leader" | "user" | "effort";

/** GET /api/routes?scope= — visible routes by scope (cursor-paginated). */
export function useRoutes(query?: {
  scope?: RouteScope;
  limit?: number;
  cursor?: string;
}): UseQueryResult<RouteListResponseDto, ApiError> {
  return useApiQuery("/api/routes", {
    params: { query },
  }) as UseQueryResult<RouteListResponseDto, ApiError>;
}

/** GET /api/routes/{id} — one route: geometry + segments + member count. */
export function useRoute(
  id: string | undefined,
): UseQueryResult<RouteDetailResponseDto, ApiError> {
  return useApiQuery(
    "/api/routes/{id}",
    { params: { path: { id: id ?? "" } } },
    { enabled: Boolean(id) },
  ) as UseQueryResult<RouteDetailResponseDto, ApiError>;
}

/** GET /api/routes/{id}/activities — activities recorded on a route. */
export function useRouteActivities(
  id: string | undefined,
  query?: { limit?: number; cursor?: string },
): UseQueryResult<ActivityListResponseDto, ApiError> {
  return useApiQuery(
    "/api/routes/{id}/activities",
    { params: { path: { id: id ?? "" }, query } },
    { enabled: Boolean(id) },
  ) as UseQueryResult<ActivityListResponseDto, ApiError>;
}

/** GET /api/routes/{id}/leaderboard — the route's default full-route board. */
export function useRouteLeaderboard(
  id: string | undefined,
  query?: {
    board?: LeaderboardBoard;
    period?: LeaderboardPeriod;
    scope?: LeaderboardScope;
    limit?: number;
    cursor?: string;
  },
): UseQueryResult<LeaderboardResponseDto, ApiError> {
  return useApiQuery(
    "/api/routes/{id}/leaderboard",
    { params: { path: { id: id ?? "" }, query } },
    { enabled: Boolean(id) },
  ) as UseQueryResult<LeaderboardResponseDto, ApiError>;
}

/** GET /api/me/routes/{routeId}/efforts — the caller's own attempts (any status). */
export function useMyRouteEfforts(
  routeId: string | undefined,
): UseQueryResult<MyRouteEffortsResponseDto, ApiError> {
  return useApiQuery(
    "/api/me/routes/{routeId}/efforts",
    { params: { path: { routeId: routeId ?? "" } } },
    { enabled: Boolean(routeId) },
  ) as UseQueryResult<MyRouteEffortsResponseDto, ApiError>;
}

/** GET /api/routes/{id}/checkpoints/{checkpointId}/leaderboard — per-gate split board. */
export function useCheckpointSplitBoard(
  routeId: string | undefined,
  checkpointId: string | undefined,
  query?: { scope?: LeaderboardScope },
): UseQueryResult<CheckpointSplitBoardResponseDto, ApiError> {
  return useApiQuery(
    "/api/routes/{id}/checkpoints/{checkpointId}/leaderboard",
    {
      params: {
        path: { id: routeId ?? "", checkpointId: checkpointId ?? "" },
        query,
      },
    },
    { enabled: Boolean(routeId && checkpointId) },
  ) as UseQueryResult<CheckpointSplitBoardResponseDto, ApiError>;
}

/** GET /api/routes/{routeId}/ghost — a recorded effort's track to race against. */
export function useRouteGhost(
  routeId: string | undefined,
  query: {
    source: GhostSource;
    userId?: string;
    effortId?: string;
    scope?: LeaderboardScope;
  },
  enabled = true,
): UseQueryResult<GhostResponseDto, ApiError> {
  return useApiQuery(
    "/api/routes/{routeId}/ghost",
    { params: { path: { routeId: routeId ?? "" }, query } },
    { enabled: Boolean(routeId) && enabled, retry: false },
  ) as UseQueryResult<GhostResponseDto, ApiError>;
}

/** POST /api/routes — create a route from snapped GeoJSON. */
export function useCreateRoute() {
  const qc = useQueryClient();
  return useApiMutation("/api/routes", "post", {
    onSuccess: () => invalidateRoutes(qc),
  });
}

/** PATCH /api/routes/{id} — update name/description/visibility or geometry. */
export function useUpdateRoute() {
  const qc = useQueryClient();
  return useApiMutation("/api/routes/{id}", "patch", {
    onSuccess: () => invalidateRoutes(qc),
  });
}

/** DELETE /api/routes/{id} — delete a route (owner only; cascades). */
export function useDeleteRoute() {
  const qc = useQueryClient();
  return useApiMutation("/api/routes/{id}", "delete", {
    onSuccess: () => invalidateRoutes(qc),
  });
}
