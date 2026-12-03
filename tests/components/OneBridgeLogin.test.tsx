import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OneBridgeLogin } from "@/components/OneBridgeLogin";
import { syncLanguageFromSettings } from "@/i18n";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
beforeEach(async () => {
  await syncLanguageFromSettings("zh");
  mocks.listen.mockReset().mockResolvedValue(() => {});
  mocks.invoke.mockReset();
});
function prepare(
  oauthResult: () => object | null = () => null,
  require2fa = false,
) {
  mocks.invoke.mockImplementation(async (_cmd, { request: r }) => {
    switch (r.action) {
      case "auth_methods":
        return {
          email_code: true,
          password: true,
          oauth_providers: ["github", "google"],
        };
      case "auth_result":
        return oauthResult();
      case "email_send":
        return {
          challenge_id: "fixture",
          expires_in: 300,
          resend_after_seconds: 60,
        };
      case "email_login":
      case "login":
        return { challenge: require2fa };
      case "verify":
      case "oauth_start":
        return null;
      default:
        throw Error("unknown action");
    }
  });
}
describe("desktop sign-in", () => {
  it("sends a leading-zero code and opens TOTP only for an enrolled account", async () => {
    prepare(undefined, true);
    const done = vi.fn();
    render(<OneBridgeLogin requiresSecondFactor={false} onLogin={done} />);
    const send = await screen.findByRole("button", { name: "发送验证码" });
    await waitFor(() => expect(send).toBeEnabled());
    expect(
      screen.getByRole("tab", { name: "邮箱验证码登录 / 注册" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByLabelText("动态验证码")).toBeNull();
    fireEvent.change(screen.getByLabelText("邮箱"), {
      target: { value: "person@example.test" },
    });
    fireEvent.click(send);
    const code = await screen.findByLabelText("6 位邮箱验证码");
    expect(screen.getByRole("button", { name: /重新发送/ })).toBeDisabled();
    fireEvent.change(code, { target: { value: "001234" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    const totp = await screen.findByLabelText("动态验证码");
    expect(mocks.invoke).toHaveBeenCalledWith("onebridge_action", {
      request: {
        action: "email_login",
        email: "person@example.test",
        challenge_id: "fixture",
        code: "001234",
        invitation: null,
      },
    });
    expect(done).not.toHaveBeenCalled();
    fireEvent.change(totp, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "验证" }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
  });
  it("allows password sign-in on the second tab without an extra challenge", async () => {
    prepare();
    const done = vi.fn();
    render(<OneBridgeLogin requiresSecondFactor={false} onLogin={done} />);
    fireEvent.click(await screen.findByRole("tab", { name: "账号密码登录" }));
    fireEvent.change(screen.getByLabelText("邮箱"), {
      target: { value: "person@example.test" },
    });
    fireEvent.change(screen.getByLabelText("密码"), {
      target: { value: "fixture-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText("动态验证码")).toBeNull();
  });
  it.each(["GitHub", "Google"])(
    "hands %s to native code and reacts to the browser return",
    async (provider) => {
      let returned = false;
      prepare(() => (returned ? { challenge: false } : null));
      const done = vi.fn();
      render(<OneBridgeLogin requiresSecondFactor={false} onLogin={done} />);
      const button = await screen.findByRole("button", {
        name: provider + " 登录",
      });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      await screen.findByText("请在系统浏览器完成授权，再返回 OneBridge。");
      expect(mocks.invoke).toHaveBeenCalledWith("onebridge_action", {
        request: {
          action: "oauth_start",
          provider: provider.toLowerCase(),
          invitation: null,
        },
      });
      returned = true;
      await act(async () => {
        await mocks.listen.mock.calls[0][1]();
      });
      await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    },
  );
  it("picks up a callback completed before the renderer mounted", async () => {
    prepare(() => ({ challenge: true }));
    render(<OneBridgeLogin requiresSecondFactor={false} onLogin={vi.fn()} />);
    await screen.findByLabelText("动态验证码");
    expect(screen.queryByRole("tab")).toBeNull();
  });
});
