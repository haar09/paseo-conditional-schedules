import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { changeRpc, nativeRpc, saveNativeRpc, type Draft, type Script } from "../shared/rpc";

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
type Kind = "Notification" | "Command" | "Paseo schedule" | "Code" | "Prompt";
type Variable = { key: string; value: string; saved: boolean; removed: boolean };
const languages = { python: "Python", javascript: "JavaScript", bash: "Bash" } as const;
const samples = { python: 'print("ready")', javascript: 'console.log("ready")', bash: "echo ready" };
const blankScript: Script = { language: "python", code: "" };

export function Editor({ theme, layout, session: { revision, initial }, blocked, close }: Props) {
  const change = useRpc(changeRpc);
  const [id, setId] = useState(initial?.id ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [cron, setCron] = useState(initial?.cron ?? "0 * * * *");
  const [timezone, setTimezone] = useState(initial?.timezone ?? "UTC");
  const [cwd, setCwd] = useState(initial?.cwd ?? "");
  const [timeout, setTimeoutText] = useState(String(initial?.timeoutSeconds ?? 300));
  const [check, setCheck] = useState(initial?.check ?? [""]);
  const [testMode, setTestMode] = useState<"Always" | "Run a check" | "Inline code">(
    initial?.script ? "Inline code" : !initial || initial.check ? "Run a check" : "Always",
  );
  const condition = testMode !== "Always";
  const [testScript, setTestScript] = useState(initial?.script ?? blankScript);
  const [capture, setCapture] = useState(initial?.captureOutput ?? false);
  const [variables, setVariables] = useState<Variable[]>(() =>
    (initial?.envKeys ?? []).map((key) => ({ key, value: "", saved: true, removed: false })),
  );
  function updateVariable(index: number, patch: Partial<Variable>) {
    setVariables((prev) => prev.map((v, i) => (i === index ? { ...v, ...patch } : v)));
  }
  const [onChange, setOnChange] = useState(initial?.onChange ?? false);
  const a = initial?.action;
  const [kind, setKind] = useState<Kind>(
    a && "command" in a
      ? "Command"
      : a && "schedule" in a
        ? "Paseo schedule"
        : a && "prompt" in a
          ? "Prompt"
          : a && "script" in a
            ? "Code"
            : "Notification",
  );
  const [prompt, setPrompt] = useState(a && "prompt" in a ? a.prompt : "");
  const [provider, setProvider] = useState(a && "prompt" in a ? a.provider : "");
  const [actionScript, setActionScript] = useState(a && "script" in a ? a.script : blankScript);
  const [command, setCommand] = useState(a && "command" in a ? a.command : [""]);
  const [schedule, setSchedule] = useState(a && "schedule" in a ? a.schedule : "");
  const [notify, setNotify] = useState(a && "notify" in a ? a.notify : "");
  const [linked, setLinked] = useState(initial?.linkedSchedule ?? "");
  const persistedTarget = a && "schedule" in a ? a.schedule : initial?.linkedSchedule;
  const target = kind === "Paseo schedule" ? schedule.trim() : kind === "Code" ? linked.trim() : "";
  const canEditPrompt = !!initial && !!target && target === persistedTarget;
  const readNative = useRpc(nativeRpc);
  const writeNative = useRpc(saveNativeRpc);
  const [previous, setPrevious] = useState<string | null>(null);
  const [nativeText, setNativeText] = useState("");
  const [nativeMessage, setNativeMessage] = useState("");
  const dirtyPrompt = canEditPrompt && previous !== null && previous !== nativeText;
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
  async function nativePrompt(save: boolean) {
    if (!canEditPrompt || busy || blocked || deleting) return;
    setBusy(true);
    setNativeMessage("");
    try {
      if (save && previous !== null) {
        const result = await writeNative({ id, previous, prompt: nativeText.trim() });
        if (result.ok) {
          setPrevious(nativeText.trim());
          setNativeText(nativeText.trim());
        }
        setNativeMessage(result.message);
      } else {
        const result = await readNative({ id });
        setPrevious(result.prompt);
        setNativeText(result.prompt);
      }
    } catch (e) {
      setNativeMessage(e instanceof Error ? e.message : "Could not access the schedule prompt.");
    } finally {
      setBusy(false);
    }
  }
  function validate() {
    if (dirtyPrompt) return "Save or discard the linked prompt changes first.";
    if (kind === "Code" && linked.trim() && !validId.test(linked.trim()))
      return "Enter a valid linked schedule ID.";
    if (!validId.test(id))
      return "Use 1–80 letters, digits, hyphens or underscores for the job ID. Start with a letter or digit.";
    if (name.trim().length > 100) return "Use at most 100 characters for the display name.";
    if (cron.trim().split(/\s+/).length !== 5) return "Use a five-field cron expression.";
    if (!/^\d+$/.test(timeout) || Number(timeout) < 1 || Number(timeout) > 86400)
      return "Timeout must be between 1 and 86400 seconds.";
    if (testMode === "Run a check" && !check[0]?.trim()) return "Enter a check executable or select Always.";
    if (testMode === "Inline code" && !testScript.code.trim()) return "Enter code for the check.";
    if (kind === "Code" && !actionScript.code.trim()) return "Enter code for the action.";
    if (kind === "Prompt" && (!prompt.trim() || !provider.trim())) return "Enter a provider and a prompt.";
    const keys = new Set<string>();
    for (const v of variables) {
      if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(v.key))
        return "Use letters, digits and underscores for variable names. Start with a letter or underscore.";
      if (keys.has(v.key)) return "Each environment variable must have a unique name.";
      if (!v.saved && !v.value) return "Enter a secret value or remove the empty variable.";
      keys.add(v.key);
    }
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
      kind === "Code"
        ? { script: actionScript }
        : kind === "Prompt"
          ? { prompt: prompt.trim(), provider: provider.trim() }
          : kind === "Command"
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
      ...(testMode === "Inline code"
        ? { script: testScript, onChange }
        : condition
          ? { check, onChange }
          : {}),
      captureOutput: capture,
      ...(kind === "Code" && linked.trim() ? { linkedSchedule: linked.trim() } : {}),
      action,
    };
    const env = Object.fromEntries(
      variables.filter((v) => v.removed || v.value).map((v) => [v.key, v.removed ? null : v.value]),
    );
    setError("");
    setBusy(true);
    try {
      const result = await change(
        remove
          ? { op: "delete", id, revision }
          : {
              op: initial ? "update" : "create",
              id,
              revision,
              job,
              ...(Object.keys(env).length ? { env } : {}),
            },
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
  function input(
    title: string,
    value: string,
    set: (v: string) => void,
    placeholder = "",
    locked = false,
    mode: "plain" | "secret" | "code" | "prompt" = "plain",
  ) {
    const multiline = mode === "code" || mode === "prompt";
    return (
      <TextInput
        accessibilityLabel={title}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        autoComplete="off"
        secureTextEntry={mode === "secret"}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        editable={!locked && !busy && !deleting}
        value={value}
        onChangeText={set}
        placeholder={placeholder}
        placeholderTextColor={c.foregroundMuted}
        style={{
          color: locked ? c.foregroundMuted : c.foreground,
          fontSize: mode === "code" ? (theme.fontSize?.code ?? sm) : body,
          ...(mode === "code"
            ? {
                fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
                lineHeight: Math.round((theme.fontSize?.code ?? sm) * 1.5),
              }
            : {}),
          ...(multiline ? { height: mode === "code" ? 156 : 108 } : {}),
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
  function scriptFields(title: string, script: Script, set: (s: Script) => void) {
    return (
      <View style={{ gap: 8 }}>
        <View style={row}>
          {(Object.keys(languages) as Script["language"][]).map((language) =>
            button(
              languages[language],
              () => set({ ...script, language }),
              language === script.language ? "selected" : "default",
            ),
          )}
        </View>
        {input(
          title,
          script.code,
          (code) => set({ ...script, code }),
          samples[script.language],
          false,
          "code",
        )}
      </View>
    );
  }
  function toggle(title: string, value: boolean, set: (b: boolean) => void) {
    return (
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: value }}
        disabled={busy || deleting}
        onPress={() => set(!value)}
        style={row}
      >
        <Icon name={value ? "SquareCheck" : "Square"} size={18} color={c.foreground} />
        <Text style={{ ...label, flex: 1 }}>{title}</Text>
      </Pressable>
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
                {(["Always", "Run a check", "Inline code"] as const).map((item) =>
                  button(item, () => setTestMode(item), testMode === item ? "selected" : "default"),
                )}
              </View>
              {condition ? (
                <>
                  <Text style={hint}>Exit 0 triggers the action. Exit 1 skips it. Other codes fail.</Text>
                  {testMode === "Inline code"
                    ? scriptFields("Check code", testScript, setTestScript)
                    : argv("Check", check, setCheck)}
                  {toggle("Only when output changes", onChange, setOnChange)}
                </>
              ) : (
                <Text style={hint}>Run the action every time this job is due.</Text>
              )}
            </View>
            <View style={{ ...card, ...grow }}>
              {heading("Zap", "Action")}
              <View style={row}>
                {(["Notification", "Command", "Code", "Paseo schedule", "Prompt"] as const).map((item) =>
                  button(item, () => setKind(item), kind === item ? "selected" : "default"),
                )}
              </View>
              {kind === "Code" ? (
                <>
                  {scriptFields("Action code", actionScript, setActionScript)}
                  {condition && (
                    <Text selectable style={hint}>
                      Read the check output from CONDITIONAL_OUTPUT.
                    </Text>
                  )}
                  {field("Linked schedule", linked, setLinked, "Optional schedule ID")}
                  <Text style={hint}>
                    Link an existing schedule to edit its prompt. Your code must still trigger it.
                  </Text>
                </>
              ) : kind === "Prompt" ? (
                <>
                  {field("Provider", provider, setProvider, "codex or codex/model")}
                  <Text style={label}>Prompt</Text>
                  {input("Prompt text", prompt, setPrompt, "Instructions for the agent", false, "prompt")}
                  <Text style={hint}>
                    {
                      "The prompt goes to the agent provider. Only include trusted, non-sensitive check output via {{output}}."
                    }
                  </Text>
                </>
              ) : kind === "Command" ? (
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
          {!!target && (
            <View style={card}>
              <View style={{ ...row, justifyContent: "space-between" }}>
                {heading("Bot", "Linked schedule prompt")}
                {canEditPrompt &&
                  previous === null &&
                  button("Load prompt", () => void nativePrompt(false), "default", !!blocked)}
              </View>
              <Text selectable style={hint}>
                {target}
              </Text>
              {canEditPrompt ? (
                previous !== null && (
                  <>
                    {input("Linked prompt", nativeText, setNativeText, "Schedule prompt", false, "prompt")}
                    <Text style={hint}>
                      Saving this prompt updates the native Paseo schedule immediately and separately from
                      this job.
                    </Text>
                    <View style={row}>
                      {button(
                        "Save prompt",
                        () => void nativePrompt(true),
                        "primary",
                        !!blocked || !dirtyPrompt || !nativeText.trim(),
                      )}
                      {button("Discard", () => {
                        setPrevious(null);
                        setNativeText("");
                        setNativeMessage("");
                      })}
                    </View>
                  </>
                )
              ) : (
                <Text style={hint}>Save and reopen this job to edit the linked prompt.</Text>
              )}
              {canEditPrompt && !!nativeMessage && (
                <Text selectable style={hint}>
                  {nativeMessage}
                </Text>
              )}
            </View>
          )}
          <View style={card}>
            <View style={{ ...row, justifyContent: "space-between" }}>
              {heading("KeyRound", "Environment variables")}
              {button("Add variable", () =>
                setVariables((prev) => [...prev, { key: "", value: "", saved: false, removed: false }]),
              )}
            </View>
            <Text style={hint}>
              Saved values stay hidden. Leave the value blank to keep it. Trusted code can read these
              variables.
            </Text>
            {variables.map((v, i) => (
              <View key={i} style={{ ...columns, alignItems: compact ? "stretch" : "center" }}>
                <View style={grow}>
                  {input(
                    "Variable name " + (i + 1),
                    v.key,
                    (key) => updateVariable(i, { key }),
                    "VARIABLE_NAME",
                    v.saved,
                  )}
                </View>
                <View style={grow}>
                  {v.removed ? (
                    <Text style={{ ...hint, color: c.statusDanger }}>Removed on save</Text>
                  ) : (
                    input(
                      "Secret value " + (i + 1),
                      v.value,
                      (value) => updateVariable(i, { value }),
                      v.saved ? "Saved · enter to replace" : "Secret value",
                      false,
                      "secret",
                    )
                  )}
                </View>
                <View style={row}>
                  {button(
                    v.removed ? "Undo" : "Remove",
                    () =>
                      v.saved
                        ? updateVariable(i, { removed: !v.removed })
                        : setVariables((prev) => prev.filter((_, index) => index !== i)),
                    v.removed ? "default" : "danger",
                  )}
                </View>
              </View>
            ))}
          </View>
          <View style={card}>
            {heading("History", "Run history")}
            {toggle("Capture standard output and errors", capture, setCapture)}
            <Text style={hint}>
              Captured logs can contain sensitive data even after redaction. Leave this off for status and
              timing only.
            </Text>
          </View>
          <Text selectable style={hint}>
            Use CONDITIONAL_STATE_DIR for files that must persist between runs. Code and commands run on the
            daemon host. Save only trusted jobs.
          </Text>
        </View>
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
