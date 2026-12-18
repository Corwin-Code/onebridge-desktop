import { useEffect, useState, type ReactNode } from "react";
import { useUpdate } from "@/contexts/UpdateContext";
import { downloadsUrl } from "@/lib/updater";
import { AvatarEditor } from "./Avatar";
import { invoke } from "@tauri-apps/api/core";
import * as Select from "@radix-ui/react-select";
import { shortcuts, keyText, shell } from "./Preferences";
import {
  ArrowUpRight,
  UserRound,
  Monitor,
  History,
  Laptop,
  ChevronDown,
  Sun,
  Moon,
  Copy,
} from "lucide-react";
import {
  call,
  compact,
  tools,
  type Desktop,
  type SettingsTab,
  type Snapshot,
} from "../OneBridgeExperience";

export function restoreSnapshot(d: Desktop, s: Snapshot) {
  const { t } = d;
  if ((s.route === "onebridge" || d.managed(s.tool)) && !d.requireLogin())
    return;
  d.confirm(
    t("恢复此快照？", "Restore snapshot?"),
    compact[s.tool] +
      " · " +
      stamp(s.created, d) +
      "\n" +
      t(
        "当前配置会先自动归档。恢复直连配置时使用新签发的设备密钥。",
        "The current file is saved first. A restored OneBridge configuration gets a new key.",
      ),
    t("确认恢复", "Restore"),
    async () => {
      if (
        s.route === "onebridge" &&
        !d.models(s.tool).some((m) => m.model_id === s.model)
      )
        throw Error("快照中的模型暂不可用");
      if (d.managed(s.tool)) await d.detach(s.tool);
      const r = await call<{ model?: string }>("restore_snapshot", {
        tool: s.tool,
        id: s.id,
      });
      if (s.route === "onebridge" && r.model)
        await d.write(s.tool, r.model, false, false);
    },
  );
}

function stamp(value: string, d: Desktop) {
  return new Date(value).toLocaleString(d.prefs.language, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ob-line">
      <span>{label}</span>
      {children}
    </div>
  );
}

function Dropdown<T extends string>({
  label,
  entries,
  value,
  onChange,
}: {
  label: string;
  entries: Array<[T, string]>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <Select.Root value={value} onValueChange={onChange}>
      <Select.Trigger aria-label={label} className="v-trigger">
        <Select.Value />
        <ChevronDown size={14} />
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          className="ob-v3 v-options"
          position="popper"
          sideOffset={4}
          collisionPadding={12}
        >
          <Select.Viewport>
            {entries.map(([id, name]) => (
              <Select.Item className="v-option" key={id} value={id}>
                <Select.ItemText>{name}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

function Nickname({ d, label }: { d: Desktop; label: string }) {
  const { prefs, t } = d;
  const [draft, edit] = useState<string>();
  const [saving, setSaving] = useState(false);
  async function save() {
    if (draft === undefined || saving) return;
    const name = draft.trim();
    edit(undefined);
    if (name === prefs.user.nickname) return;
    if (
      name.length > 32 ||
      !/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._·-]*$/u.test(name)
    ) {
      d.notify(
        t(
          "昵称需以文字或数字开头，最多 32 个字符",
          "Start with a letter or number. Up to 32 characters.",
        ),
      );
      return;
    }
    setSaving(true);
    try {
      await prefs.setUser("nickname", name);
    } catch {
      d.notify(t("昵称未保存，请重试", "Name not saved. Try again."));
    } finally {
      setSaving(false);
    }
  }
  return (
    <input
      className="ob-nickname"
      aria-label={label}
      placeholder={d.local?.email?.split("@")[0]}
      maxLength={32}
      disabled={saving}
      value={draft ?? prefs.user.nickname}
      onChange={(e) => edit(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape" && draft !== undefined) {
          e.stopPropagation();
          e.preventDefault();
          edit(undefined);
        }
      }}
    />
  );
}

function Account({ d }: { d: Desktop }) {
  const { devices, workspace: w, signed, local, t } = d;
  const current = tools.filter(
    (tool) => !!d.binding(tool) && d.connected(tool),
  );
  const bound = signed && !!current.length;
  const groups = [...new Set(devices.map((b) => b.installation_id))].map((id) =>
    devices.filter((b) => b.installation_id === id),
  );
  function rotate() {
    d.confirm(
      t("确认轮换本机密钥？", "Rotate this device’s keys?"),
      t(
        "将为已接通的工具逐个签发新密钥，更新本机配置并作废旧密钥。其他设备不受影响。",
        "Each connected tool will get a new key. The old keys will stop working on this device only.",
      ),
      t("确认轮换", "Rotate keys"),
      async () => {
        for (const tool of current) await d.write(tool, w[tool]?.model, true);
      },
    );
  }
  const here = (list: typeof devices) =>
    list.some(
      (b) =>
        !b.installation_id ||
        b.installation_id === w.installation ||
        w[b.tool]?.binding === b.binding_id,
    );
  function revoke(list: typeof devices) {
    if (here(list) || !w.installation) return;
    d.confirm(
      t("撤销此设备？", "Revoke device?"),
      t(
        "此设备上的以下工具将断开连接。其他设备不受影响。",
        "Only these tools on this device will be disconnected.",
      ) +
        " " +
        list.map((b) => compact[b.tool]).join(" · "),
      t("确认撤销", "Revoke"),
      async () => {
        for (const b of list) {
          await call("revoke", { id: b.binding_id });
        }
      },
    );
  }

  const { prefs: p } = d;
  useEffect(() => {
    if (signed) void p.refreshProfile();
  }, [signed, p.refreshProfile]);
  const avatar = t("头像", "Avatar");
  const nick = t("昵称", "Nickname");
  return (
    <>
      {signed ? (
        <>
          <Field label={avatar}>
            <AvatarEditor key={p.user.key} d={d} />
          </Field>
          <Field label={nick}>
            <Nickname key={p.user.key} d={d} label={nick} />
          </Field>
          <Field label={t("登录邮箱", "Email")}>
            <span className="ob-truncate" title={local?.email}>
              {local?.email}
            </span>
            <button
              className="v-link"
              onClick={() => d.open({ kind: "login" })}
            >
              {t("切换账号", "Switch account")}
            </button>
          </Field>
        </>
      ) : (
        <Field label={t("未登录", "Signed out")}>
          <button
            className="v-btn teal"
            onClick={() => d.open({ kind: "login" })}
          >
            {t("登录", "Sign in")}
          </button>
        </Field>
      )}
      <ThemePicker d={d} />
      <Field label={t("当前设备", "Device")}>
        <span>{local?.device_name || t("本机", "This device")}</span>
      </Field>
      <Field label={t("系统钥匙串", "System keychain")}>
        <span className={local?.keychain ? "v-green" : ""}>
          {local?.keychain ? t("已就绪", "Ready") : t("不可用", "Unavailable")}
        </span>
      </Field>
      <div className="v-between">
        <h3>{t("本机专属密钥", "Device keys")}</h3>
        {bound && (
          <button className="v-link" disabled={d.busy} onClick={rotate}>
            {t("轮换本机密钥", "Rotate device keys")}
          </button>
        )}
      </div>
      {bound ? (
        current.map((tool) => (
          <Field label={compact[tool]} key={tool}>
            <code>{w[tool]?.masked ?? "••••••••"}</code>
            <button
              className="v-link"
              disabled={d.busy || !w[tool]?.masked}
              onClick={() =>
                void d.run(
                  () =>
                    call<void>("copy_key", {
                      tool,
                      expected: d.binding(tool)?.binding_id,
                    }),
                  t("已复制到剪贴板", "Copied"),
                )
              }
            >
              <Copy size={13} />
              {t("复制", "Copy")}
            </button>
          </Field>
        ))
      ) : (
        <p>
          {t(
            "接通工具后自动签发。",
            "Keys are issued when you connect a tool.",
          )}
        </p>
      )}
      <h3>{t("已登录设备", "Signed-in devices")}</h3>
      {!groups.length ? (
        <p>{t("暂无已绑定设备", "No connected devices")}</p>
      ) : (
        groups.map((list) => {
          const first = list[0],
            mine = here(list);
          const last = list
            .map((b) => b.last_used_at)
            .filter(Boolean)
            .sort()
            .at(-1);
          return (
            <div className="ob-line" key={first.installation_id}>
              <div>
                <b>
                  {(mine ? local?.device_name : first.label) ||
                    "OneBridge Desktop"}
                </b>{" "}
                {mine && (
                  <small className="v-pill positive">
                    {t("当前", "Current")}
                  </small>
                )}
                <p>
                  {list.map((b) => compact[b.tool]).join(" · ")}
                  {last && " · " + stamp(last, d)}
                </p>
              </div>
              {mine || !w.installation ? (
                <span>—</span>
              ) : (
                <button
                  className="v-link ob-danger"
                  disabled={d.busy}
                  onClick={() => revoke(list)}
                >
                  {t("撤销", "Revoke")}
                </button>
              )}
            </div>
          );
        })
      )}
    </>
  );
}

function Snapshots({ d }: { d: Desktop }) {
  const { workspace: w, t } = d;
  const reason = (s: Snapshot) =>
    ({
      connect: t("接通前", "Before connection"),
      disconnect: t("断开前", "Before disconnect"),
      update: t("更新前", "Before update"),
      switch: t("切换前", "Before switch"),
    })[s.reason] ?? t("自动保存", "Automatic");

  return (
    <>
      <p>
        {t(
          "写入或切换配置前自动备份。恢复时会先保存当前配置。",
          "Automatic backups are made before every change, including restores.",
        )}
      </p>
      {w.snapshots?.length ? (
        w.snapshots.map((s) => (
          <div className="ob-line" key={s.id}>
            <div>
              <b>{compact[s.tool]}</b> <code>{d.path(s.tool)}</code>
              <p>
                {stamp(s.created, d)} · {reason(s)}
              </p>
            </div>
            <button
              className="v-btn"
              disabled={d.busy}
              onClick={() => restoreSnapshot(d, s)}
            >
              {t("恢复此快照", "Restore snapshot")}
            </button>
          </div>
        ))
      ) : (
        <p className="v-empty">{t("暂无快照", "No snapshots yet")}</p>
      )}
    </>
  );
}

function ThemePicker({ d }: { d: Desktop }) {
  const { t, prefs: p } = d;
  const modes = [
    ["system", Monitor, t("跟随系统", "System")],
    ["light", Sun, t("浅色", "Light")],
    ["dark", Moon, t("深色", "Dark")],
  ] as const;
  return (
    <>
      <Field label={t("主题", "Theme")}>
        <div
          className="v-segments ob-theme"
          role="group"
          aria-label={t("主题", "Theme")}
        >
          {modes.map(([id, Icon, name]) => (
            <button
              key={id}
              aria-pressed={p.theme === id}
              title={name}
              aria-label={name}
              onClick={() => p.setTheme(id)}
            >
              <Icon size={15} />
            </button>
          ))}
        </div>
      </Field>
    </>
  );
}

function VersionCheck({ d }: { d: Desktop }) {
  const { t } = d;
  const { checkUpdate, release, hasUpdate, isChecking } = useUpdate();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Field label={t("应用更新", "App updates")}>
        <button
          className="v-link"
          disabled={isChecking}
          onClick={() => {
            setFailed(false);
            void checkUpdate().catch(() => setFailed(true));
          }}
        >
          {isChecking
            ? t("正在检查…", "Checking…")
            : t("手动检查更新", "Check for updates")}
        </button>
      </Field>
      {failed && (
        <p role="alert" className="v-orange">
          {t(
            "暂时无法检查更新，请稍后重试",
            "Could not check for updates. Try later.",
          )}
        </p>
      )}
      {release && (
        <div role="status" className="ob-release">
          <strong>
            {hasUpdate
              ? t("发现新版本", "Update available")
              : t("已是最新版本", "Up to date")}{" "}
            · v{hasUpdate ? release.latest_version : release.current_version}
          </strong>
          {hasUpdate && (
            <>
              <p>{release.highlights.join(" ")}</p>
              <button
                className="v-link"
                onClick={() => void d.web(downloadsUrl)}
              >
                {t("前往官网下载", "Download from OneBridge")}
                <ArrowUpRight size={13} />
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}

function AppSettings({ d }: { d: Desktop }) {
  const { t, prefs: p } = d;
  const [boot, setBoot] = useState<boolean>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    void shell<boolean>("autostart")
      .then((value) => {
        if (active) setBoot(value);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, []);
  const launch = t("开机自动启动", "Launch at login");
  const tray = t("在顶部菜单栏显示快捷图标", "Show menu bar icon");
  const shortcut = t("快捷指令面板快捷键", "Command shortcut");
  return (
    <>
      <Field label={tray}>
        <button
          className="v-link"
          onClick={async () => {
            const shown =
              p.visible &&
              (await shell<boolean>("preview_widget").catch(() => false));
            if (!shown) d.open({ kind: "widget" });
          }}
        >
          {t("预览", "Preview")}
        </button>
        <button
          role="switch"
          aria-label={tray}
          aria-checked={p.visible}
          className="ob-toggle"
          disabled={d.busy}
          onClick={() => void d.run(() => p.toggleTray(!p.visible))}
        />
      </Field>
      <Field label={launch}>
        {failed && <span>{t("不可用", "Unavailable")}</span>}
        <button
          role="switch"
          aria-label={launch}
          aria-checked={!!boot}
          className="ob-toggle"
          disabled={d.busy || boot === undefined}
          onClick={() =>
            void d.run(async () => {
              await invoke("set_auto_launch", { enabled: !boot });
              const actual = await shell<boolean>("autostart");
              setBoot(actual);
              if (actual === boot) throw Error("无法更新启动设置");
            })
          }
        />
      </Field>
      <Field label={shortcut}>
        <Dropdown
          label={shortcut}
          entries={shortcuts.map((key) => [
            key,
            keyText[key] || t("关闭", "Off"),
          ])}
          value={p.shortcut}
          onChange={(key) => void d.run(() => p.bind(key))}
        />
      </Field>
      {!p.globalReady && p.shortcut !== "off" && (
        <p>
          {t(
            "当前快捷键仅在应用内可用，可尝试其他组合。",
            "This shortcut works only in the app. Try a different combination.",
          )}
        </p>
      )}
      <VersionCheck d={d} />
    </>
  );
}

export function Settings({
  d,
  initial,
}: {
  d: Desktop;
  initial?: SettingsTab;
}) {
  const { t } = d;
  const [tab, select] = useState<SettingsTab>(initial ?? "account");
  const tabs = [
    ["account", UserRound, t("账户", "Account"), Account],
    ["snapshots", History, t("配置快照", "Snapshots"), Snapshots],
    ["desktop", Laptop, t("桌面应用", "Desktop app"), AppSettings],
  ] as const;
  const [, , label, Section] = tabs.find(([id]) => id === tab) ?? tabs[0];
  return (
    <div className="ob-settings">
      <nav aria-label={t("设置", "Settings")}>
        {tabs.map(([id, Icon, name]) => (
          <button key={id} aria-pressed={tab === id} onClick={() => select(id)}>
            <Icon size={16} />
            {name}
          </button>
        ))}
      </nav>
      <section key={tab}>
        <h2>{label}</h2>
        <Section d={d} />
      </section>
    </div>
  );
}
