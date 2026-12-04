/* global __dirname */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

// Only the native platform boundary is replaced; requests use real HTTP Responses.
function loadApi(fetch) {
  const source = readFileSync(join(__dirname, "../src/lib/api.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require(name) {
      assert.equal(name, "react-native");
      return { Platform: { OS: "android" } };
    },
    fetch,
    AbortController,
    setTimeout,
    clearTimeout,
    __DEV__: true,
    process: { env: { EXPO_PUBLIC_API_URL: "https://api.example.test" } },
  });
  return exports;
}

test("every 401 invalidates the session regardless of response body", async () => {
  for (const body of [
    "",
    "<html>Unauthorized</html>",
    "{",
    "null",
    '"denied"',
    "[]",
    "{}",
    '{"code":"OTHER_ERROR"}',
  ]) {
    const api = loadApi(async () => new Response(body, { status: 401 }));
    await assert.rejects(
      api.apiRequest("/auth/me", undefined, "saved-token"),
      (error) => {
        assert.equal(error.status, 401);
        assert.equal(api.isSessionInvalid(error), true);
        return true;
      },
    );
  }
});

test("an unreadable error body preserves HTTP status", async () => {
  const api = loadApi(async () => ({
    status: 401,
    ok: false,
    json: async () => {
      throw new Error("interrupted body");
    },
  }));
  await assert.rejects(api.apiRequest("/auth/me"), (error) => {
    assert.equal(error.status, 401);
    return api.isSessionInvalid(error);
  });
});

test("network failures and timeouts remain retryable without invalidating a session", async () => {
  for (const failure of [
    new TypeError("offline"),
    new DOMException("timeout", "AbortError"),
  ]) {
    const api = loadApi(async () => {
      throw failure;
    });
    await assert.rejects(api.apiRequest("/auth/me"), (error) => {
      assert.equal(error.status, undefined);
      assert.equal(api.isSessionInvalid(error), false);
      return true;
    });
  }
});

test("403 and 503 preserve their status without invalidating the session", async () => {
  for (const status of [403, 503]) {
    const api = loadApi(
      async () => new Response("<html>Error</html>", { status }),
    );
    await assert.rejects(api.apiRequest("/profile/me"), (error) => {
      assert.equal(error.status, status);
      return !api.isSessionInvalid(error);
    });
  }
});

test("structured errors preserve safe metadata and existing session-invalid codes", async () => {
  const api = loadApi(async () =>
    Response.json(
      {
        message: "Espera antes de reintentar.",
        code: "RATE_LIMITED",
        retryAfterSeconds: 60,
      },
      { status: 429 },
    ),
  );
  await assert.rejects(api.apiRequest("/auth/registrations"), (error) => {
    assert.equal(error.message, "Espera antes de reintentar.");
    assert.equal(error.code, "RATE_LIMITED");
    assert.equal(error.retryAfterSeconds, 60);
    assert.equal(api.isSessionInvalid(error), false);
    return true;
  });
  assert.equal(
    api.isSessionInvalid(new api.ApiError("Invalid", "SESSION_INVALID")),
    true,
  );
  assert.equal(api.isSessionInvalid({ status: 401 }), false);
});

test("successful JSON and empty 204 responses preserve the request contract", async () => {
  const api = loadApi(async (_url, init) => {
    assert.equal(init.headers.Authorization, "Bearer saved-token");
    return Response.json({ id: "own-account" });
  });
  assert.equal(
    (await api.apiRequest("/auth/me", undefined, "saved-token")).id,
    "own-account",
  );
  const empty = loadApi(async () => new Response(null, { status: 204 }));
  assert.equal(
    Object.keys(await empty.apiRequest("/auth/logout", {})).length,
    0,
  );
});

test("malformed success bodies are response errors, not expired sessions", async () => {
  const api = loadApi(
    async () => new Response("invalid JSON", { status: 200 }),
  );
  await assert.rejects(api.apiRequest("/auth/me"), (error) => {
    assert.equal(error.status, 200);
    return !api.isSessionInvalid(error);
  });
});
