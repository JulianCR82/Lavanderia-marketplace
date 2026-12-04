import { describe, expect, it, vi } from "vitest";
import { api } from "../src/lib/api";

describe("HTTP boundary", () => {
  it("treats an unreadable success response as retryable rather than a confirmed write", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response("broken response", { status: 200 })),
    );
    await expect(api("/admin/laundries")).rejects.toMatchObject({
      status: 0,
      code: "INVALID_RESPONSE",
    });
  });
  it("preserves a non-JSON HTTP status and omits browser cookies", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response("<html>expired</html>", { status: 401 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(api("/auth/me", {}, "test-token")).rejects.toMatchObject({
      status: 401,
      code: "HTTP_ERROR",
    });
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      credentials: "omit",
      cache: "no-store",
    });
  });
  it("distinguishes an unavailable connection from an invalid session", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(api("/auth/me")).rejects.toMatchObject({
      status: 0,
      code: "NETWORK",
    });
  });
  it("accepts successful logout with no response body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    );
    await expect(api("/auth/logout", { method: "POST" })).resolves.toBeNull();
  });
});
