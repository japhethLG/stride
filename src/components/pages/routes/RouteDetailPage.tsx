/**
 * RouteDetailPage — ported from design/project/screens-routes.jsx
 * `RouteDetailScreen`.
 *
 * Real wiring: `useRoute(id)` (geometry + segments + memberCount) drives the
 * MapLibre `MapView` header (route line + start/finish markers), the stats card,
 * and the elevation profile. `useRouteLeaderboard(id)` powers the top-3 preview,
 * `useRouteMembers(id)` the member avatars, and `useLiveParticipants(id)` the
 * "running now" pill (-> /routes/:id/live). "Start run on this route" navigates
 * to /record?routeId=:id.
 */
import { useEffect, useMemo, useState } from "react";
import maplibregl from "maplibre-gl";
import { useNavigate, useParams } from "react-router-dom";
import { Avatar, Btn, Card, Field, IconBtn, Row, Segmented, Spinner, Tag } from "@/components/primitives";
import { SectionHead, StatusPill, Empty } from "@/components/chrome";
import { BaseSheet, ActionMenu } from "@/components/sheets";
import { MapView } from "@/components/map/MapView";
import { buildMarkerElement, type MapMarkerSpec } from "@/lib/map/markers";
import {
  useRoute,
  useRouteLeaderboard,
  useRouteGhost,
  useUpdateRoute,
  useDeleteRoute,
  type GhostSource,
} from "@/lib/api/routes";
import { useRouteMembers, useInviteMember } from "@/lib/api/memberships";
import { useLiveParticipants } from "@/lib/api/live";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useUnits } from "@/lib/prefs/store";
import { fmtKm, distUnit } from "@/lib/format";
import {
  ElevationChart,
  LeaderRow,
  asNum,
  asText,
  fmtTime,
  lineCoords,
  msStringToSeconds,
  paceSPerKm,
  fmtPaceUnit,
  shortDate,
  userLabel,
  type LeaderRowData,
} from "./_shared";

/** Position of a ghost along its track at elapsed-ms `t` (linear between vertices). */
function ghostPositionAt(
  coords: [number, number][],
  cum: number[],
  t: number,
): [number, number] {
  const n = coords.length;
  if (n === 0) return [0, 0];
  if (t <= cum[0]) return coords[0];
  if (t >= cum[n - 1]) return coords[n - 1];
  let i = 0;
  while (i < n - 1 && cum[i + 1] < t) i++;
  const span = cum[i + 1] - cum[i] || 1;
  const f = (t - cum[i]) / span;
  return [
    coords[i][0] + (coords[i + 1][0] - coords[i][0]) * f,
    coords[i][1] + (coords[i + 1][1] - coords[i][1]) * f,
  ];
}

const GHOST_SOURCE_LABEL: Record<"self_pb" | "leader", string> = {
  self_pb: "Your PB",
  leader: "Leader",
};

export function RouteDetailPage() {
  const nav = useNavigate();
  const { id } = useParams<{ id: string }>();
  const units = useUnits();
  const { user } = useAuth();

  const routeQ = useRoute(id);
  const leaderboardQ = useRouteLeaderboard(id, { limit: 3 });
  const membersQ = useRouteMembers(id);
  const liveQ = useLiveParticipants(id);

  const updateRoute = useUpdateRoute();
  const deleteRoute = useDeleteRoute();
  const inviteMember = useInviteMember(id ?? "");

  const route = routeQ.data;
  const isOwner = !!user && !!route && route.ownerId === user.uid;

  // 'more' kebab menu + the sheets it opens.
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  // Edit form state.
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editVis, setEditVis] = useState<"private" | "invite" | "public">("private");

  // Invite-by-email form state.
  const [inviteEmail, setInviteEmail] = useState("");
  const validEmail = /.+@.+\..+/.test(inviteEmail);

  const openEdit = () => {
    if (!route) return;
    setEditName(route.name);
    setEditDesc(asText(route.description));
    // RouteDetail only exposes `isPublic`; seed the selector from it.
    setEditVis(route.isPublic ? "public" : "private");
    setEditOpen(true);
  };

  const submitEdit = async () => {
    if (!id || !editName.trim()) return;
    try {
      await updateRoute.mutateAsync({
        params: { path: { id } },
        body: { name: editName.trim(), description: editDesc, visibility: editVis },
      });
      setEditOpen(false);
      void routeQ.refetch();
    } catch {
      /* error surfaced inside the sheet */
    }
  };

  const confirmDelete = async () => {
    if (!id) return;
    try {
      await deleteRoute.mutateAsync({ params: { path: { id } } });
      setDeleteOpen(false);
      nav("/routes");
    } catch {
      /* error surfaced inside the sheet */
    }
  };

  const sendInvite = async () => {
    if (!validEmail) return;
    try {
      await inviteMember.mutateAsync({ email: inviteEmail });
      setInviteOpen(false);
      setInviteEmail("");
    } catch {
      /* error surfaced inside the sheet */
    }
  };

  const coords = lineCoords(route?.geometry);
  const distKm = (route?.distanceM ?? 0) / 1000;
  const segmentDistanceM = route?.segments?.[0]?.distanceM ?? route?.distanceM ?? 0;

  // Join member display names (by userId) so leaderboard rows show real names.
  const nameByUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of membersQ.data?.members ?? []) {
      if (m.userId) map.set(m.userId, userLabel(m.user));
    }
    return map;
  }, [membersQ.data]);

  const leaderRows: LeaderRowData[] = useMemo(() => {
    const entries = leaderboardQ.data?.entries ?? [];
    return entries.map((e) => {
      const elapsedS = msStringToSeconds(e.elapsedMs);
      const me = !!user && e.userId === user.uid;
      return {
        rank: e.rank,
        name: me ? "You" : nameByUid.get(e.userId) ?? "Runner",
        me,
        time: fmtTime(elapsedS),
        pace: fmtPaceUnit(paceSPerKm(elapsedS, segmentDistanceM), units),
        meta: shortDate(e.startedAt),
      };
    });
  }, [leaderboardQ.data, nameByUid, user, segmentDistanceM, units]);

  const joined = (membersQ.data?.members ?? []).filter((m) => m.status === "JOINED");
  const liveCount = (liveQ.data?.participants ?? []).filter((p) => p.online).length;

  const start = coords[0];
  const finish = coords[coords.length - 1];
  const isLoop =
    coords.length > 2 && start && finish && start[0] === finish[0] && start[1] === finish[1];

  // ── checkpoints (route-gamification §4) — gate dots on the map + a list ──
  const checkpoints = route?.checkpoints ?? [];
  const cpLngLat = (cp: { point?: unknown }): [number, number] | null => {
    const c = (cp.point as { coordinates?: unknown } | undefined)?.coordinates;
    return Array.isArray(c) && typeof c[0] === "number" && typeof c[1] === "number"
      ? [c[0], c[1]]
      : null;
  };

  // ── ghost racing (route-gamification §A) — fetch a recorded effort + animate ──
  const [ghostSource, setGhostSource] = useState<GhostSource>("self_pb");
  const [ghostOn, setGhostOn] = useState(false);
  const ghostQ = useRouteGhost(id, { source: ghostSource, scope: "friends" }, ghostOn);
  const ghost = ghostQ.data;
  const [map, setMap] = useState<maplibregl.Map | null>(null);

  const ghostCoords = useMemo(
    () => (ghost?.track?.coordinates as [number, number][] | undefined) ?? [],
    [ghost],
  );

  // Animate the ghost marker along its track on the header map (compressed loop,
  // ~14s). Uses the raw map via onReady + rAF, so it never re-renders the page.
  useEffect(() => {
    if (!map || !ghostOn || ghostCoords.length < 2 || !ghost) return;
    const cum = ghost.cumulativeMs ?? [];
    const total = cum[cum.length - 1] || 1;
    const el = buildMarkerElement({
      type: "runner",
      label: "👻 " + (ghost.displayName ?? "Ghost"),
    });
    const marker = new maplibregl.Marker({ element: el })
      .setLngLat(ghostCoords[0])
      .addTo(map);

    const PLAY_MS = 14_000;
    let raf = 0;
    let startTs = 0;
    const tick = (ts: number) => {
      if (!startTs) startTs = ts;
      const p = ((ts - startTs) % PLAY_MS) / PLAY_MS;
      marker.setLngLat(ghostPositionAt(ghostCoords, cum, p * total));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      marker.remove();
    };
  }, [map, ghostOn, ghost, ghostCoords]);

  // Markers for the header map: start/finish + checkpoint gate dots.
  const headerMarkers: MapMarkerSpec[] = [
    ...(start ? [{ lng: start[0], lat: start[1], type: "start" as const }] : []),
    ...(!isLoop && finish
      ? [{ lng: finish[0], lat: finish[1], type: "finish" as const }]
      : []),
    ...checkpoints.flatMap((cp): MapMarkerSpec[] => {
      const ll = cpLngLat(cp);
      return ll
        ? [{ lng: ll[0], lat: ll[1], type: "dot", color: cp.required ? "var(--accent)" : "var(--text-4)" }]
        : [];
    }),
  ];

  if (routeQ.isLoading) {
    return (
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Spinner size={28} color="var(--accent)" />
      </div>
    );
  }
  if (routeQ.isError || !route) {
    return (
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column" }}>
        <div style={{ padding: "10px 14px" }}>
          <IconBtn name="chevL" onClick={() => nav(-1)} size={40} iconSize={22} />
        </div>
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Empty
            icon="warning"
            title="Couldn't load route"
            sub={routeQ.error?.message ?? "This route may have been removed."}
            action="Retry"
            onAction={() => routeQ.refetch()}
          />
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column" }}>
      {/* map header */}
      <div style={{ position: "relative", height: 280, flexShrink: 0 }}>
        <MapView
          interactive={false}
          routeD={coords}
          trackD={ghostOn && ghostCoords.length > 1 ? ghostCoords : undefined}
          markers={headerMarkers}
          onReady={setMap}
        />
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            background:
              "linear-gradient(180deg, rgba(9,10,13,.6) 0%, transparent 30%, transparent 70%, var(--bg) 100%)",
          }}
        />
        <div
          style={{
            position: "absolute",
            top: 10,
            left: 14,
            right: 14,
            display: "flex",
            justifyContent: "space-between",
            zIndex: 6,
          }}
        >
          <IconBtn
            name="chevL"
            onClick={() => nav(-1)}
            style={{ background: "rgba(0,0,0,.45)", backdropFilter: "blur(8px)", color: "#fff" }}
          />
          <div style={{ display: "flex", gap: 8 }}>
            <IconBtn
              name="share"
              onClick={() => {
                if (typeof navigator !== "undefined" && navigator.clipboard) {
                  void navigator.clipboard.writeText(window.location.href);
                }
              }}
              style={{ background: "rgba(0,0,0,.45)", backdropFilter: "blur(8px)", color: "#fff" }}
            />
            {isOwner && (
              <IconBtn
                name="more"
                onClick={() => setMenuOpen((o) => !o)}
                style={{ background: "rgba(0,0,0,.45)", backdropFilter: "blur(8px)", color: "#fff" }}
              />
            )}
          </div>
          {isOwner && (
            <ActionMenu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              anchor={{ top: 52, right: 0 }}
              items={[
                { label: "Edit route", icon: "edit", onSelect: openEdit },
                { label: "Delete route", icon: "trash", tone: "danger", onSelect: () => setDeleteOpen(true) },
              ]}
            />
          )}
        </div>
        {liveCount > 0 && (
          <button
            onClick={() => nav("/routes/" + route.id + "/live")}
            style={{
              position: "absolute",
              bottom: 18,
              left: 20,
              zIndex: 6,
              border: "none",
              cursor: "pointer",
              background: "none",
            }}
          >
            <StatusPill tone="live">{liveCount} running now · Watch live</StatusPill>
          </button>
        )}
      </div>

      <div style={{ flex: 1, overflow: "auto", padding: "0 20px 110px", marginTop: -8 }}>
        <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <div style={{ flex: 1 }}>
            <h1 style={{ fontSize: 32, lineHeight: 1, fontWeight: 700 }}>{route.name}</h1>
            <Row gap={7} style={{ marginTop: 8 }}>
              {!route.isPublic && (
                <Tag size="sm" icon="lock">
                  Private
                </Tag>
              )}
            </Row>
          </div>
        </Row>
        {asText(route.description) && (
          <p style={{ color: "var(--text-2)", fontSize: 14, lineHeight: 1.5, marginTop: 12 }}>
            {asText(route.description)}
          </p>
        )}

        {/* stats */}
        <Card pad={0} style={{ display: "flex", marginTop: 16 }}>
          {(
            [
              [fmtKm(distKm, units), distUnit(units), "Distance"],
              ["+" + Math.round(asNum(route.elevationGainM)), "m", "Elevation"],
              [String(route.segments?.length ?? 0), "", "Segment"],
            ] as [string, string, string][]
          ).map((s, i) => (
            <div
              key={i}
              style={{
                flex: 1,
                padding: "16px 8px",
                textAlign: "center",
                borderLeft: i ? "1px solid var(--border)" : "none",
              }}
            >
              <div style={{ display: "flex", alignItems: "baseline", gap: 2, justifyContent: "center" }}>
                <span className="stat-num" style={{ fontSize: 28 }}>
                  {s[0]}
                </span>
                <span style={{ fontSize: 12, color: "var(--text-3)", fontWeight: 700 }}>{s[1]}</span>
              </div>
              <div className="eyebrow" style={{ fontSize: 9.5, marginTop: 4 }}>
                {s[2]}
              </div>
            </div>
          ))}
        </Card>

        {/* race a ghost */}
        <div style={{ marginTop: 22 }}>
          <SectionHead title="Race a ghost" />
          <Card pad={14}>
            <Segmented
              value={ghostSource === "leader" ? "leader" : "self_pb"}
              onChange={(v) => setGhostSource(v as GhostSource)}
              options={[
                { value: "self_pb", label: "Your PB" },
                { value: "leader", label: "Leader" },
              ]}
            />
            <div style={{ marginTop: 12 }}>
              {!ghostOn ? (
                <Btn full variant="secondary" icon="play" onClick={() => setGhostOn(true)}>
                  Watch the {GHOST_SOURCE_LABEL[ghostSource === "leader" ? "leader" : "self_pb"]} ghost
                </Btn>
              ) : ghostQ.isLoading ? (
                <Row gap={8} style={{ justifyContent: "center", padding: "8px 0" }}>
                  <Spinner size={18} color="var(--accent)" />
                  <span style={{ color: "var(--text-3)", fontSize: 13 }}>Loading ghost…</span>
                </Row>
              ) : ghostQ.isError || !ghost ? (
                <div style={{ fontSize: 13, color: "var(--text-3)", textAlign: "center", padding: "6px 0" }}>
                  No ghost yet — set a valid time on this route first.
                </div>
              ) : (
                <Row gap={12} style={{ alignItems: "center" }}>
                  <Avatar name={ghost.displayName ?? "Ghost"} size={38} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14.5 }}>{ghost.displayName ?? "Ghost"}</div>
                    <div style={{ fontSize: 12.5, color: "var(--text-2)" }}>
                      {fmtTime(Math.round(ghost.elapsedMs / 1000))} · tracing the route on the map
                    </div>
                  </div>
                  <Btn
                    size="sm"
                    icon="play"
                    onClick={() => nav("/record?routeId=" + route.id + "&ghost=" + ghostSource)}
                  >
                    Race
                  </Btn>
                </Row>
              )}
            </div>
          </Card>
        </div>

        {/* elevation */}
        <div style={{ marginTop: 22 }}>
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            Elevation profile
          </div>
          <Card pad={14}>
            <ElevationChart profile={route.elevationProfile} h={70} id={"eg-" + route.id} />
          </Card>
        </div>

        {/* checkpoints */}
        {checkpoints.length > 0 && (
          <div style={{ marginTop: 22 }}>
            <div className="eyebrow" style={{ marginBottom: 8 }}>
              Checkpoints ({checkpoints.length})
            </div>
            <Card pad={0}>
              {[...checkpoints]
                .sort((a, b) => a.fraction - b.fraction)
                .map((cp, i, arr) => (
                  <Row
                    key={cp.id}
                    gap={12}
                    pad="11px 14px"
                    style={{ borderBottom: i === arr.length - 1 ? "none" : "1px solid var(--border)" }}
                  >
                    <span className="stat-num" style={{ width: 24, textAlign: "center", color: "var(--text-3)" }}>
                      {cp.seq + 1}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>
                        {asText(cp.label) || `Gate ${cp.seq + 1}`}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-3)" }}>
                        {Math.round(cp.fraction * 100)}% in · {fmtKm(distKm * cp.fraction, units)} {distUnit(units)}
                      </div>
                    </div>
                    {cp.required && (
                      <Tag size="sm" tone="accent">
                        Required
                      </Tag>
                    )}
                  </Row>
                ))}
            </Card>
            <div style={{ fontSize: 11.5, color: "var(--text-4)", marginTop: 8, lineHeight: 1.4 }}>
              Pass every required gate in order for your run to count on the leaderboard.
            </div>
          </div>
        )}

        {/* leaderboard preview */}
        <div style={{ marginTop: 22 }}>
          <SectionHead
            title="Leaderboard"
            action="Full board"
            onAction={() => nav("/routes/" + route.id + "/leaderboard")}
          />
          <Card pad={0}>
            {leaderboardQ.isLoading ? (
              <div style={{ display: "flex", justifyContent: "center", padding: "22px 0" }}>
                <Spinner color="var(--accent)" />
              </div>
            ) : leaderRows.length === 0 ? (
              <Empty icon="trophy" title="No times yet" sub="Be the first to set a time on this route." />
            ) : (
              leaderRows.map((e, i) => (
                <LeaderRow
                  key={i}
                  e={e}
                  units={units}
                  last={i === leaderRows.length - 1}
                  onClick={() => nav("/routes/" + route.id + "/leaderboard")}
                />
              ))
            )}
          </Card>
        </div>

        {/* members */}
        <div style={{ marginTop: 22 }}>
          <SectionHead
            title={`Members (${joined.length})`}
            action="Manage"
            onAction={() => nav("/routes/" + route.id + "/members")}
          />
          <Card pad={14} interactive onClick={() => nav("/routes/" + route.id + "/members")}>
            <Row style={{ justifyContent: "space-between" }}>
              <div style={{ display: "flex" }}>
                {joined.slice(0, 5).map((m, i) => (
                  <div key={m.id} style={{ marginLeft: i ? -10 : 0, position: "relative", zIndex: 5 - i }}>
                    <Avatar name={userLabel(m.user)} src={asText(m.user?.photoUrl) || undefined} size={36} ring="var(--surface)" />
                  </div>
                ))}
                {joined.length === 0 && (
                  <span style={{ color: "var(--text-3)", fontSize: 13, fontWeight: 600 }}>
                    No members yet
                  </span>
                )}
              </div>
              {/* stopPropagation so tapping Invite opens the sheet without also
                  triggering the parent Card's navigation to the Members page. */}
              <div onClick={(e) => e.stopPropagation()}>
                <Btn
                  size="sm"
                  variant="secondary"
                  icon="plus"
                  onClick={() => setInviteOpen(true)}
                >
                  Invite
                </Btn>
              </div>
            </Row>
          </Card>
        </div>
      </div>

      {/* start CTA */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          padding: "14px 20px 18px",
          background: "linear-gradient(180deg, transparent, var(--bg) 30%)",
          zIndex: 10,
        }}
      >
        <Btn full size="lg" icon="play" onClick={() => nav("/record?routeId=" + route.id)}>
          Start run on this route
        </Btn>
      </div>

      {/* Edit route (owner) */}
      <BaseSheet open={editOpen} onOpenChange={setEditOpen} title="Edit route">
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Field
            label="Route name"
            value={editName}
            onChange={setEditName}
            placeholder="Riverside loop"
            icon="route"
            autoFocus
          />
          <Field
            label="Description"
            value={editDesc}
            onChange={setEditDesc}
            placeholder="Flat 5k along the river path."
            icon="edit"
          />
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-2)", marginBottom: 7 }}>
              Visibility
            </div>
            <Segmented
              value={editVis}
              onChange={(v) => setEditVis(v as "private" | "invite" | "public")}
              options={[
                { value: "private", label: "Private" },
                { value: "invite", label: "Invite" },
                { value: "public", label: "Public" },
              ]}
            />
          </div>
          {updateRoute.isError && (
            <div style={{ fontSize: 12.5, color: "var(--danger)", fontWeight: 600 }}>
              {updateRoute.error?.message ?? "Couldn't save changes."}
            </div>
          )}
          <Btn
            full
            size="lg"
            disabled={!editName.trim()}
            loading={updateRoute.isPending}
            onClick={submitEdit}
          >
            Save changes
          </Btn>
        </div>
      </BaseSheet>

      {/* Delete confirm (owner) */}
      <BaseSheet open={deleteOpen} onOpenChange={setDeleteOpen} title="Delete route?">
        <p style={{ color: "var(--text-2)", fontSize: 14, lineHeight: 1.5 }}>
          This permanently deletes “{route.name}”, its members, and all recorded times. This can't be
          undone.
        </p>
        {deleteRoute.isError && (
          <div style={{ fontSize: 12.5, color: "var(--danger)", marginTop: 10, fontWeight: 600 }}>
            {deleteRoute.error?.message ?? "Couldn't delete route."}
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 18 }}>
          <Btn
            full
            size="lg"
            variant="danger"
            icon="trash"
            loading={deleteRoute.isPending}
            onClick={confirmDelete}
          >
            Delete route
          </Btn>
          <Btn full size="lg" variant="ghost" onClick={() => setDeleteOpen(false)}>
            Cancel
          </Btn>
        </div>
      </BaseSheet>

      {/* Invite by email (mirrors RouteMembersPage) */}
      <BaseSheet open={inviteOpen} onOpenChange={setInviteOpen} title="Invite by email">
        <Field
          label="Email address"
          value={inviteEmail}
          onChange={setInviteEmail}
          placeholder="friend@email.com"
          icon="mail"
          inputMode="email"
          autoFocus
        />
        {inviteMember.isError && (
          <div style={{ fontSize: 12.5, color: "var(--danger)", marginTop: 10, fontWeight: 600 }}>
            {inviteMember.error?.message ?? "Couldn't send invite."}
          </div>
        )}
        <div style={{ marginTop: 16 }}>
          <Btn full size="lg" disabled={!validEmail} loading={inviteMember.isPending} onClick={sendInvite}>
            Send invite
          </Btn>
        </div>
      </BaseSheet>
    </div>
  );
}
