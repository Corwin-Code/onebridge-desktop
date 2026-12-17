import {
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
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mock.invoke }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "1.2.3" }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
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
  promptsApi: { getPrompts: mock.prompts },
}));
vi.mock("@/lib/onebridgeCatalog", () => ({
  usePublicCatalog: mock.catalog,
  refreshModels: mock.refresh,
}));
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const actions = (action: string) =>
  mock.invoke.mock.calls
    .map(([, p]) => p.request)
    .filter((r) => r.action === action);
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
let signed = true;
beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  await syncLanguageFromSettings("zh");
  signed = true;
  mock.catalog.mockReturnValue(catalog);
  mock.prompts.mockResolvedValue({});
  mock.invoke.mockImplementation(async (_, { request: r }) => {
    switch (r.action) {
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
        return { claude_code: "1.2.3" };
      case "profile":
        return {
          routes: [],
          topup_products: [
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
          available_units: "199400480",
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
  });
});
async function start() {
  render(<OneBridgeWindow />);
  await screen.findByText("¥1.99");
}
describe("native OneBridge window", () => {
  it("has a single account area, no preview shell and only the three tool cards", async () => {
    await start();
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getAllByRole("combobox")).toHaveLength(3);
    expect(screen.getAllByText("PATH 未检测到命令")).toHaveLength(2);
    expect(
      screen.getByText("¥1.99").closest("button")?.getAttribute("data-tip"),
    ).toContain("¥1.9940048");
    expect(document.querySelector("iframe,table")).toBeNull();
    expect(document.body.textContent).not.toMatch(
      /待结算|冻结中|上游|采购|探针|7\.77|原型走查|深色模式/,
    );
    expect(document.querySelector("aside")?.textContent).not.toMatch(
      /登录|切换账号/,
    );
    expect(screen.queryByText("线路与自备 Key")).toBeNull();
    click("专业版");
    click("线路与自备 Key");
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem("onebridge.experienceMode")).toBe(
      "professional",
    );
    click("添加自备 Key");
    expect(screen.getByLabelText("API Key").getAttribute("type")).toBe(
      "password",
    );
    click("关闭");
    click("简洁版");
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(actions("switch_route")).toHaveLength(0);
  });
  it("opens the native login dialog, closes by keyboard, and supports switching without logging out", async () => {
    signed = false;
    render(<OneBridgeWindow />);
    await screen.findByText("本机 v1.2.3");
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
  it("shows recent bills and dynamic filters and only submits orders on explicit action", async () => {
    await start();
    click("余额与价目");
    expect(screen.getAllByText("¥1.99")).toHaveLength(2);
    expect(screen.getAllByText("¥0.0001")).toHaveLength(2);
    expect(screen.getByText("¥0.0008")).toBeTruthy();
    expect(screen.getByText(/400 Tokens/)).toBeTruthy();
    click("Next (1)");
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(
      2,
    );
    expect(screen.getByText("New C")).toBeTruthy();
    click("刷新价目");
    await waitFor(() => expect(mock.refresh).toHaveBeenCalledTimes(1));
    click("扫码充值");
    click("支付宝");
    expect(button("支付宝").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/电子发票/)).toBeTruthy();
    click("关闭");
    expect(actions("order")).toEqual([]);
  });
  it("handles an empty catalog with no fallback prices", async () => {
    mock.catalog.mockReturnValue({ ...catalog, items: [] });
    await start();
    click("余额与价目");
    expect(screen.getByText("精选模型接入中")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
  it("previews configuration before writes and confirms key rotation, revocation and snapshot recovery", async () => {
    await start();
    fireEvent.click(screen.getAllByText("查看配置")[1]);
    await screen.findByText(/https:\/\/api.onebridge.site/);
    click("立即写入");
    click("取消");
    expect(actions("takeover")).toEqual([]);
    click("设备与安全");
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
    fireEvent.click(screen.getAllByText("撤销")[1]);
    click("确认撤销");
    await waitFor(() =>
      expect(actions("revoke")).toEqual([{ action: "revoke", id: "remote" }]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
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
    click("专业版");
    click("MCP 与提示词");
    await screen.findByText("filesystem");
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    fireEvent.click(screen.getByRole("checkbox", { name: "WorkBuddy" }));
    await waitFor(() =>
      expect(mock.toggle).toHaveBeenCalledWith("id", "workbuddy", true),
    );
    fireEvent.click(screen.getByRole("tab", { name: "提示词模板" }));
    await screen.findByText("尚未添加提示词模板");
    expect(mock.prompts.mock.calls.map(([k]) => k)).toEqual([
      "claude",
      "codex",
      "workbuddy",
    ]);
  });
});
