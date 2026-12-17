import { useEffect, useState } from "react";
import { Blocks, Check, Copy, Plus } from "lucide-react";
import {
  skillsApi,
  type InstalledSkill,
  type UnmanagedSkill,
} from "@/lib/api/skills";
import { mcpApi } from "@/lib/api/mcp";
import { promptsApi, type Prompt } from "@/lib/api/prompts";
import type { McpServer } from "@/types";
import {
  appId,
  call,
  compact,
  names,
  tools,
  type Tool,
  type Desktop,
} from "../OneBridgeExperience";

export function Providers({ d }: { d: Desktop }) {
  const { t } = d;
  const [tool, setTool] = useState<Tool>("claude_code");
  const active = d.managed(tool)
    ? "onebridge"
    : (d.workspace[tool]?.route ?? "official");
  const official = {
    claude_code: ["Anthropic Official", "https://api.anthropic.com"],
    codex_cli: ["OpenAI Official", "https://api.openai.com/v1"],
    workbuddy: ["WorkBuddy", t("官方默认配置", "Default configuration")],
  }[tool];
  const cards = [
    {
      id: "onebridge",
      name: t("OneBridge 极速直连", "OneBridge direct"),
      url:
        (d.local?.origin ?? "https://api.onebridge.site") +
        (tool === "claude_code" ? "" : "/v1"),
      tag: t("推荐", "Recommended"),
      desc: t(
        "使用账户余额按量计费，密钥仅用于本机。",
        "Pay as you go with a device-specific key.",
      ),
    },
    {
      id: "official",
      name: official[0],
      url: official[1],
      tag: t("官方线路", "Official"),
      desc: t(
        "恢复原生配置，使用工具自己的登录方式。",
        "Restore native settings and sign in with the tool.",
      ),
    },
    ...(d.workspace.providers ?? [])
      .filter((p) => p.tool === tool)
      .map((p) => ({
        ...p,
        tag: t("自备 Key", "Personal key"),
        desc: p.model,
      })),
  ];
  function change(id: string, name: string) {
    if ((d.managed(tool) || id === "onebridge") && !d.requireLogin()) return;
    d.confirm(
      t("切换线路", "Switch route"),
      names[tool] +
        " → " +
        name +
        "\n" +
        t(
          "将先保存本机配置快照。切换后请重新打开对应工具。",
          "Save a snapshot before switching. Restart the tool afterwards.",
        ),
      t("确认切换", "Switch"),
      async () => {
        if (id === "onebridge") {
          const model = d.selected(tool)?.model_id;
          if (!model) throw Error("暂无可用模型");
          if (active !== "official")
            await call("switch_route", { tool, id: "official" });
          try {
            await d.write(tool, model, false, false);
          } catch (e) {
            if (active !== "official")
              await call("switch_route", { tool, id: active });
            throw e;
          }
        } else {
          if (d.managed(tool)) await d.detach(tool);
          await call("switch_route", { tool, id });
        }
      },
    );
  }
  return (
    <>
      <div className="v-between v-card v-box">
        <div>
          <div className="v-row">
            <h1>{t("线路与自备 Key", "Routes & keys")}</h1>
            <small className="orange">{t("专业模式", "Pro")}</small>
          </div>
          <p>
            {t(
              "在 OneBridge 直连与官方 / 自备 API Key 之间无损切换，切换前自动备份快照。",
              "Switch routes without losing your setup. Each change creates a snapshot.",
            )}
          </p>
        </div>
        <button
          className="v-btn ob-solid"
          onClick={() => d.open({ kind: "provider", tool })}
        >
          <Plus />
          {t("添加自备 Key", "Add a key")}
        </button>
      </div>
      <div
        className="v-segments large"
        role="tablist"
        aria-label={t("选择工具", "Select tool")}
      >
        {tools.map((k) => (
          <button
            role="tab"
            aria-selected={tool === k}
            key={k}
            onClick={() => setTool(k)}
          >
            {names[k]}
          </button>
        ))}
      </div>
      <div className="v-grid v-providers">
        {cards.map((c) => (
          <section
            key={c.id}
            className={"v-card v-route " + (active === c.id ? "current" : "")}
          >
            <div>
              <div className="v-between">
                <div className="v-row">
                  <h3>{c.name}</h3>
                  <small className={c.id === "onebridge" ? "positive" : ""}>
                    {c.tag}
                  </small>
                </div>
                {active === c.id && (
                  <strong className="v-green">
                    {t("● 当前生效", "● Active")}
                  </strong>
                )}
              </div>
              <code>{c.url}</code>
              <p>{c.desc}</p>
            </div>
            <div className="v-between">
              <span>
                {t("写入目标", "Configuration")} · {d.path(tool)}
              </span>
              <button
                className={"v-btn " + (active === c.id ? "muted" : "teal")}
                disabled={d.busy || active === c.id}
                onClick={() => change(c.id, c.name)}
              >
                {active === c.id
                  ? t("已启用", "Enabled")
                  : t("切换至此线路", "Switch to route")}
              </button>
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

export function ProviderForm({ d, tool }: { d: Desktop; tool: Tool }) {
  const { t } = d;
  return (
    <form
      className="v-form"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        void d.run(
          async () => {
            await call("add_provider", { tool, ...Object.fromEntries(form) });
            d.open(null);
            await d.refresh();
          },
          t("线路已添加，可选择启用", "Key saved. Select the route to use it."),
        );
      }}
    >
      <label>
        {t("线路名称", "Name")}
        <input
          name="name"
          required
          maxLength={80}
          placeholder={t("例如：团队专用", "Team")}
        />
      </label>
      <label>
        {t("接口地址", "Base URL")}
        <input
          name="url"
          type="url"
          required
          pattern="https://.+"
          placeholder={
            tool === "claude_code"
              ? "https://api.example.com"
              : "https://api.example.com/v1"
          }
        />
      </label>
      <label>
        {t("模型 ID", "Model ID")}
        <input
          name="model"
          required
          maxLength={128}
          defaultValue={d.selected(tool)?.model_id}
        />
      </label>
      <label>
        API Key
        <input
          type="password"
          name="key"
          required
          autoComplete="off"
          placeholder={t("粘贴自备 Key", "Paste a key")}
        />
      </label>
      <p>
        {t(
          "凭据由系统钥匙串保存，启用时写入本机工具配置。",
          "Saved in the system keychain and written to the tool when enabled.",
        )}
      </p>
      <button className="v-btn teal" disabled={d.busy}>
        {t("保存线路", "Save route")}
      </button>
    </form>
  );
}

function targets(server: McpServer) {
  return tools.filter((tool) => server.apps[appId[tool]]);
}
function lastTargets(server: McpServer) {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem("onebridge.mcp." + server.id) ?? "null",
    );
    if (Array.isArray(saved)) return tools.filter((k) => saved.includes(k));
  } catch {
    /* Use the three supported tools for new entries. */
  }
  return [...tools];
}
function commandLine(raw: string) {
  const tokens = raw.trim().match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g);
  if (
    !tokens ||
    /[\r\n]/.test(raw) ||
    tokens.join(" ").replace(/\s+/g, " ") !== raw.trim().replace(/\s+/g, " ")
  )
    throw Error("请检查启动命令的引号");
  return tokens.map((v) => v.replace(/"([^"]*)"|'([^']*)'/g, "$1$2"));
}

export function ExtensionForm({ d, mcp }: { d: Desktop; mcp: boolean }) {
  const { t } = d;
  const [target, select] = useState<Tool>("claude_code");
  return (
    <form
      className="v-form"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const name = String(data.get("name")).trim(),
          value = String(data.get("value")).trim();
        void d.run(
          async () => {
            if (!name || !value) throw Error("请填写名称与内容");
            const id = crypto.randomUUID();
            if (mcp) {
              const [command, ...args] = commandLine(value);
              if (!command) throw Error("请输入可执行文件");
              await mcpApi.upsertUnifiedServer({
                id,
                name,
                server: { type: "stdio", command, args },
                apps: {
                  claude: false,
                  codex: false,
                  workbuddy: false,
                  gemini: false,
                  opencode: false,
                  openclaw: false,
                  hermes: false,
                  pi: false,
                },
              });
            } else {
              const now = Date.now();
              await promptsApi.upsertPrompt(appId[target], id, {
                id,
                name,
                content: value,
                enabled: false,
                createdAt: now,
                updatedAt: now,
              });
            }
            d.open(null);
          },
          t("已保存，启用后生效", "Saved. Enable to apply."),
        );
      }}
    >
      <label>
        {t("名称", "Name")}
        <input
          name="name"
          required
          maxLength={80}
          placeholder={mcp ? "playwright" : t("例如：代码审阅", "Code review")}
        />
      </label>
      {mcp ? (
        <label>
          {t("启动命令", "Command")}
          <input
            name="value"
            required
            placeholder="npx -y @playwright/mcp@latest"
          />
        </label>
      ) : (
        <>
          <div className="v-segments">
            {tools.map((k) => (
              <button
                type="button"
                key={k}
                aria-pressed={target === k}
                onClick={() => select(k)}
              >
                {compact[k]}
              </button>
            ))}
          </div>
          <label>
            {t("模板内容", "Content")}
            <textarea required name="value" rows={6} />
          </label>
        </>
      )}
      <p>
        {mcp
          ? t(
              "仅添加可信命令。保存后勾选工具即可启用同步。",
              "Only add trusted commands. Select the tools to enable sync.",
            )
          : t(
              "启用前不会改动工具中的提示词。",
              "The template is inactive until enabled.",
            )}
      </p>
      <button className="v-btn teal" disabled={d.busy}>
        {t("保存", "Save")}
      </button>
    </form>
  );
}

type Template = Prompt & { tool: Tool };
export function Extensions({ d }: { d: Desktop }) {
  const { t } = d;
  const [tab, select] = useState("skills");
  const mcp = tab === "mcp";
  const [skills, setSkills] = useState<InstalledSkill[]>([]);
  const [found, discover] = useState<UnmanagedSkill[]>();

  const [servers, setServers] = useState<McpServer[]>([]);
  const [prompts, setPrompts] = useState<Template[]>([]);
  const [failed, fail] = useState(false);
  const [rev, bump] = useState(0);
  useEffect(() => {
    if (d.modal) return;
    let current = true;
    fail(false);
    const read =
      tab === "skills"
        ? skillsApi.getInstalled().then((rows) => {
            if (current) setSkills(rows);
          })
        : mcp
          ? mcpApi.getAllServers().then((rows) => {
              if (current) setServers(Object.values(rows));
            })
          : Promise.all(
              tools.map(async (tool) =>
                Object.values(await promptsApi.getPrompts(appId[tool])).map(
                  (p) => ({ ...p, tool }),
                ),
              ),
            ).then((groups) => {
              if (current) setPrompts(groups.flat());
            });
    void read.catch(() => {
      if (current) fail(true);
    });
    return () => {
      current = false;
    };
  }, [d.modal, mcp, rev, tab]);
  function sync(s: McpServer, next: Tool[]) {
    void d.run(
      async () => {
        const prev = targets(s);
        const all = new Set(next);
        if (!next.length)
          localStorage.setItem("onebridge.mcp." + s.id, JSON.stringify(prev));
        try {
          for (const k of tools)
            if (all.has(k) !== prev.includes(k)) {
              if (k === "codex_cli")
                await call("sync_codex_mcp", {
                  server_id: s.id,
                  enabled: all.has(k),
                });
              else await mcpApi.toggleApp(s.id, appId[k], all.has(k));
            }
        } finally {
          bump((n) => n + 1);
          await d.refresh();
        }
      },
      t("同步设置已更新", "Sync updated"),
    );
  }
  const reload = () => bump((n) => n + 1);
  const entries = prompts.filter(
    (p, i) =>
      prompts.findIndex((q) => p.content === q.content && p.name === q.name) ===
      i,
  );
  function checks(enabled: Tool[], toggle: (tool: Tool) => void) {
    return tools.map((tool) => (
      <button
        key={tool}
        role="checkbox"
        className="v-check"
        disabled={d.busy}
        aria-checked={enabled.includes(tool)}
        onClick={() => toggle(tool)}
      >
        <span>{enabled.includes(tool) && <Check size={12} />}</span>
        {compact[tool]}
      </button>
    ));
  }
  function promptSync(p: Template, tool: Tool, existing?: Template) {
    const enabled = existing?.enabled;
    d.confirm(
      enabled ? t("取消同步", "Disable sync") : t("启用同步", "Enable sync"),
      compact[tool] +
        " · " +
        p.name +
        "\n" +
        t(
          "这将更新该工具的本机提示词文件。",
          "This updates the local prompt file.",
        ),
      t("确认", "Confirm"),
      async () => {
        const app = appId[tool];
        const id = existing?.id ?? crypto.randomUUID();
        if (existing) {
          const current = (await promptsApi.getPrompts(app))[id];
          if (
            !current ||
            current.name !== p.name ||
            current.content !== p.content ||
            current.enabled !== enabled
          )
            throw Error("配置已发生变化");
          if (enabled) {
            await promptsApi.upsertPrompt(app, id, {
              ...current,
              enabled: false,
            });
            return;
          }
        } else {
          const now = Date.now();
          await promptsApi.upsertPrompt(app, id, {
            id,
            name: p.name,
            content: p.content,
            enabled: false,
            createdAt: now,
            updatedAt: now,
          });
        }
        await promptsApi.enablePrompt(app, id);
      },
    );
  }
  function importLocal(skill: UnmanagedSkill) {
    const has = (id: string) => skill.foundIn.includes(id);
    void d.run(
      async () => {
        await skillsApi.importFromApps([
          {
            directory: skill.directory,
            apps: {
              claude: has("claude"),
              codex: has("codex"),
              workbuddy: has("workbuddy"),
              gemini: false,
              openclaw: false,
              opencode: false,
              hermes: false,
              pi: false,
            },
          },
        ]);
        discover((list) =>
          list?.filter((s) => s.directory !== skill.directory),
        );
        reload();
      },
      t("已导入", "Imported"),
    );
  }
  return (
    <>
      <div className="v-between ob-extensions">
        <div>
          <h1>{t("扩展与技能", "Extensions")}</h1>
          <p>
            {t(
              "按需勾选，将本机配置同步到所选工具。",
              "Choose which tools receive each local configuration.",
            )}
          </p>
        </div>
        {tab === "skills" ? (
          <button
            className="v-btn ob-solid"
            disabled={d.busy}
            onClick={() =>
              void d.run(async () => discover(await skillsApi.scanUnmanaged()))
            }
          >
            <Plus />
            {t("导入本机技能", "Import local skills")}
          </button>
        ) : (
          <button
            className="v-btn ob-solid"
            onClick={() => d.open({ kind: mcp ? "mcp" : "prompt" })}
          >
            <Plus />
            {mcp ? t("新增 MCP", "Add MCP") : t("新增模板", "Add template")}
          </button>
        )}
      </div>
      <div role="tablist" className="ob-tabs">
        {[
          ["skills", "Skills"],
          ["mcp", t("MCP 服务", "MCP servers")],
          ["prompts", t("提示词", "Prompts")],
        ].map(([id, name]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => select(id)}
          >
            {name}
          </button>
        ))}
      </div>
      {tab === "skills" && found && (
        <div className="v-card v-box">
          <div className="v-between">
            <strong>
              {found.length
                ? t("选择要导入的技能", "Choose local skills")
                : t("没有可导入的技能", "No skills to import")}
            </strong>
            <button className="v-link" onClick={() => discover(undefined)}>
              {t("关闭", "Close")}
            </button>
          </div>
          {found.map((s) => (
            <div className="ob-line" key={s.directory}>
              <b>{s.name}</b>
              <button
                className="v-link"
                disabled={d.busy}
                onClick={() => importLocal(s)}
              >
                {t("导入", "Import")}
              </button>
            </div>
          ))}
        </div>
      )}
      {failed ? (
        <div className="v-card v-empty">
          {t("无法加载本机配置", "Unable to read local settings")}
          <button className="v-link" onClick={() => bump((n) => n + 1)}>
            {t("重试", "Retry")}
          </button>
        </div>
      ) : tab === "skills" ? (
        <div className="v-stack">
          {skills.map((s) => (
            <section className="v-card v-between v-extension" key={s.id}>
              <div>
                <h3>{s.name}</h3>
                <p>{s.description || s.directory}</p>
              </div>
              <div className="v-row">
                {checks(
                  tools.filter((k) => s.apps[appId[k]]),
                  (tool) =>
                    void d.run(
                      async () => {
                        try {
                          await skillsApi.toggleApp(
                            s.id,
                            appId[tool],
                            !s.apps[appId[tool]],
                          );
                        } finally {
                          reload();
                        }
                      },
                      t("同步设置已更新", "Sync updated"),
                    ),
                )}
              </div>
            </section>
          ))}
          {!skills.length && (
            <div className="v-card v-empty">
              <Blocks size={23} />
              {t(
                "暂无技能，可从本机导入。",
                "Import a local skill to get started.",
              )}
            </div>
          )}
        </div>
      ) : !(mcp ? servers : prompts).length ? (
        <div className="v-card v-empty">
          <Blocks size={23} />
          {mcp
            ? t("尚未添加 MCP 服务", "No MCP servers yet")
            : t("尚未添加提示词模板", "No templates yet")}
        </div>
      ) : mcp ? (
        <div className="v-stack">
          {servers.map((s) => {
            const enabled = targets(s);
            return (
              <section className="v-card v-between v-extension" key={s.id}>
                <div>
                  <div className="v-row">
                    <h3 className="v-mono">{s.name}</h3>
                    <span
                      className={"v-pill " + (enabled.length ? "positive" : "")}
                    >
                      {enabled.length
                        ? t("已启用", "Enabled")
                        : t("已停用", "Disabled")}
                    </span>
                  </div>
                  <p className="v-mono">
                    {s.server?.command || s.server?.type || "MCP"}
                  </p>
                </div>
                <div className="v-row">
                  {checks(enabled, (k) =>
                    sync(
                      s,
                      enabled.includes(k)
                        ? enabled.filter((v) => v !== k)
                        : [...enabled, k],
                    ),
                  )}
                  <button
                    className={"v-btn " + (enabled.length ? "muted" : "teal")}
                    disabled={d.busy}
                    onClick={() =>
                      sync(s, enabled.length ? [] : lastTargets(s))
                    }
                  >
                    {enabled.length
                      ? t("停用", "Disable")
                      : t("启用", "Enable")}
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="v-stack">
          {entries.map((p) => {
            const matches = prompts.filter(
              (q) => p.name === q.name && p.content === q.content,
            );
            const match = (k: Tool) =>
              matches.find((q) => q.tool === k && q.enabled) ??
              matches.find((q) => q.tool === k);
            return (
              <section className="v-card v-template" key={p.tool + p.id}>
                <div className="v-between">
                  <h3>{p.name}</h3>
                  <button
                    className="v-link"
                    onClick={() => void d.copy(p.content)}
                  >
                    <Copy size={14} />
                    {t("复制内容", "Copy")}
                  </button>
                </div>
                <div className="v-snippet">{p.content}</div>
                <div className="v-row">
                  {checks(
                    tools.filter((k) => match(k)?.enabled),
                    (k) => promptSync(p, k, match(k)),
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
