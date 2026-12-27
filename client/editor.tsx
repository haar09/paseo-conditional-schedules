import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { changeRpc, type Draft } from "../shared/rpc";

export type Session = { revision: string; initial?: Draft };
type Props = Pick<PluginScreenProps, "theme" | "layout"> & {
  session: Session;
  blocked: string;
  close: (saved: boolean) => void;
};
const row = { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 } as const;
const presets = [
  ["15 min", "*/15 * * * *"],
  ["Hourly", "0 * * * *"],
  ["Daily", "0 9 * * *"],
  ["Weekdays", "0 9 * * 1-5"],
];
const validId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
type Kind = "Notification" | "Command" | "Paseo schedule";

export function Editor({ theme, layout, session: { revision, initial }, blocked, close }: Props) {
  const change = useRpc(changeRpc);
  const [id, setId] = useState(initial?.id ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [cron, setCron] = useState(initial?.cron ?? "0 * * * *");
  const [timezone, setTimezone] = useState(initial?.timezone ?? "UTC");
  const [cwd, setCwd] = useState(initial?.cwd ?? "");
  const [timeout, setTimeoutText] = useState(String(initial?.timeoutSeconds ?? 300));
  const [check, setCheck] = useState(initial?.check ?? [""]);
  const [condition, setCondition] = useState(!initial || !!initial.check);
  const [onChange, setOnChange] = useState(initial?.onChange ?? false);
  const a = initial?.action;
  const [kind, setKind] = useState<Kind>(
    a && "command" in a ? "Command" : a && "schedule" in a ? "Paseo schedule" : "Notification",
  );
  const [command, setCommand] = useState(a && "command" in a ? a.command : [""]);
  const [schedule, setSchedule] = useState(a && "schedule" in a ? a.schedule : "");
  const [notify, setNotify] = useState(a && "notify" in a ? a.notify : "");
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const c = theme.colors;
  const compact = layout.compact;
  const sm = theme.fontSize?.sm ?? 12;
  const body = theme.fontSize?.base ?? 14;
  const hint = { color: c.foregroundMuted, fontSize: sm };
  const label = { color: c.foreground, fontSize: sm, fontWeight: "600" } as const;
  const card = {
    borderWidth: 1,
    borderRadius: 14,
    borderColor: c.border,
    backgroundColor: c.surface1,
    padding: compact ? 14 : 20,
    gap: 12,
  };
  const columns = { flexDirection: compact ? "column" : "row", gap: 14 } as const;
  const grow = compact ? {} : { flex: 1 };
  function validate() {
    if (!validId.test(id))
      return "Use 1–80 letters, digits, hyphens or underscores for the job ID. Start with a letter or digit.";
    if (name.trim().length > 100) return "Use at most 100 characters for the display name.";
    if (cron.trim().split(/\s+/).length !== 5) return "Use a five-field cron expression.";
    if (!/^\d+$/.test(timeout) || Number(timeout) < 1 || Number(timeout) > 86400)
      return "Timeout must be between 1 and 86400 seconds.";
    if (condition && !check[0]?.trim()) return "Enter a check executable or select Always.";
    if (kind === "Command" && !command[0]?.trim()) return "Enter an action executable.";
    if (kind === "Paseo schedule" && !validId.test(schedule.trim()))
      return "Enter a valid Paseo schedule ID.";
    if (kind === "Notification" && (!notify.trim() || notify.trim().length > 200))
      return "Enter a notification message of 1–200 characters.";
    return "";
  }
  async function submit(remove = false) {
    if (busy || blocked) return;
    if (remove && (!initial || !deleting)) return;
    const issue = remove ? "" : validate();
    if (issue) {
      setError(issue);
      return;
    }
    const action =
      kind === "Command"
        ? { command }
        : kind === "Paseo schedule"
          ? { schedule: schedule.trim() }
          : { notify: notify.trim() };
    const job: Draft = {
      id,
      ...(name.trim() ? { name: name.trim() } : {}),
      cron: cron.trim(),
      timezone: timezone.trim() || "UTC",
      ...(cwd ? { cwd } : {}),
      timeoutSeconds: Number(timeout),
      ...(condition ? { check, onChange } : {}),
      action,
    };
    setError("");
    setBusy(true);
    try {
      const result = await change(
        remove ? { op: "delete", id, revision } : { op: initial ? "update" : "create", id, revision, job },
      );
      if (result.ok) close(true);
      else setError(result.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change job.");
    } finally {
      setBusy(false);
    }
  }
  function button(
    text: string,
    press: () => void,
    style: "default" | "primary" | "selected" | "danger" = "default",
    disabled = false,
  ) {
    const selected = style === "selected";
    return (
      <Pressable
        key={text}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        onPress={press}
        disabled={disabled || busy}
        style={({ pressed }) => ({
          paddingHorizontal: 11,
          minHeight: compact ? 40 : 32,
          justifyContent: "center",
          borderRadius: 8,
          borderWidth: 1,
          backgroundColor: style === "primary" ? c.accent : selected ? c.surface2 : c.surface1,
          borderColor: selected || style === "primary" ? c.accent : c.border,
          opacity: disabled || busy ? 0.45 : pressed ? 0.65 : 1,
        })}
      >
        <Text
          style={{
            ...label,
            color:
              style === "primary" ? c.accentForeground : style === "danger" ? c.statusDanger : c.foreground,
          }}
        >
          {text}
        </Text>
      </Pressable>
    );
  }
  function input(title: string, value: string, set: (v: string) => void, placeholder = "", locked = false) {
    return (
      <TextInput
        accessibilityLabel={title}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!locked && !busy && !deleting}
        value={value}
        onChangeText={set}
        placeholder={placeholder}
        placeholderTextColor={c.foregroundMuted}
        style={{
          color: locked ? c.foregroundMuted : c.foreground,
          fontSize: body,
          paddingHorizontal: 10,
          paddingVertical: 8,
          minHeight: compact ? 42 : 36,
          borderWidth: 1,
          borderColor: c.border,
          backgroundColor: c.surface0,
          borderRadius: 7,
        }}
      />
    );
  }
  function field(title: string, value: string, set: (v: string) => void, placeholder = "", locked = false) {
    return (
      <View style={{ gap: 6 }}>
        <Text style={label}>{title}</Text>
        {input(title, value, set, placeholder, locked)}
      </View>
    );
  }
  function argv(prefix: string, args: string[], set: (value: string[]) => void) {
    return (
      <View style={{ gap: 8 }}>
        {args.map((value, i) => {
          const title = prefix + (i ? " argument " + i : " executable");
          return (
            <View key={i} style={row}>
              <View style={{ flex: 1, gap: 5 }}>
                <Text style={label}>{i ? "Argument " + i : "Executable"}</Text>
                {input(
                  title,
                  value,
                  (v) => set(args.map((a, n) => (i === n ? v : a))),
                  i ? "One literal value" : "Program name or full path",
                )}
              </View>
              {i > 0 && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={"Remove " + title}
                  disabled={busy}
                  onPress={() => set(args.filter((_, n) => n !== i))}
                  style={{ padding: 10, alignSelf: "flex-end" }}
                >
                  <Icon name="X" color={c.foregroundMuted} size={16} />
                </Pressable>
              )}
            </View>
          );
        })}
        <View style={row}>{button("Add argument", () => set([...args, ""]))}</View>
      </View>
    );
  }
  function heading(icon: string, title: string) {
    return (
      <View style={row}>
        <Icon name={icon} color={c.foregroundMuted} size={18} />
        <Text style={{ ...label, fontSize: theme.fontSize?.lg ?? 16 }}>{title}</Text>
      </View>
    );
  }
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: c.surface0 }}
      contentContainerStyle={{ padding: compact ? 16 : 28 }}
    >
      <View style={{ width: "100%", maxWidth: 960, alignSelf: "center", gap: 14 }}>
        <View style={{ ...row, justifyContent: "space-between" }}>
          <Text style={{ ...label, fontSize: theme.fontSize?.["2xl"] ?? 24 }}>
            {initial ? "Edit job" : "New job"}
          </Text>
          {button("Cancel", () => close(false))}
        </View>
        <View
          pointerEvents={deleting || busy ? "none" : "auto"}
          style={{ gap: 14, opacity: deleting ? 0.55 : 1 }}
        >
          <View style={card}>
            {heading("CalendarClock", "Schedule")}
            <View style={columns}>
              <View style={grow}>{field("Job ID", id, setId, "release-watch", !!initial)}</View>
              <View style={grow}>{field("Display name", name, setName, "Defaults to job ID")}</View>
            </View>
            <View style={columns}>
              <View style={grow}>{field("Cron", cron, setCron, "0 * * * *")}</View>
              <View style={grow}>{field("Time zone", timezone, setTimezone, "UTC")}</View>
            </View>
            <View style={row}>
              {presets.map(([text, value]) =>
                button(text, () => setCron(value), cron === value ? "selected" : "default"),
              )}
            </View>
            <View style={columns}>
              <View style={grow}>{field("Working directory", cwd, setCwd, "Daemon home directory")}</View>
              <View style={grow}>{field("Timeout (seconds)", timeout, setTimeoutText, "300")}</View>
            </View>
          </View>
          <View style={columns}>
            <View style={{ ...card, ...grow }}>
              {heading("ListChecks", "Condition")}
              <View style={row}>
                {button("Always", () => setCondition(false), !condition ? "selected" : "default")}
                {button("Run a check", () => setCondition(true), condition ? "selected" : "default")}
              </View>
              {condition ? (
                <>
                  <Text style={hint}>Exit 0 triggers the action. Exit 1 skips it. Other codes fail.</Text>
                  {argv("Check", check, setCheck)}
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: onChange }}
                    disabled={busy}
                    onPress={() => setOnChange(!onChange)}
                    style={row}
                  >
                    <Icon name={onChange ? "SquareCheck" : "Square"} size={18} color={c.foreground} />
                    <Text style={{ ...label, flex: 1 }}>Only when output changes</Text>
                  </Pressable>
                </>
              ) : (
                <Text style={hint}>Run the action every time this job is due.</Text>
              )}
            </View>
            <View style={{ ...card, ...grow }}>
              {heading("Zap", "Action")}
              <View style={row}>
                {(["Notification", "Command", "Paseo schedule"] as const).map((item) =>
                  button(item, () => setKind(item), kind === item ? "selected" : "default"),
                )}
              </View>
              {kind === "Command" ? (
                argv("Action", command, setCommand)
              ) : kind === "Paseo schedule" ? (
                <>
                  {field("Paseo schedule ID", schedule, setSchedule, "Schedule ID")}
                  <Text style={hint}>
                    Starts the existing Paseo schedule once. Its own timer remains independent.
                  </Text>
                </>
              ) : (
                <>
                  {field("Notification message", notify, setNotify, "Message to send")}
                  {condition && (
                    <Text style={hint}>
                      {"Use {{output}} to include check output. Keep secrets out of notifications."}
                    </Text>
                  )}
                </>
              )}
            </View>
          </View>
        </View>
        <Text style={hint}>
          Commands run on the daemon host. Each argument is passed literally. Only save trusted commands.
        </Text>
        {!!(blocked || error) && (
          <Text selectable style={{ color: c.statusDanger, fontSize: body }}>
            {blocked || error}
          </Text>
        )}
        <View style={{ ...row, justifyContent: "space-between" }}>
          {deleting ? (
            <>
              <Text style={{ ...label, flexShrink: 1 }}>Delete {id} from Conditional schedules?</Text>
              <View style={row}>
                {button("Keep job", () => setDeleting(false))}
                {button("Confirm delete", () => void submit(true), "danger", !!blocked)}
              </View>
            </>
          ) : (
            <>
              {initial ? (
                button(
                  "Delete job",
                  () => {
                    setError("");
                    setDeleting(true);
                  },
                  "danger",
                  !!blocked,
                )
              ) : (
                <Text style={hint}>New jobs start active.</Text>
              )}
              {button(initial ? "Save changes" : "Create job", () => void submit(), "primary", !!blocked)}
            </>
          )}
        </View>
      </View>
    </ScrollView>
  );
}
