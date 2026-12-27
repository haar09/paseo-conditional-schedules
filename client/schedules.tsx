import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { Editor, type Session } from "./editor";
import { controlRpc, statusRpc, editRpc, logsRpc } from "../shared/rpc";

function timestamp(value: string | null, timeZone: string) {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;

export function Schedules({ theme, layout, host }: PluginScreenProps) {
  return <HostSchedules key={host.id} theme={theme} layout={layout} host={host} />;
}

function HostSchedules({ theme, layout, host }: Pick<PluginScreenProps, "theme" | "layout" | "host">) {
  const { compact } = layout;
  const c = theme.colors;
  const sm = theme.fontSize?.sm ?? 12;
  const body = theme.fontSize?.base ?? 14;
  const muted = { color: c.foregroundMuted, fontSize: sm };
  const mono = { ...muted, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" };
  const fetchStatus = useRpc(statusRpc);
  const control = useRpc(controlRpc);
  const query = useQuery({
    queryKey: ["conditional-schedules", host.id],
    queryFn: () => fetchStatus({}),
    refetchInterval: 10000,
    retry: 1,
  });
  const action = useMutation({
    mutationFn: control,
    retry: false,
    onSettled: async () => {
      await query.refetch();
    },
  });
  const [expanded, setExpanded] = useState<string | null>(null);
  const fetchLogs = useRpc(logsRpc);
  const logs = useQuery({
    queryKey: ["conditional-schedules", host.id, "history", expanded],
    queryFn: () => fetchLogs({ id: expanded! }),
    enabled: !!expanded,
    retry: false,
    gcTime: 0,
    refetchInterval: 10000,
  });
  const [confirm, setConfirm] = useState<string | null>(null);
  const [filter, setFilter] = useState<"All" | "Active" | "Paused">("All");
  const jobs = query.data?.jobs ?? [];
  const paused = jobs.filter((j) => j.paused).length;
  const counts = { All: jobs.length, Active: jobs.length - paused, Paused: paused };
  const problem = query.error?.message || query.data?.error;
  const visible = jobs.filter((j) => filter === "All" || j.paused === (filter === "Paused"));

  const loadDraft = useRpc(editRpc);
  const [session, setSession] = useState<Session | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const busy = action.isPending || loadingId !== null || !!problem || !query.data;
  async function edit(id?: string) {
    if (!query.data || busy) return;
    const revision = query.data.revision;
    setLoadError("");
    setConfirm(null);
    setExpanded(null);
    setLoadingId(id ?? "");
    try {
      const initial = id ? await loadDraft({ id, revision }) : undefined;
      setSession({ revision, initial });
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load job.");
      void query.refetch();
    } finally {
      setLoadingId(null);
    }
  }

  if (session)
    return (
      <Editor
        theme={theme}
        layout={layout}
        session={session}
        blocked={
          problem ||
          (query.data?.revision !== session.revision
            ? "Jobs changed. Cancel and reopen to load the latest version."
            : jobs.some((job) => job.id === session.initial?.id && job.status === "running")
              ? "Wait for this job to finish before changing it."
              : "")
        }
        close={(saved) => {
          setSession(null);
          if (saved) {
            action.reset();
            setFilter("All");
            void query.refetch();
          }
        }}
      />
    );

  function tone(status: string) {
    if (/error|fail/i.test(status)) return c.statusDanger;
    if (/skip|idle|wait|never/i.test(status)) return c.foregroundMuted;
    return c.statusSuccess;
  }

  function button(label: string, icon: string, press: () => void, disabled = false, primary = false) {
    const color = primary ? c.accentForeground : c.foreground;
    return (
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={press}
        style={({ pressed }) => ({
          ...row,
          gap: 6,
          paddingHorizontal: 12,
          minHeight: compact ? 42 : 34,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: primary ? c.accent : c.border,
          backgroundColor: primary ? c.accent : c.surface1,
          opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
        })}
      >
        <Icon name={icon} size={14} color={color} />
        <Text style={{ color, fontSize: sm, fontWeight: "600" }}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.surface0 }}
      contentContainerStyle={{ padding: compact ? 16 : 32 }}
    >
      <View style={{ width: "100%", maxWidth: 960, alignSelf: "center", gap: 14 }}>
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            flexDirection: compact ? "column" : "row",
            alignItems: compact ? "stretch" : "center",
          }}
        >
          <View style={{ flex: 1, gap: 6 }}>
            <View style={row}>
              <Icon name="Server" size={14} color={c.foregroundMuted} />
              <Text style={muted}>{host.label}</Text>
            </View>
            <Text style={{ color: c.foreground, fontSize: theme.fontSize?.["2xl"] ?? 24, fontWeight: "700" }}>
              Conditional schedules
            </Text>
          </View>
          <View style={row}>
            {button(
              "Refresh",
              "RefreshCw",
              () => {
                setLoadError("");
                if (expanded) void logs.refetch();
                void query.refetch();
              },
              query.isFetching,
            )}
            {button("New job", "Plus", () => void edit(), busy, true)}
          </View>
        </View>
        <View style={{ ...row, flexWrap: "wrap", gap: 4, marginVertical: 4 }}>
          {(["All", "Active", "Paused"] as const).map((item) => {
            const selected = filter === item;
            return (
              <Pressable
                key={item}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  setFilter(item);
                  setExpanded(null);
                  setConfirm(null);
                }}
                style={{
                  paddingVertical: compact ? 12 : 8,
                  paddingHorizontal: compact ? 9 : 14,
                  borderRadius: 8,
                  backgroundColor: selected ? c.surface2 : c.surface0,
                }}
              >
                <Text
                  style={{
                    color: selected ? c.foreground : c.foregroundMuted,
                    fontSize: sm,
                    fontWeight: "600",
                  }}
                >
                  {item} {counts[item]}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {problem || loadError ? (
          <Text selectable style={{ color: c.statusDanger, fontSize: body }}>
            {problem || loadError}
          </Text>
        ) : null}
        {query.isLoading ? <Text style={muted}>Loading schedules…</Text> : null}
        {query.data && !problem && !visible.length ? (
          <Text style={{ color: c.foreground, fontSize: body }}>
            {jobs.length ? "No schedules match this filter." : "Select New job to set up a schedule."}
          </Text>
        ) : null}
        {visible.map((job) => {
          const pending = action.variables?.id === job.id && action.isPending;
          const feedback =
            action.variables?.id === job.id && !pending
              ? action.error?.message || (action.data?.ok ? null : action.data?.message)
              : null;
          const disabled = busy;
          const running = job.status.toLowerCase() === "running";
          const statusColor = tone(job.status);
          const icon = /notify|notification/i.test(job.action)
            ? "Bell"
            : /agent|prompt|schedule/i.test(job.action)
              ? "Bot"
              : "Terminal";
          return (
            <View
              key={job.id}
              style={{
                padding: compact ? 14 : 20,
                borderRadius: 14,
                backgroundColor: c.surface1,
                borderWidth: 1,
                borderColor: c.border,
                gap: 14,
              }}
            >
              <View
                style={{
                  ...row,
                  flexDirection: compact ? "column" : "row",
                  alignItems: compact ? "stretch" : "center",
                  gap: 14,
                }}
              >
                <View style={{ ...row, gap: 12, flexGrow: 1, flexShrink: 1 }}>
                  <View style={{ padding: 10, borderRadius: 10, backgroundColor: c.surface2 }}>
                    <Icon name={icon} size={20} color={c.foreground} />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text
                      style={{ color: c.foreground, fontSize: theme.fontSize?.lg ?? 16, fontWeight: "600" }}
                    >
                      {job.name}
                    </Text>
                    <View style={{ ...row, flexWrap: "wrap" }}>
                      <Text style={muted}>{job.action}</Text>
                      <Text selectable style={mono}>
                        {job.cron}
                      </Text>
                      <Text style={muted}>{job.timezone}</Text>
                    </View>
                  </View>
                </View>
                <View style={{ ...row, flexWrap: "wrap" }}>
                  {button(
                    loadingId === job.id ? "Loading…" : "Edit",
                    "Pencil",
                    () => void edit(job.id),
                    disabled || running,
                  )}
                  {button(
                    job.paused ? "Resume" : "Pause",
                    job.paused ? "RotateCw" : "Pause",
                    () => {
                      setConfirm(null);
                      action.mutate({ id: job.id, op: job.paused ? "resume" : "pause" });
                    },
                    disabled,
                  )}
                  {!job.paused &&
                    button(
                      "Run now",
                      "Play",
                      () => setConfirm(job.id),
                      disabled || running || confirm === job.id,
                    )}
                </View>
              </View>
              <View
                style={{
                  ...row,
                  flexWrap: "wrap",
                  borderTopColor: c.border,
                  borderTopWidth: 1,
                  paddingTop: 12,
                  columnGap: 18,
                }}
              >
                <View style={{ ...row, gap: 6 }}>
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: statusColor }} />
                  <Text
                    style={{
                      color: statusColor,
                      fontSize: sm,
                      fontWeight: "600",
                      textTransform: "capitalize",
                    }}
                  >
                    {job.status}
                  </Text>
                </View>
                <Text style={muted}>Last run {timestamp(job.last, job.timezone)}</Text>
                <Text style={{ ...muted, color: job.paused ? c.statusWarning : c.foreground }}>
                  {job.paused ? "Paused" : "Next run  " + timestamp(job.next, job.timezone)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: expanded === job.id }}
                  onPress={() => setExpanded(expanded === job.id ? null : job.id)}
                  style={{ ...row, marginLeft: "auto", paddingVertical: compact ? 7 : 0 }}
                >
                  <Icon name="History" size={15} color={c.foregroundMuted} />
                  <Text style={{ ...muted, fontWeight: "600" }}>
                    {expanded === job.id ? "Hide history" : "History"}
                  </Text>
                </Pressable>
              </View>
              {!!job.detail && (
                <Text selectable style={muted}>
                  {job.detail}
                </Text>
              )}
              {expanded === job.id && (
                <View style={{ gap: 10 }}>
                  {logs.isLoading && <Text style={muted}>Loading history…</Text>}
                  {logs.error && (
                    <Text selectable style={{ ...muted, color: c.statusDanger }}>
                      {logs.error.message}
                    </Text>
                  )}
                  {logs.data?.runs.length === 0 && <Text style={muted}>No completed runs yet.</Text>}
                  {logs.data?.runs.map((run, i) => (
                    <View
                      key={run.started + "-" + i}
                      style={{ gap: 8, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 10 }}
                    >
                      <View style={{ ...row, flexWrap: "wrap" }}>
                        <Text
                          style={{
                            ...muted,
                            color: tone(run.status),
                            textTransform: "capitalize",
                            fontWeight: "600",
                          }}
                        >
                          {run.status}
                        </Text>
                        <Text style={muted}>
                          {timestamp(run.started, job.timezone)} ·{" "}
                          {((Date.parse(run.ended) - Date.parse(run.started)) / 1000).toFixed(2)} s
                        </Text>
                        <Text selectable style={muted}>
                          {run.detail}
                        </Text>
                      </View>
                      {!!run.output && (
                        <ScrollView
                          nestedScrollEnabled
                          style={{ maxHeight: 180, borderRadius: 6, backgroundColor: c.surface0 }}
                          contentContainerStyle={{ padding: 10 }}
                        >
                          <Text selectable style={{ ...mono, color: c.foreground }}>
                            {run.output}
                          </Text>
                        </ScrollView>
                      )}
                    </View>
                  ))}
                </View>
              )}
              {confirm === job.id && !job.paused && (
                <View style={{ ...row, flexWrap: "wrap" }}>
                  <Text style={{ color: c.foreground, fontSize: body, flexGrow: 1, flexShrink: 1 }}>
                    Run {job.name} now? This can trigger the configured action.
                  </Text>
                  {button("Cancel", "X", () => setConfirm(null))}
                  {button(
                    "Confirm run",
                    "Play",
                    () => {
                      setConfirm(null);
                      action.mutate({ id: job.id, op: "run" });
                    },
                    disabled || running,
                    true,
                  )}
                </View>
              )}
              {pending && <Text style={muted}>Working…</Text>}
              {feedback && (
                <Text
                  selectable
                  style={{ fontSize: sm, color: action.data?.ok ? c.foregroundMuted : c.statusDanger }}
                >
                  {feedback}
                </Text>
              )}
            </View>
          );
        })}
        {query.data && (
          <View style={{ ...row, paddingVertical: 8 }}>
            <Icon name="FileJson" size={15} color={c.foregroundMuted} />
            <Text selectable style={{ ...mono, flex: 1 }}>
              {query.data.configPath}
            </Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
}
