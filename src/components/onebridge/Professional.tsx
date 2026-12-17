import * as Popover from "@radix-ui/react-popover";
import { useEffect, useState, type ReactNode } from "react";
import { Blocks, Check, Copy, Plus, ChevronDown } from "lucide-react";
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

import { Prices } from "./Billing";

export function Models({ d }: { d: Desktop }) {
  const { t, routes, showRoutes } = d;
  const [tool, setTool] = useState<Tool>("claude_code");
  return (
    <>
      <div className="ob-section-bar">
        <div className="ob-tabs">
          <button aria-pressed={!routes} onClick={() => showRoutes(false)}>
            {t("官方实时价目", "Live prices")}
          </button>
          <button aria-pressed={routes} onClick={() => showRoutes(true)}>
            {t("线路与自备 Key", "Routes & keys")}
          </button>
        </div>
        {routes && (
          <button
            className="v-btn ob-solid"
            onClick={() => d.open({ kind: "provider", tool })}
          >
            <Plus />
            {t("添加自备 Key 线路", "Add key route")}
          </button>
        )}
      </div>
      {routes ? (
        <Providers d={d} tool={tool} setTool={setTool} />
      ) : (
        <Prices d={d} />
      )}
    </>
  );
}

function Providers({
  d,
  tool,
  setTool,
}: {
  d: Desktop;
  tool: Tool;
  setTool: (tool: Tool) => void;
}) {
  const { t } = d;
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
type Section = "skills" | "mcp" | "prompts";

function ExtensionCard({
  name,
  description,
  enabled,
  busy,
  toggle,
  detail,
  actions,
}: {
  name: string;
  description: string;
  enabled: boolean;
  busy: boolean;
  toggle: () => void;
  detail: ReactNode;
  actions: ReactNode;
}) {
  return (
    <section className="v-card ob-extension" data-enabled={enabled}>
      <div className="ob-extension-title">
        <div>
          <h3>{name}</h3>
          <p>{description}</p>
        </div>
        <button
          className="ob-toggle"
          aria-label={name}
          role="switch"
          aria-checked={enabled}
          disabled={busy}
          onClick={toggle}
        />
      </div>
      <div className="ob-extension-detail">
        {detail}
        <div className="ob-targets">{actions}</div>
      </div>
    </section>
  );
}

function ToolTargets({
  enabled,
  busy,
  toggle,
}: {
  enabled: Tool[];
  busy: boolean;
  toggle: (tool: Tool) => void;
}) {
  return (
    <>
      {tools.map((tool) => (
        <button
          key={tool}
          type="button"
          className="ob-target"
          role="checkbox"
          disabled={busy}
          aria-checked={enabled.includes(tool)}
          onClick={() => toggle(tool)}
        >
          {enabled.includes(tool) && <Check size={12} />}
          {tool === "claude_code" ? "Claude" : compact[tool]}
        </button>
      ))}
    </>
  );
}

function selections(key: string, fallback: readonly Tool[]) {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(saved)) {
      const targets = tools.filter((k) => saved.includes(k));
      if (targets.length) return targets;
    }
  } catch {
    /* Unavailable preferences should not block local sync. */
  }
  return [...fallback];
}
function remember(key: string, enabled: Tool[]) {
  try {
    localStorage.setItem(key, JSON.stringify(enabled));
  } catch {
    /* Optional restoration hints only. */
  }
}

function TemplatedPrompt({ d, entries }: { d: Desktop; entries: Template[] }) {
  const { t } = d;
  const p = entries[0];
  const active = entries.filter((e) => e.enabled);
  const enabled = active.map((e) => e.tool);
  const available = tools.filter((k) => entries.some((e) => e.tool === k));
  const key = "onebridge.prompt." + p.tool + "." + p.id;
  const labels = (list: Tool[]) =>
    list.map((k) => (k === "claude_code" ? "Claude" : compact[k])).join(" · ");
  function change(list: Tool[], on: boolean) {
    d.confirm(
      on ? t("启用同步", "Enable sync") : t("取消同步", "Disable sync"),
      labels(list) +
        " · " +
        p.name +
        "\n" +
        t(
          "这将更新该工具的本机提示词文件。",
          "This updates the local prompt file.",
        ),
      t("确认", "Confirm"),
      async () => {
        // Recheck every target before replacing a tool's current prompt.
        const updates = await Promise.all(
          list.map(async (tool) => {
            const app = appId[tool];
            const previous =
              entries.find((x) => x.tool === tool && x.enabled) ??
              entries.find((x) => x.tool === tool);
            const id = previous?.id ?? crypto.randomUUID();
            const current = (await promptsApi.getPrompts(app))[id];
            if (
              previous &&
              (!current ||
                current.name !== p.name ||
                current.content !== p.content ||
                current.enabled !== previous.enabled)
            )
              throw Error("配置已发生变化");
            return { app, id, current };
          }),
        );
        for (const { app, id, current } of updates) {
          if (!current) {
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
          if (on) await promptsApi.enablePrompt(app, id);
          else if (current)
            await promptsApi.upsertPrompt(app, id, {
              ...current,
              enabled: false,
            });
        }
        if (!on && enabled.every((k) => list.includes(k)))
          remember(key, enabled);
      },
    );
  }
  const selected = enabled.length
    ? enabled
    : selections(key, available).filter((k) => available.includes(k));
  const targets = selected.length ? selected : available;
  const caption = t("适用：", "Applies to: ") + labels(targets);
  return (
    <ExtensionCard
      name={p.name}
      description={p.description || p.content}
      busy={d.busy}
      enabled={!!enabled.length}
      toggle={() => change(targets, !enabled.length)}
      detail={
        <Popover.Root>
          <Popover.Trigger className="ob-apply" title={caption}>
            {caption}
            <ChevronDown size={13} />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="ob-v3 ob-targets ob-prompt-tools"
              sideOffset={6}
              collisionPadding={8}
            >
              <ToolTargets
                enabled={enabled}
                busy={d.busy}
                toggle={(tool) => change([tool], !enabled.includes(tool))}
              />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      }
      actions={
        <button className="v-link" onClick={() => void d.copy(p.content)}>
          <Copy size={14} />
          {t("复制", "Copy")}
        </button>
      }
    />
  );
}

export function Extensions({ d }: { d: Desktop }) {
  const { t } = d;
  const [tab, select] = useState<Section>("skills");
  const mcp = tab === "mcp";
  const [skills, setSkills] = useState<InstalledSkill[]>([]);
  const [found, discover] = useState<UnmanagedSkill[]>();
  const [servers, setServers] = useState<McpServer[]>([]);
  const [prompts, setPrompts] = useState<Template[]>([]);
  const [failed, fail] = useState<Partial<Record<Section, boolean>>>({});
  const [rev, bump] = useState(0);
  const reload = () => bump((n) => n + 1);
  useEffect(() => {
    if (d.modal) return;
    let current = true;
    // Counts cover all tabs. A failure only invalidates the relevant list.
    function read<T>(
      section: Section,
      request: Promise<T>,
      save: (rows: T) => void,
    ) {
      void request
        .then((rows) => {
          if (!current) return;
          save(rows);
          fail((old) => ({ ...old, [section]: false }));
        })
        .catch(() => {
          if (current) fail((old) => ({ ...old, [section]: true }));
        });
    }
    read("skills", skillsApi.getInstalled(), setSkills);
    read(
      "mcp",
      mcpApi.getAllServers().then((rows) => Object.values(rows)),
      setServers,
    );
    read(
      "prompts",
      Promise.all(
        tools.map(async (tool) =>
          Object.values(await promptsApi.getPrompts(appId[tool])).map((p) => ({
            ...p,
            tool,
          })),
        ),
      ).then((groups) => groups.flat()),
      setPrompts,
    );
    return () => {
      current = false;
    };
  }, [d.modal, rev]);
  const groups = new Map<string, Template[]>();
  for (const p of prompts) {
    const id = JSON.stringify([p.name, p.content]);
    const group = groups.get(id) ?? [];
    group.push(p);
    groups.set(id, group);
  }

  function sync(
    kind: "skill" | "mcp",
    id: string,
    enabled: Tool[],
    next: Tool[],
  ) {
    void d.run(
      async () => {
        try {
          for (const k of tools) {
            const on = next.includes(k);
            if (on === enabled.includes(k)) continue;
            if (kind === "skill") await skillsApi.toggleApp(id, appId[k], on);
            else if (k === "codex_cli")
              await call("sync_codex_mcp", { server_id: id, enabled: on });
            else await mcpApi.toggleApp(id, appId[k], on);
          }
          if (!next.length) remember("onebridge." + kind + "." + id, enabled);
        } finally {
          reload();
          if (kind === "mcp") await d.refresh();
        }
      },
      t("同步设置已更新", "Sync updated"),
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
  const tabs = [
    ["skills", "Skills", skills.length],
    ["mcp", t("MCP 服务", "MCP servers"), servers.length],
    ["prompts", t("提示词", "Prompts"), groups.size],
  ] as const;
  const rows = tab === "skills" ? skills : servers;
  const kind = mcp ? "mcp" : "skill";
  return (
    <>
      <div className="ob-section-bar">
        <div role="tablist" className="ob-tabs">
          {tabs.map(([id, name, count]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => select(id)}
            >
              {name} <span>({failed[id] ? "—" : count})</span>
            </button>
          ))}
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
      {failed[tab] ? (
        <div className="v-card v-empty">
          {t("无法加载本机配置", "Unable to read local settings")}
          <button className="v-link" onClick={reload}>
            {t("重试", "Retry")}
          </button>
        </div>
      ) : (tab === "prompts" ? !groups.size : !rows.length) ? (
        <div className="v-card v-empty">
          <Blocks size={23} />
          {tab === "skills"
            ? t(
                "暂无技能，可从本机导入。",
                "Import a local skill to get started.",
              )
            : mcp
              ? t("尚未添加 MCP 服务", "No MCP servers yet")
              : t("尚未添加提示词模板", "No templates yet")}
        </div>
      ) : (
        <div className="v-stack">
          {tab === "prompts"
            ? Array.from(groups.values(), (items) => (
                <TemplatedPrompt
                  key={items[0].tool + items[0].id}
                  d={d}
                  entries={items}
                />
              ))
            : rows.map((s) => {
                const enabled = tools.filter((k) => s.apps[appId[k]]);
                const description =
                  s.description ||
                  (mcp
                    ? t("本机 MCP 服务", "Local MCP server")
                    : t("本机技能", "Local skill"));
                // Expose only the executable. Arguments and URLs may contain credentials.
                const path =
                  "server" in s
                    ? s.server?.command || s.server?.type || "MCP"
                    : s.directory + "/SKILL.md";
                const save = (next: Tool[]) => sync(kind, s.id, enabled, next);
                return (
                  <ExtensionCard
                    key={kind + s.id}
                    name={s.name}
                    description={description}
                    busy={d.busy}
                    enabled={!!enabled.length}
                    toggle={() =>
                      save(
                        enabled.length
                          ? []
                          : selections("onebridge." + kind + "." + s.id, tools),
                      )
                    }
                    detail={<code title={path}>{path}</code>}
                    actions={
                      <ToolTargets
                        enabled={enabled}
                        busy={d.busy}
                        toggle={(tool) =>
                          save(
                            enabled.includes(tool)
                              ? enabled.filter((k) => k !== tool)
                              : [...enabled, tool],
                          )
                        }
                      />
                    }
                  />
                );
              })}
        </div>
      )}
    </>
  );
}
