import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCatalogReader, type Catalog } from "@/lib/onebridgeCatalog";

function page(version: number, models: string[] = []) {
  const catalog: Catalog = {
    currency: "CNY",
    per_tokens: 1000000,
    catalog_version: version,
    items: models.map((id) => ({
      model_id: id,
      display_name: id,
      family: "Example",
      tools: ["codex_cli"],
      input_price_cny: "1.50",
      cache_read_price_cny: "0.20",
      output_price_cny: "6.00",
    })),
  };
  return { etag: '"' + version + '"', catalog };
}
describe("public model refresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("reads on startup, honors 304 and throttles activation at five minutes with ten minute polling", async () => {
    const read = vi
      .fn()
      .mockResolvedValue({ unchanged: true })
      .mockResolvedValueOnce(page(7, ["code"]));
    const watch = vi.fn(() => new Promise<number>(() => {}));
    const reader = createCatalogReader(read, watch);
    const notify = vi.fn();
    const stop = reader.subscribe(notify);
    await reader.refresh();
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(undefined);
    expect(watch).toHaveBeenCalledWith(7);
    const cached = reader.snapshot();
    await vi.advanceTimersByTimeAsync(299999);
    window.dispatchEvent(new Event("focus"));
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenLastCalledWith('"7"');
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(299999);
    window.dispatchEvent(new Event("focus"));
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(3);
    await reader.refresh();
    expect(read).toHaveBeenCalledTimes(4);
    expect(reader.snapshot()).toBe(cached);
    expect(notify).toHaveBeenCalledTimes(1);
    stop();
    await vi.advanceTimersByTimeAsync(600000);
    expect(read).toHaveBeenCalledTimes(4);
  });
  it("refetches on delisting while an older read is in flight", async () => {
    let signal!: (v: number) => void;
    let finish!: (v: { unchanged: true }) => void;
    const watch = vi.fn(
      () =>
        new Promise<number>((yes) => {
          signal = yes;
        }),
    );
    const read = vi
      .fn()
      .mockResolvedValueOnce(page(8, ["old"]))
      .mockImplementationOnce(
        () =>
          new Promise((yes) => {
            finish = yes;
          }),
      )
      .mockResolvedValueOnce(page(9));
    const reader = createCatalogReader(read, watch);
    const stop = reader.subscribe(vi.fn());
    await reader.refresh();
    const refresh = reader.refresh();
    signal(9);
    await vi.advanceTimersByTimeAsync(0);
    finish({ unchanged: true });
    await refresh;
    await vi.advanceTimersByTimeAsync(0);
    expect(reader.snapshot()?.items).toEqual([]);
    expect(read).toHaveBeenCalledTimes(3);
    expect(watch).toHaveBeenLastCalledWith(9);
    stop();
  });
  it("reports a failed read and 304 recovery without replacing the cached catalog", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(page(1, ["ok"]))
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValue({ unchanged: true });
    const reader = createCatalogReader(
      read,
      () => new Promise<number>(() => {}),
    );
    const report = vi.fn();
    const detach = reader.onConnection(report);
    await reader.refresh();
    const cached = reader.snapshot();
    expect(await reader.refresh()).toBe(false);
    expect(reader.snapshot()).toBe(cached);
    expect(await reader.refresh()).toBe(true);
    expect(reader.snapshot()).toBe(cached);
    detach();
    await reader.refresh();
    expect(report.mock.calls).toEqual([[true], [false], [true]]);
  });
  it("keeps the last successful response and backs off if a refresh fails", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(page(1, ["show"]))
      .mockRejectedValue(Error());
    const watch = vi.fn().mockResolvedValue(2);
    const reader = createCatalogReader(read, watch);
    const stop = reader.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(1000);
    expect(reader.snapshot()?.catalog_version).toBe(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(watch).toHaveBeenCalledTimes(1);
    stop();
  });
});
