import { KeyRound, Monitor, History } from "lucide-react";
import {
  call,
  compact,
  tools,
  type Desktop,
  type Tool,
  type Snapshot,
} from "../OneBridgeExperience";

export function Security({ d }: { d: Desktop }) {
  const { devices, workspace: w, signed, local, t } = d;
  const current = tools.filter(
    (tool) => !!d.binding(tool) && d.connected(tool),
  );
  const bound = signed && !!current.length;
  const groups = [...new Set(devices.map((b) => b.installation_id))].map((id) =>
    devices.filter((b) => b.installation_id === id),
  );
  const time = (s: string) =>
    new Date(s).toLocaleString(t("zh-CN", "en-US"), {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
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
  function revoke(list: typeof devices) {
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
          if (w[b.tool]?.binding === b.binding_id) await d.detach(b.tool);
          else await call("revoke", { id: b.binding_id });
        }
      },
    );
  }
  function restore(s: Snapshot) {
    if ((s.route === "onebridge" || d.managed(s.tool)) && !d.requireLogin())
      return;
    d.confirm(
      t("恢复此快照？", "Restore snapshot?"),
      compact[s.tool] +
        " · " +
        time(s.created) +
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
  const reason = (s: Snapshot) =>
    ({
      connect: t("接通前", "Before connection"),
      disconnect: t("断开前", "Before disconnect"),
      update: t("更新前", "Before update"),
      switch: t("切换前", "Before switch"),
    })[s.reason] ?? t("自动保存", "Automatic");
  const mine = (tool: Tool) => w[tool]?.masked;
  return (
    <>
      <div className="v-grid v-security">
        <section className="v-card v-box">
          <div>
            <div className="v-between">
              <h2>{t("本机设备与专属密钥", "Local device & keys")}</h2>
              <span className={"v-pill " + (bound ? "positive" : "")}>
                {bound ? t("已安全绑定", "Bound") : t("未绑定", "Unbound")}
              </span>
            </div>
            <p>
              {t(
                "系统钥匙串保护登录凭据与快照。密钥轮换只更新本机已接通的工具。",
                "The system keychain protects sessions and snapshots. Rotation affects this device only.",
              )}
            </p>
          </div>
          <dl>
            <div>
              <dt>{t("当前设备", "Device")}</dt>
              <dd>{local?.device_name || t("本机", "This device")}</dd>
            </div>
            <div>
              <dt>{t("绑定账号", "Account")}</dt>
              <dd>
                {signed
                  ? local?.email || t("已登录", "Signed in")
                  : t("未登录", "Signed out")}
              </dd>
            </div>
            <div>
              <dt>{t("系统钥匙串", "System keychain")}</dt>
              <dd className={local?.keychain ? "v-green" : ""}>
                {local?.keychain
                  ? t("已就绪", "Ready")
                  : t("不可用", "Unavailable")}
              </dd>
            </div>
            {bound ? (
              current.map((tool) => (
                <div key={tool}>
                  <dt>{compact[tool]}</dt>
                  <dd className="v-mono">{mine(tool) ?? "••••••••"}</dd>
                </div>
              ))
            ) : (
              <div>
                <dt>{t("本机密钥", "Device key")}</dt>
                <dd>{t("未签发", "None")}</dd>
              </div>
            )}
          </dl>
          {signed ? (
            <button
              className="v-btn orange"
              disabled={!bound || d.busy}
              onClick={rotate}
            >
              <KeyRound />
              {t("轮换本机密钥", "Rotate device keys")}
            </button>
          ) : (
            <button
              className="v-btn teal"
              onClick={() => d.open({ kind: "login" })}
            >
              {t("登录并管理设备", "Sign in to manage devices")}
            </button>
          )}
        </section>
        <section className="v-card v-box">
          <div className="v-between">
            <h2>{t("已绑定设备", "Connected devices")}</h2>
            <span>
              {groups.length} {t("台设备", "devices")}
            </span>
          </div>
          {!groups.length ? (
            <div className="v-empty">
              <Monitor size={19} />
              {signed
                ? t(
                    "尚未绑定设备，请在「我的工具」接通。",
                    "Connect a tool to bind this device.",
                  )
                : t(
                    "登录后可查看和撤销已授权的设备。",
                    "Sign in to manage devices.",
                  )}
            </div>
          ) : (
            <div className="v-stack">
              {groups.map((list) => {
                const first = list[0],
                  here =
                    first.installation_id === w.installation ||
                    list.some((b) => b.binding_id === w[b.tool]?.binding);
                const last = list
                  .map((b) => b.last_used_at)
                  .filter(Boolean)
                  .sort()
                  .at(-1);
                return (
                  <div
                    className="v-device v-between"
                    key={first.installation_id}
                  >
                    <div>
                      <b>
                        {here
                          ? local?.device_name
                          : first.label || "OneBridge Desktop"}
                      </b>{" "}
                      {here && <small>{t("本机", "This device")}</small>}
                      <p>
                        {list.map((b) => compact[b.tool]).join(" · ")}
                        {last && " · " + time(last)}
                      </p>
                    </div>
                    <button
                      className="v-link"
                      disabled={d.busy}
                      onClick={() => revoke(list)}
                    >
                      {t("撤销", "Revoke")}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <p>
            {t(
              "每台设备独立签发密钥，撤销不会影响其他电脑。",
              "Revoking a device does not affect other computers.",
            )}
          </p>
        </section>
      </div>
      <section className="v-card">
        <div className="v-card-heading">
          <h2>{t("本机配置快照与一键还原", "Configuration snapshots")}</h2>
          <p>
            {t(
              "每次写入或切换线路前自动归档原配置文件，随时可无损回滚。",
              "A copy is saved before writing or switching routes.",
            )}
          </p>
        </div>
        {!w.snapshots?.length ? (
          <div className="v-empty">
            <History size={18} />
            {t(
              "暂无快照，首次写入配置时将自动保存。",
              "Snapshots appear after your first configuration change.",
            )}
          </div>
        ) : (
          w.snapshots.map((s) => (
            <div className="v-between v-snapshot" key={s.id}>
              <div>
                <b>{compact[s.tool]}</b> <code>{d.path(s.tool)}</code>
                <p>
                  {time(s.created)} · {reason(s)}
                </p>
              </div>
              <button
                className="v-btn"
                disabled={d.busy}
                onClick={() => restore(s)}
              >
                {t("恢复此快照", "Restore snapshot")}
              </button>
            </div>
          ))
        )}
      </section>
    </>
  );
}
