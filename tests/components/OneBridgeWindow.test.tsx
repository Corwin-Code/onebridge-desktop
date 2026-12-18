import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { syncLanguageFromSettings } from "@/i18n";
import OneBridgeWindow from "@/components/OneBridgeWindow";
const mock = vi.hoisted(() => ({
  invoke: vi.fn(),
  refresh: vi.fn(),
  toggle: vi.fn(),
  catalog: vi.fn(),
  prompts: vi.fn(),
  skills: vi.fn(),
  apply: vi.fn(),
  enable: vi.fn(),
  upsert: vi.fn(),
  listeners: new Map<string, (e: { payload: unknown }) => void>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mock.invoke }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "1.0.0" }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (key: string, fn: (e: { payload: unknown }) => void) => {
    mock.listeners.set(key, fn);
    return () => mock.listeners.delete(key);
  },
}));
vi.mock("@/lib/api/skills", () => ({
  skillsApi: { getInstalled: mock.skills, toggleApp: mock.apply },
}));
vi.mock("@/lib/windowActivity", () => ({
  subscribeWindowFocus: () => () => {},
}));
vi.mock("@/lib/api/mcp", () => ({
  mcpApi: {
    getAllServers: async () => ({
      id: {
        id: "id",
        name: "filesystem",
        apps: { codex: true },
        server: { command: "local" },
      },
    }),
    toggleApp: mock.toggle,
  },
}));
vi.mock("@/lib/api/prompts", () => ({
  promptsApi: {
    getPrompts: mock.prompts,
    enablePrompt: mock.enable,
    upsertPrompt: mock.upsert,
  },
}));
vi.mock("@/lib/onebridgeCatalog", () => ({
  usePublicCatalog: mock.catalog,
  refreshModels: mock.refresh,
}));
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const actions = (action: string) =>
  mock.invoke.mock.calls
    .map(([, p]) => p?.request)
    .filter((r) => r?.action === action);
const item = {
  input_price_cny: "3.8",
  output_price_cny: "19",
  cache_read_price_cny: "0.38",
};
const catalog = {
  catalog_version: 9,
  items: [
    {
      ...item,
      family: "Claude",
      model_id: "a",
      display_name: "Claude A",
      tools: ["claude_code"],
    },
    {
      ...item,
      family: "GPT",
      model_id: "b",
      display_name: "GPT B",
      tools: ["codex_cli", "workbuddy"],
    },
    {
      ...item,
      family: "Next",
      model_id: "c",
      display_name: "New C",
      tools: ["workbuddy"],
    },
  ],
};
const accountCall = vi.fn();
let signed = true;
let balance = "199400480";
let reachable = true;
let offer25 = false;
let updateAvailable = false;
beforeEach(async () => {
  accountCall.mockReset().mockResolvedValue(null);
  localStorage.clear();
  vi.clearAllMocks();
  await syncLanguageFromSettings("zh");
  signed = true;
  balance = "199400480";
  reachable = true;
  offer25 = false;
  updateAvailable = false;
  mock.catalog.mockReturnValue(catalog);
  mock.skills.mockResolvedValue([
    {
      id: "sample",
      name: "Review",
      directory: "review",
      apps: { codex: true },
    },
  ]);
  mock.prompts.mockResolvedValue({});
  mock.invoke.mockImplementation(
    async (_, { request: r } = { request: undefined }) => {
      switch (r?.action) {
        case "account":
          return accountCall(r.operation);
        case "desktop_version":
          return {
            current_version: "1.0.0",
            latest_version: updateAvailable ? "1.1.0" : "1.0.0",
            download_url: "https://onebridge.site/downloads",
            update_available: updateAvailable,
            highlights: [],
          };
        case "auth_methods":
          return { email_code: true, password: true, oauth_providers: [] };
        case "auth_result":
          return null;
        case "local":
          return {
            signed_in: signed,
            device_name: "Local",
            email: "user@example.test",
            keychain: true,
            claude_code: { managed: signed },
          };
        case "environment":
          return { claude_code: true };
        case "profile":
          return {
            routes: [],
            topup_products: [
              {
                product_id: "retired",
                amount_cny_fen: "1000",
                methods: ["wechat_native"],
              },
              ...(offer25
                ? [
                    {
                      product_id: "new-small",
                      amount_cny_fen: "2500",
                      methods: ["wechat_native"],
                    },
                  ]
                : []),
              {
                product_id: "small",
                amount_cny_fen: "5000",
                methods: ["wechat_native", "alipay_qr"],
              },
            ],
          };
        case "workspace":
          return {
            installation: "this",
            claude_code: { binding: "local", model: "a", masked: "••••1234" },
            snapshots: [
              {
                id: "s",
                tool: "codex_cli",
                route: "official",
                created: "2026-10-01T00:00:00Z",
                reason: "connect",
              },
            ],
          };
        case "summary":
          return {
            available_units: balance,
            held_units: "777777700",
            today_spent_units: "12500",
            cache_savings_units: "10000",
            recent_usage: [
              {
                request_id: "r",
                tool: "claude_code",
                model: "Used model",
                state: "settled",
                charged_units: "80000",
                input_tokens: 320,
                output_tokens: 80,
              },
            ],
          };
        case "bindings":
          return {
            items: [
              {
                tool: "claude_code",
                installation_id: "this",
                binding_id: "local",
                status: "active",
              },
              {
                tool: "codex_cli",
                installation_id: "other",
                binding_id: "remote",
                label: "Laptop",
                status: "active",
              },
            ],
          };
        case "doctor":
          return {
            issues: [{ source: ".zshrc", name: "OPENAI_BASE_URL" }],
            path: { claude_code: true },
          };
        case "diff":
          return { changes: [{ name: "model", old: "••••", new: "b" }] };
        case "activity":
          return {
            daily: [
              "418000000",
              "0",
              "1000000",
              "420000",
              "400000",
              "1234567",
              "1",
            ].map((spent_units, index) => ({
              day: "2026-12-0" + (index + 1),
              spent_units,
            })),
          };
        case "invitation":
          return { aff_code: "invite/local" };
        case "order":
          return { order: { order_id: "mock-order", state: "cancelled" } };
        case "order_status":
          return { order_id: "mock-order", state: "cancelled" };
        case "ping":
          return {
            upstream_contacted: false,
            edge_reachable: reachable,
            device_check: { state: "active" },
          };
        case "preview_widget":
        case "autostart":
          return false;
        case "preview":
          return { text: 'base_url = "https://api.onebridge.site/v1"' };
        case "restore_snapshot":
          return {};
        case "logout":
          signed = false;
          return;
        default:
          return {};
      }
    },
  );
});
async function start() {
  render(<OneBridgeWindow />);
  await screen.findByText("¥1.99");
}
describe("native OneBridge window", () => {
  it("keeps a single page title and the right toolbar on every page", async () => {
    await start();
    const header = document.querySelector(".ob-page-head");
    expect(
      [...document.querySelectorAll("header.v-top button")].map(
        (b) => b.className,
      ),
    ).toEqual(["ob-search", "ob-bell", "ob-gateway"]);
    expect(document.querySelector(".ob-gateway")?.textContent).toBe("");
    for (const title of [
      "模型与价目",
      "扩展与技能",
      "用量与账单",
      "我的工具",
    ]) {
      click(title);
      expect(document.querySelector(".ob-page-head")).toBe(header);
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
      expect(header?.querySelector("p")?.textContent).toBeTruthy();
    }
    click("在线咨询");
    await waitFor(() =>
      expect(mock.invoke).toHaveBeenCalledWith("open_external", {
        url: "https://onebridge.site/pricing?chat=1",
      }),
    );
    expect(actions("ping")).toEqual([]);
  });
  it.each([
    ["999999999", "true"],
    ["1000000000", "false"],
    ["1000000001", "false"],
  ])(
    "uses unrounded balance %s for the separate top-up action",
    async (units, low) => {
      balance = units;
      render(<OneBridgeWindow />);
      await waitFor(() =>
        expect(button("充值").getAttribute("data-low")).toBe(low),
      );
      click("充值");
      await screen.findByRole("dialog");
      expect(document.querySelector(".ob-pop")).toBeNull();
      expect(screen.getByText("¥25")).toBeTruthy();
      expect(actions("order")).toEqual([]);
    },
  );
  it("opens a language flyout through hover and keyboard and keeps only three settings tabs", async () => {
    await start();
    click("我的账户");
    fireEvent.mouseEnter(button("语言"));
    expect(
      within(screen.getByRole("group", { name: "语言" })).getAllByRole(
        "button",
      ),
    ).toHaveLength(4);
    fireEvent.keyDown(button("语言"), { key: "Escape" });
    expect(screen.queryByText("English")).toBeNull();
    click("语言");
    click("English");
    await screen.findByRole("button", { name: "My account" });
    expect(mock.invoke).toHaveBeenCalledWith("save_settings", {
      settings: expect.objectContaining({ language: "en" }),
    });
    click("My account");
    click(/^Settings/);
    const dialog = within(screen.getByRole("dialog"));
    expect(
      within(dialog.getByRole("navigation")).getAllByRole("button"),
    ).toHaveLength(3);
    expect(dialog.queryByText("Language")).toBeNull();
    expect(
      dialog.getByRole("button", { name: "Upload photo" }).textContent,
    ).not.toContain("Upload photo");
    expect(dialog.queryByText("Web console")).toBeNull();
    expect(dialog.getByRole("button", { name: "Dark" })).toBeTruthy();
  });
  it("shows counts and restores only the selected skill targets", async () => {
    let active = true;
    mock.skills.mockImplementation(async () => [
      {
        id: "sample",
        name: "Review",
        directory: "review",
        apps: { codex: active },
      },
    ]);
    mock.apply.mockImplementation(async (_id, _app, next) => {
      active = next;
      return true;
    });
    await start();
    click("扩展与技能");
    await screen.findByRole("tab", { name: "Skills (1)" });
    await screen.findByRole("tab", { name: "MCP 服务 (1)" });
    const toggle = () => screen.getByRole("switch", { name: "Review" });
    expect(screen.getByText("review/SKILL.md")).toBeTruthy();
    fireEvent.click(toggle());
    await waitFor(() =>
      expect(toggle().getAttribute("aria-checked")).toBe("false"),
    );
    fireEvent.click(toggle());
    await waitFor(() =>
      expect(toggle().getAttribute("aria-checked")).toBe("true"),
    );
    expect(mock.apply.mock.calls).toEqual([
      ["sample", "codex", false],
      ["sample", "codex", true],
    ]);
    fireEvent.click(screen.getByRole("tab", { name: "MCP 服务 (1)" }));
    fireEvent.click(screen.getByRole("switch", { name: "filesystem" }));
    await waitFor(() =>
      expect(actions("sync_codex_mcp")).toEqual([
        { action: "sync_codex_mcp", server_id: "id", enabled: false },
      ]),
    );
  });
  it("preserves prompt confirmation and per-tool editing under applicability", async () => {
    const prompt = {
      id: "p",
      name: "Draft",
      content: "Write a brief",
      enabled: false,
    };
    mock.prompts.mockImplementation(async (app) =>
      app === "claude" ? { p: prompt } : {},
    );
    await start();
    click("扩展与技能");
    fireEvent.click(await screen.findByRole("tab", { name: "提示词 (1)" }));
    expect(button("复制")).toBeTruthy();
    click(/适用：Claude/);
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("switch", { name: "Draft" }));
    expect(mock.enable).not.toHaveBeenCalled();
    click("确认");
    await waitFor(() =>
      expect(mock.enable).toHaveBeenCalledWith("claude", "p"),
    );
    expect(mock.upsert).not.toHaveBeenCalled();
  });
  it("has a single account area, no preview shell and only the three tool cards", async () => {
    await start();
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getAllByRole("combobox")).toHaveLength(3);
    expect(screen.getAllByText("PATH 未检测到命令")).toHaveLength(2);
    expect(screen.getByText("¥1.99").getAttribute("data-tip")).toContain(
      "¥1.994005",
    );
    expect(document.querySelector("iframe,table")).toBeNull();
    expect(document.body.textContent).not.toMatch(
      /待结算|冻结中|上游|采购|探针|7\.77|原型走查|深色模式/,
    );
    expect(document.querySelector("aside")?.textContent).not.toMatch(
      /登录|切换账号/,
    );
    expect(screen.queryByText("线路与自备 Key")).toBeNull();
    expect(screen.queryByText(/简洁版|专业版/)).toBeNull();
    expect(
      document.querySelectorAll('.v-icon svg[fill="currentColor"]'),
    ).toHaveLength(3);
    expect(screen.getByRole("main").textContent).not.toContain("¥");
    click("模型与价目");
    click("线路与自备 Key");
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.queryByRole("dialog")).toBeNull();
    click("添加自备 Key 线路");
    expect(screen.getByLabelText("API Key").getAttribute("type")).toBe(
      "password",
    );
    click("关闭");
    click("我的工具");
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(actions("switch_route")).toHaveLength(0);
  });
  it("opens the native login dialog, closes by keyboard, and supports switching without logging out", async () => {
    signed = false;
    render(<OneBridgeWindow />);
    await screen.findByText("本机已安装");
    click("登录");
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await screen.findByRole("textbox");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    click("登录并一键接通");
    await screen.findByRole("textbox");
    click("关闭");
    expect(actions("takeover")).toEqual([]);
  });
  it("keeps the previous account when cancelling a switch", async () => {
    await start();
    click("我的账户");
    click(/^设置/);
    click("切换账号");
    await screen.findByRole("textbox");
    click("关闭");
    expect(actions("logout")).toEqual([]);
    expect(button("我的账户")).toBeTruthy();
    click("我的账户");
    click("退出登录");
    await screen.findByRole("button", { name: "登录" });
    expect(actions("logout")).toHaveLength(1);
  });
  it("keeps chart tooltips and accessible day titles in sync down to sub-cent usage", async () => {
    await start();
    click("用量与账单");
    await screen.findByText("12/07");
    const amounts = [
      "¥4.18",
      "¥0.00",
      "¥0.01",
      "¥0.0042",
      "¥0.004",
      "¥0.01",
      "< ¥0.0001",
    ];
    const bars = screen.getByText("12/07").closest(".ob-chart")!.children;
    expect(bars).toHaveLength(amounts.length);
    amounts.forEach((amount, i) => {
      expect(bars[i].getAttribute("data-tip")).toBe(amount);
      expect(bars[i].getAttribute("title")).toBe(
        "2026-12-0" + (i + 1) + " · " + amount,
      );
    });
  });
  it("shows recent bills and dynamic filters and only submits orders on explicit action", async () => {
    await start();
    click("用量与账单");
    expect(screen.getAllByText("¥1.99")).toHaveLength(2);
    expect(screen.getAllByText("¥0.0001")).toHaveLength(2);
    expect(screen.getByText("¥0.0008")).toBeTruthy();
    expect(screen.getByText(/400 Tokens/)).toBeTruthy();
    await screen.findByText("12/07");
    expect(document.querySelectorAll(".ob-chart>div")).toHaveLength(7);
    click("模型与价目");
    expect(document.body.textContent).not.toMatch(/v9|当前目录版本/);
    click("Next (1)");
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(
      2,
    );
    expect(screen.getByText("New C")).toBeTruthy();
    click("刷新价目");
    await waitFor(() => expect(mock.refresh).toHaveBeenCalledTimes(1));
    click("用量与账单");
    click("扫码充值");
    click("支付宝");
    expect(button("支付宝").getAttribute("aria-pressed")).toBe("true");
    const dialog = within(screen.getByRole("dialog"));
    expect(
      dialog.getByText("单笔实付满 ¥200，可在网页控制台申请电子发票。"),
    ).toBeTruthy();
    expect(
      dialog
        .getAllByRole("button")
        .filter((b) => b.textContent?.startsWith("¥"))
        .map((b) => b.textContent),
    ).toEqual(["¥25", "¥50", "¥100", "¥200", "¥500", "¥1000"]);
    expect(button("¥25").hasAttribute("disabled")).toBe(true);
    expect(button("¥50").getAttribute("aria-pressed")).toBe("true");
    click("关闭");
    expect(actions("order")).toEqual([]);
  });
  it("orders only the exact live 25 yuan product, never a legacy amount", async () => {
    offer25 = true;
    await start();
    click("用量与账单");
    click("扫码充值");
    expect(button("¥25").getAttribute("aria-pressed")).toBe("true");
    expect(actions("order")).toHaveLength(0);
    click("生成付款码");
    await screen.findByText("已取消");
    expect(actions("order")).toEqual([
      expect.objectContaining({
        product: "new-small",
        method: "wechat_native",
      }),
    ]);
  });
  it("uses only explicit gateway refresh, without device credentials or startup update checks", async () => {
    await start();
    expect(actions("ping")).toHaveLength(0);
    expect(mock.invoke.mock.calls.map(([k]) => k)).not.toContain(
      "check_for_updates",
    );
    reachable = false;
    click(/云端网关直连正常 · 点击快速测速/);
    await screen.findByRole("button", {
      name: /云端网关连接异常 · 点击重新测速/,
    });
    reachable = true;
    click(/云端网关连接异常 · 点击重新测速/);
    await screen.findByRole("button", {
      name: /云端网关直连正常 · 点击快速测速/,
    });
    expect(actions("ping")).toEqual(
      Array(2).fill({ action: "ping", tool: null }),
    );
    expect(actions("takeover")).toEqual([]);
  });
  it("refreshes the public catalog instead of invoking a signed-in action when logged out", async () => {
    signed = false;
    render(<OneBridgeWindow />);
    await screen.findByRole("button", { name: "登录" });
    mock.refresh.mockResolvedValueOnce(false);
    click(/云端网关直连正常 · 点击快速测速/);
    await screen.findByRole("button", {
      name: /云端网关连接异常 · 点击重新测速/,
    });
    expect(mock.refresh).toHaveBeenCalledTimes(1);
    expect(actions("ping")).toHaveLength(0);
    expect(actions("account")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("stacks recent feedback by the support button with independent lifetimes", async () => {
    await start();
    vi.useFakeTimers();
    try {
      const ping = async () => {
        await act(async () => {
          click(/云端网关直连正常/);
        });
      };
      await ping();
      act(() => vi.advanceTimersByTime(1000));
      await ping();
      const stack = screen.getByRole("log");
      expect(stack.parentElement).toBe(button("在线咨询").parentElement);
      expect(stack.children).toHaveLength(2);
      const latest = stack.lastElementChild;
      act(() => vi.advanceTimersByTime(3200));
      expect(stack.children).toHaveLength(1);
      expect(stack.firstElementChild).toBe(latest);
      act(() => vi.advanceTimersByTime(1000));
      expect(screen.queryByRole("log")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it("dismisses the inbox with the bell, Escape or outside presses without opening releases", async () => {
    await start();
    const inbox = () => screen.queryByRole("dialog", { name: "通知中心" });
    click("通知中心");
    const panel = await screen.findByRole("dialog", { name: "通知中心" });
    const head = panel.querySelector(".ob-inbox-head")!;
    expect(
      [...head.querySelectorAll("button")].map((b) => b.textContent),
    ).toEqual(["全部已读", "清空"]);
    expect(within(panel).queryByRole("button", { name: "关闭" })).toBeNull();
    expect(screen.queryByText("手动检查更新")).toBeNull();
    click("通知中心");
    expect(inbox()).toBeNull();
    click("通知中心");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(inbox()).toBeNull();
    click("通知中心");
    await waitFor(() => expect(inbox()).toBeTruthy());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.pointerDown(document.body, { button: 0, pointerType: "mouse" });
    expect(inbox()).toBeNull();
    expect(mock.invoke.mock.calls.map(([k]) => k)).not.toContain(
      "check_for_updates",
    );
  });
  it("merges real receipts with local diagnostics without reviving a cleared server inbox", async () => {
    let rows = [
      {
        id: "announcement-4",
        category: "announcement",
        title: "来自网页的公告",
        content: "<img src=x>",
        read: false,
      },
      {
        id: "model-1",
        category: "model",
        title: "新模型上线",
        content: "Atlas",
        read: false,
      },
      {
        id: "balance-0",
        category: "balance",
        title: "余额偏低",
        content: "Reminder",
        read: false,
      },
      {
        id: "desktop-1.1.0",
        category: "update",
        title: "桌面端有新版本",
        content: "Release",
        read: false,
      },
    ];
    accountCall.mockImplementation(async (op) => {
      if (op.kind === "notifications") return { items: rows };
      if (op.kind === "read")
        rows = rows.map((n) => (n.id === op.id ? { ...n, read: true } : n));
      if (op.kind === "read_all")
        rows = rows.map((n) => ({ ...n, read: true }));
      if (op.kind === "clear") rows = [];
      return null;
    });
    await start();
    click("通知中心");
    await screen.findByText("来自网页的公告");
    expect(screen.getByText("<img src=x>")).toBeTruthy();
    expect(screen.getAllByText("余额偏低")).toHaveLength(1);
    expect(screen.getByText("Atlas")).toBeTruthy();
    expect(screen.getByText("前往官网下载")).toBeTruthy();
    click("标记已读");
    await waitFor(() => expect(screen.queryByText("标记已读")).toBeNull());
    expect(accountCall).toHaveBeenCalledWith({
      kind: "read",
      id: "announcement-4",
    });
    click("全部已读");
    await waitFor(() =>
      expect(button("通知中心").getAttribute("data-unread")).toBe("false"),
    );
    click("清空");
    await screen.findByText("暂无通知");
    click("通知中心");
    click("通知中心");
    await waitFor(() => expect(screen.getByText("暂无通知")).toBeTruthy());
    expect(accountCall).toHaveBeenCalledWith({ kind: "read_all" });
    expect(accountCall).toHaveBeenCalledWith({ kind: "clear" });
    expect(screen.queryByText("余额偏低")).toBeNull();
    expect(screen.queryByText("模型目录已同步")).toBeNull();
  });
  it.each([
    ["999999999", true],
    ["1000000000", false],
    ["1000000001", false],
  ])("uses the strict ¥10 boundary when offline at %s", async (units, low) => {
    balance = String(units);
    render(<OneBridgeWindow />);
    await screen.findByText("¥10.00");
    click("通知中心");
    await screen.findByText("通知暂未同步");
    expect(Boolean(screen.queryByText("余额偏低"))).toBe(low);
  });
  it("acknowledges notifications and keeps clear state until the next catalog", async () => {
    balance = "20000";
    const view = render(<OneBridgeWindow />);
    await screen.findByText("¥0.00");
    click("环境诊断");
    await screen.findByText("OPENAI_BASE_URL");
    click("关闭");
    click("通知中心");
    await screen.findByText("检查工具环境");
    expect(screen.getByText("余额偏低")).toBeTruthy();
    expect(screen.getByText("模型目录已同步")).toBeTruthy();
    click("查看价目");
    await screen.findByRole("table");
    click("通知中心");
    click("全部已读");
    expect(button("通知中心").getAttribute("data-unread")).toBe("false");
    click("清空");
    click("通知中心");
    click("通知中心");
    await screen.findByText("暂无通知");
    mock.catalog.mockReturnValue({ ...catalog, catalog_version: 10 });
    view.rerender(<OneBridgeWindow />);
    expect(button("通知中心").getAttribute("data-unread")).toBe("true");
    expect(screen.getByText("模型目录已同步")).toBeTruthy();
    expect(screen.queryByText("余额偏低")).toBeNull();
    click("通知中心");
    click("我的账户");
    click(/^设置/);
    click("桌面应用");
    expect(actions("desktop_version")).toHaveLength(0);
    click("手动检查更新");
    await screen.findByText("已是最新版本 · v1.0.0");
    expect(screen.queryByText("前往官网下载")).toBeNull();
    expect(actions("desktop_version")).toHaveLength(1);
    expect(mock.invoke.mock.calls.map(([k]) => k)).not.toContain(
      "open_external",
    );
    click("关闭");
    click("通知中心");
    expect(screen.queryByText("已打开发布页")).toBeNull();
    expect(screen.queryByText("手动检查更新")).toBeNull();
    expect(actions("order")).toEqual([]);
  });
  it("shows the newer desktop version and download action after a manual check", async () => {
    updateAvailable = true;
    await start();
    click("我的账户");
    click(/^设置/);
    click("桌面应用");
    click("手动检查更新");
    await screen.findByText("发现新版本 · v1.1.0");
    expect(button("前往官网下载")).toBeTruthy();
    expect(actions("desktop_version")).toHaveLength(1);
  });
  it("shares the account photo, supports reset, and rejects non-images", async () => {
    const key = "onebridge.user.user@example.test.avatar";
    localStorage.setItem(key, "data:image/png;base64,eA==");
    await start();
    click("我的账户");
    click(/^设置/);
    await screen.findByRole("button", { name: "上传头像" });
    expect(document.querySelectorAll(".ob-face img")).toHaveLength(2);
    click("恢复默认");
    await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
    expect(accountCall).toHaveBeenCalledWith({ kind: "avatar", avatar: "" });
    expect(document.querySelectorAll(".ob-face img")).toHaveLength(0);
    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: {
        files: [new File(["bad"], "bad.svg", { type: "image/svg+xml" })],
      },
    });
    await screen.findByText("请选择有效的 PNG、JPG 或 WebP 图片");
    expect(localStorage.getItem(key)).toBeNull();
  });
  it("handles an empty catalog with no fallback prices", async () => {
    mock.catalog.mockReturnValue({ ...catalog, items: [] });
    await start();
    click("模型与价目");
    expect(screen.getByText("精选模型接入中")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
  it("previews configuration before writes and confirms key rotation, revocation and snapshot recovery", async () => {
    await start();
    fireEvent.click(screen.getAllByText("配置与 Diff")[1]);
    await screen.findByText(/https:\/\/api.onebridge.site/);
    click("立即写入");
    click("取消");
    expect(actions("takeover")).toEqual([]);
    click("我的账户");
    click(/^设置/);
    click("轮换本机密钥");
    expect(actions("takeover")).toEqual([]);
    click("确认轮换");
    await waitFor(() =>
      expect(actions("takeover")).toEqual([
        {
          action: "takeover",
          tool: "claude_code",
          model: "a",
          expected: "local",
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    click("我的账户");
    click(/^设置/);
    expect(screen.getAllByText("撤销")).toHaveLength(1);
    expect(
      screen.getByText("当前").closest(".ob-line")?.textContent,
    ).not.toContain("撤销");
    click("撤销");
    click("确认撤销");
    await waitFor(() =>
      expect(actions("revoke")).toEqual([{ action: "revoke", id: "remote" }]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    click("我的账户");
    click(/^设置/);
    click("配置快照");
    click("恢复此快照");
    click("确认恢复");
    await waitFor(() =>
      expect(actions("restore_snapshot")).toEqual([
        { action: "restore_snapshot", tool: "codex_cli", id: "s" },
      ]),
    );
  });
  it("uses native MCP sync and prompt libraries directly", async () => {
    await start();
    click("扩展与技能");
    await screen.findByText("Review");
    fireEvent.click(screen.getByRole("checkbox", { name: "WorkBuddy" }));
    await waitFor(() =>
      expect(mock.apply).toHaveBeenCalledWith("sample", "workbuddy", true),
    );
    fireEvent.click(screen.getByRole("tab", { name: "MCP 服务 (1)" }));
    await screen.findByText("filesystem");
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    fireEvent.click(screen.getByRole("checkbox", { name: "WorkBuddy" }));
    await waitFor(() =>
      expect(mock.toggle).toHaveBeenCalledWith("id", "workbuddy", true),
    );
    fireEvent.click(screen.getByRole("tab", { name: "提示词 (0)" }));
    await screen.findByText("尚未添加提示词模板");
    expect([...new Set(mock.prompts.mock.calls.map(([k]) => k))]).toEqual([
      "claude",
      "codex",
      "workbuddy",
    ]);
  });

  it("handles keyboard search and model selection without connecting a disconnected tool", async () => {
    await start();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true, metaKey: false });
    if (!screen.queryByRole("dialog"))
      fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = within(await screen.findByRole("dialog")).getByRole(
      "combobox",
    );
    fireEvent.change(input, { target: { value: "WorkBuddy" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(
      within(screen.getByRole("article", { name: "WorkBuddy" })).getByText(
        "New C",
      ),
    ).toBeTruthy();
    expect(actions("takeover")).toHaveLength(0);
    expect(actions("publish").at(-1).widget.rows[2].selected).toBe("c");
    expect(JSON.stringify(actions("publish"))).not.toMatch(
      /example.test|1234|installation/,
    );
  });
  it("can dismiss the palette immediately after the option-space shortcut", async () => {
    localStorage.setItem("onebridge.shortcut", "space");
    await start();
    fireEvent.keyDown(window, { key: " ", code: "Space", altKey: true });
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape", isComposing: true });
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions("update_model")).toEqual([]);
  });
  it("disables the shortcut and badge at startup but keeps click and settings available", async () => {
    localStorage.setItem("onebridge.shortcut", "off");
    await start();
    expect(button("快捷指令").querySelector("kbd")).toBeNull();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    click("快捷指令");
    expect(screen.getByRole("dialog")).toBeTruthy();
    click("关闭");
    click("我的账户");
    click(/^设置/);
    const input = screen.getByLabelText("昵称");
    fireEvent.change(input, { target: { value: "Lin" } });
    expect(accountCall).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "nickname" }),
    );
    fireEvent.blur(input);
    await waitFor(() =>
      expect(document.querySelector(".ob-name")?.textContent).toContain("Lin"),
    );
    expect(accountCall).toHaveBeenCalledWith({
      kind: "nickname",
      nickname: "Lin",
    });
    expect(screen.queryByText("外观")).toBeNull();
    click("深色");
    expect(document.documentElement.dataset.obScheme).toBe("dark");
    click("桌面应用");
    click("预览");
    await screen.findByText("菜单栏预览");
    expect(actions("preview_widget")).toHaveLength(1);
    expect(document.querySelectorAll(".ob-widget-row")).toHaveLength(3);
    click("关闭");
    expect(screen.getAllByRole("switch")).toHaveLength(2);
  });
  it("limits diagnostics to local metadata and the non-billable connection check", async () => {
    await start();
    click("环境诊断");
    await screen.findByText("OPENAI_BASE_URL");
    expect(actions("ping")).toHaveLength(0);
    expect(
      screen.getByText("仅检查变量名与 PATH，不改动本地文件"),
    ).toBeTruthy();
    click("重新检测");
    await waitFor(() => expect(actions("doctor")).toHaveLength(2));
    await screen.findByText("刚刚检测");
    click("关闭");
    fireEvent.click(screen.getAllByText("测速")[0]);
    await screen.findByText(/设备连接正常/);
    expect(actions("ping")).toEqual([{ action: "ping", tool: "claude_code" }]);
    expect(actions("takeover")).toHaveLength(0);
  });
  it("projects changes and confirms before restoring the newest tool snapshot", async () => {
    await start();
    fireEvent.click(screen.getAllByText("配置与 Diff")[1]);
    click("变更 Diff");
    await screen.findByText(/model = b/);
    expect(actions("diff")).toEqual([
      { action: "diff", tool: "codex_cli", model: "b" },
    ]);
    click("回滚最近快照");
    click("取消");
    expect(actions("restore_snapshot")).toHaveLength(0);
  });
  it("copies only a still-bound key via the native operation", async () => {
    await start();
    click("我的账户");
    click(/^设置/);
    click("复制");
    await screen.findByText("已复制到剪贴板");
    expect(actions("copy_key")).toEqual([
      { action: "copy_key", tool: "claude_code", expected: "local" },
    ]);
  });
  it("can sync a prompt to another tool only after confirmation", async () => {
    mock.prompts.mockImplementation(async (k) =>
      k === "claude"
        ? {
            p: { id: "p", name: "Doc", content: "Review notes", enabled: true },
          }
        : {},
    );
    await start();
    click("扩展与技能");
    fireEvent.click(await screen.findByRole("tab", { name: "提示词 (1)" }));
    await screen.findByText("Doc");
    click(/适用：Claude/);
    fireEvent.click(screen.getByRole("checkbox", { name: "Codex" }));
    expect(mock.upsert).not.toHaveBeenCalled();
    click("确认");
    await waitFor(() =>
      expect(mock.enable).toHaveBeenCalledWith("codex", expect.any(String)),
    );
    expect(mock.upsert).toHaveBeenCalledWith(
      "codex",
      expect.any(String),
      expect.objectContaining({
        name: "Doc",
        content: "Review notes",
        enabled: false,
      }),
    );
  });

  it("resolves menu picks against the active tool catalog and ignores stale models", async () => {
    await start();
    const pick = mock.listeners.get("onebridge-pick")!;
    const send = (tool: string, model: string) =>
      act(() => pick({ payload: { tool, model } }));
    send("claude_code", "b");
    send("workbuddy", "delisted");
    expect(actions("update_model")).toHaveLength(0);
    send("workbuddy", "c");
    await waitFor(() =>
      expect(actions("publish").at(-1).widget.rows[2].selected).toBe("c"),
    );
    expect(actions("takeover")).toHaveLength(0);
    expect(actions("ping")).toHaveLength(0);
  });
  it("uses a server-issued, URL-escaped referral and never creates an order while browsing", async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    try {
      await start();
      click("用量与账单");
      await waitFor(() =>
        expect(button("复制邀请链接").hasAttribute("disabled")).toBe(false),
      );
      click("复制邀请链接");
      expect(writeText).toHaveBeenCalledWith(
        "https://onebridge.site/?ref=invite%2Flocal",
      );
      await screen.findByText("已复制到剪贴板");
      expect(actions("order")).toHaveLength(0);
    } finally {
      if (previous) Object.defineProperty(navigator, "clipboard", previous);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });
  it("renders both additional languages in the shell and in the tools", async () => {
    await syncLanguageFromSettings("ja");
    await start();
    expect(button("マイツール")).toBeTruthy();
    expect(screen.getAllByText("速度測定")).toHaveLength(3);
    await act(async () => syncLanguageFromSettings("zh-TW"));
    expect(button("用量與帳單")).toBeTruthy();
    expect(screen.getAllByText("測速")).toHaveLength(3);
  });
});
