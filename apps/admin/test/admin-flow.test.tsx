import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../src/app";
import type {
  Laundry,
  LaundryDetails,
  StatusChange,
  StatusEvent,
} from "../src/features/laundries/types";

const firstId = "a1000000-0000-4000-8000-000000000001";
const secondId = "a1000000-0000-4000-8000-000000000002";
const laundry = (id = firstId, name = "Lavandería Norte"): Laundry => ({
  id,
  name,
  status: "PENDING",
  version: 0,
  canReceiveNewOrders: false,
  allowedTransitions: ["ACTIVE"],
  createdAt: "2026-12-01T12:00:00Z",
  updatedAt: "2026-12-01T12:00:00Z",
});
const laundryDetails = (summary = laundry()): LaundryDetails => ({
  ...summary,
  address: summary.id === firstId ? "Calle 80 # 20-30" : "Carrera 7 # 10-20",
  addressComplement: summary.id === firstId ? "Local 4" : null,
  contactPhone: summary.id === firstId ? "+573001234567" : "+573007654321",
});
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
function server(role = "PLATFORM_ADMIN") {
  let current = laundry();
  let events: StatusEvent[] = [];
  const writes: StatusChange[] = [];
  const requests: { path: string; headers: Headers }[] = [];
  let patch: ((body: StatusChange) => Promise<Response>) | null = null;
  let detail: ((id: string) => Promise<Response>) | null = null;
  let invalidSession = false;
  function commit(body: StatusChange) {
    const event: StatusEvent = {
      id: crypto.randomUUID(),
      laundryId: current.id,
      actorId: "admin",
      actorName: "Administración",
      previousStatus: current.status,
      newStatus: body.status,
      previousVersion: current.version,
      newVersion: current.version + 1,
      reason: body.reason,
      createdAt: "2026-12-01T12:05:00Z",
    };
    current = {
      ...current,
      status: body.status,
      version: current.version + 1,
      canReceiveNewOrders: body.status === "ACTIVE",
      allowedTransitions: body.status === "ACTIVE" ? ["SUSPENDED"] : ["ACTIVE"],
    };
    events = [event, ...events];
    return { laundry: current, event, replayed: false };
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options: RequestInit = {}) => {
      const path = url.replace("/api", "");
      requests.push({ path, headers: new Headers(options.headers) });
      if (path === "/auth/login")
        return json({
          sessionToken: "test-memory-only-token",
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        });
      if (path === "/auth/logout") return new Response(null, { status: 204 });
      if (invalidSession) return new Response("invalid", { status: 401 });
      if (path === "/auth/me")
        return json({
          id: "admin",
          email: "admin@example.test",
          displayName: "Administración",
          platformRole: role,
        });
      if (options.method === "PATCH") {
        const body = JSON.parse(options.body as string) as StatusChange;
        writes.push(body);
        return patch ? patch(body) : json(commit(body));
      }
      if (path.startsWith("/admin/laundries?"))
        return json({
          items: [current, laundry(secondId, "Lavandería Sur")],
          nextCursor: null,
        });
      if (path.endsWith("/status-history"))
        return json({
          items: path.includes(firstId) ? events : [],
          nextCursor: null,
        });
      if (path.startsWith("/admin/laundries/"))
        return detail
          ? detail(path.split("/")[3])
          : json(
              laundryDetails(
                path.includes(firstId)
                  ? current
                  : laundry(secondId, "Lavandería Sur"),
              ),
            );
      throw new Error(`Unexpected route: ${path}`);
    }),
  );
  return {
    writes,
    requests,
    commit,
    setPatch: (handler: typeof patch) => {
      patch = handler;
    },
    setDetail: (handler: typeof detail) => {
      detail = handler;
    },
    expire: () => {
      invalidSession = true;
    },
  };
}
async function login(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    screen.getByLabelText("Correo electrónico"),
    "admin@example.test",
  );
  await user.type(
    screen.getByLabelText("Contraseña"),
    "Una contraseña de prueba",
  );
  await user.click(screen.getByRole("button", { name: "Iniciar sesión" }));
}
async function openDetail(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", { name: "Gestionar Lavandería Norte" }),
  );
  await screen.findByLabelText("Acción");
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Acción") as HTMLSelectElement).disabled,
    ).toBe(false),
  );
}
async function review(
  user: ReturnType<typeof userEvent.setup>,
  action = "ACTIVE",
) {
  await user.selectOptions(screen.getByLabelText("Acción"), action);
  await user.type(
    screen.getByLabelText("Motivo"),
    "Revisión operativa aprobada",
  );
  await user.click(screen.getByRole("button", { name: "Revisar cambio" }));
  await screen.findByRole("dialog");
}

describe("US-002.04 administrative establishment details", () => {
  it("shows contact data only after opening a detail, with operational state and dates", async () => {
    server();
    const user = userEvent.setup();
    render(<App />);
    await login(user);
    await screen.findByRole("button", { name: "Gestionar Lavandería Norte" });
    expect(screen.queryByText("Calle 80 # 20-30")).toBeNull();
    expect(screen.queryByText("+573001234567")).toBeNull();
    await openDetail(user);
    const facts = within(
      screen.getByRole("region", { name: "Datos del establecimiento" }),
    );
    expect(facts.getByText("Calle 80 # 20-30")).toBeTruthy();
    expect(facts.getByText("Local 4")).toBeTruthy();
    expect(facts.getByText("+573001234567")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Estado operativo" })).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Lavandería Norte" }))
        .getByText("Registro"),
    ).toBeTruthy();
    expect(screen.getByText("Última actualización")).toBeTruthy();
  });

  it("supports historical laundries with no contacts and omits an absent complement", async () => {
    const mock = server();
    mock.setDetail(async () =>
      json({
        ...laundry(),
        address: null,
        addressComplement: null,
        contactPhone: null,
      } satisfies LaundryDetails),
    );
    const user = userEvent.setup();
    render(<App />);
    await login(user);
    await openDetail(user);
    const facts = within(
      screen.getByRole("region", { name: "Datos del establecimiento" }),
    );
    expect(facts.getAllByText("No registrado")).toHaveLength(2);
    expect(facts.queryByText("Complemento")).toBeNull();
    expect(screen.getByRole("heading", { name: "Estado operativo" })).toBeTruthy();
  });

  it("retries a failed detail request and renders backend text without interpreting HTML", async () => {
    const mock = server();
    mock.setDetail(async () =>
      json({ message: "No pudimos consultar el establecimiento." }, 503),
    );
    const user = userEvent.setup();
    render(<App />);
    await login(user);
    await user.click(
      await screen.findByRole("button", { name: "Gestionar Lavandería Norte" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "No pudimos consultar el establecimiento.",
    );
    expect(
      screen.queryByRole("region", { name: "Datos del establecimiento" }),
    ).toBeNull();
    const address = '<img src="invalid" onerror="alert(1)">';
    mock.setDetail(async () => json({ ...laundryDetails(), address }));
    await user.click(screen.getByRole("button", { name: "Actualizar detalle" }));
    expect(await screen.findByText(address)).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("+573001234567")).toBeTruthy();
  });

  it("preserves contact data during a failed refresh and recovers with current backend values", async () => {
    const mock = server();
    const user = userEvent.setup();
    render(<App />);
    await login(user);
    await openDetail(user);
    mock.setDetail(async () =>
      json({ message: "Servicio temporalmente ocupado." }, 503),
    );
    await user.click(screen.getByRole("button", { name: "Actualizar detalle" }));
    await screen.findByRole("alert");
    expect(screen.getByText("+573001234567")).toBeTruthy();
    mock.setDetail(async () =>
      json({ ...laundryDetails(), contactPhone: "+573009999999" }),
    );
    await user.click(screen.getByRole("button", { name: "Actualizar detalle" }));
    expect(await screen.findByText("+573009999999")).toBeTruthy();
    expect(screen.queryByText("+573001234567")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Administrative login and operating status", () => {
  it("keeps sidebar navigation in the same document and preserves the authenticated session", async () => {
    const mock = server();
    const user = userEvent.setup();
    const originalUrl = window.location.href;
    render(<App />);
    await login(user);
    await screen.findByRole("button", { name: "Gestionar Lavandería Norte" });
    try {
      for (const link of screen.getAllByRole<HTMLAnchorElement>("link")) {
        const destination = new URL(link.href);
        expect(destination.origin).toBe(window.location.origin);
        expect(destination.pathname).toBe(window.location.pathname);
        expect(destination.search).toBe(window.location.search);
        expect(destination.hash).not.toBe("");
        expect(
          document.getElementById(destination.hash.slice(1)),
        ).not.toBeNull();
        await user.click(link);
        await waitFor(() =>
          expect(window.location.hash).toBe(destination.hash),
        );
        expect(
          screen.getByRole("button", { name: "Cerrar sesión" }),
        ).toBeTruthy();
      }
      await user.click(
        screen.getByRole("button", { name: "Actualizar lista" }),
      );
      await waitFor(() =>
        expect(
          mock.requests.filter((entry) =>
            entry.path.startsWith("/admin/laundries?"),
          ).length,
        ).toBe(2),
      );
      expect(
        mock.requests.filter((entry) => entry.path === "/auth/login"),
      ).toHaveLength(1);
      expect(
        mock.requests.filter((entry) => entry.path === "/auth/logout"),
      ).toHaveLength(0);
      expect(
        mock.requests
          .filter((entry) => entry.path.startsWith("/admin/"))
          .every(
            (entry) =>
              entry.headers.get("Authorization") ===
              "Bearer test-memory-only-token",
          ),
      ).toBe(true);
    } finally {
      window.history.replaceState(null, "", originalUrl);
    }
  });
  it("rejects a customer login, revokes its provisional session and stores no browser credentials", async () => {
    const mock = server("CUSTOMER");
    const user = userEvent.setup();
    const local = vi.spyOn(Storage.prototype, "setItem");
    render(<App />);
    await login(user);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "no tiene acceso",
    );
    expect(screen.queryByRole("heading", { name: "Lavanderías" })).toBeNull();
    expect(mock.requests.some((entry) => entry.path === "/auth/logout")).toBe(
      true,
    );
    expect(local).not.toHaveBeenCalled();
    expect(
      (screen.getByLabelText("Contraseña") as HTMLInputElement).value,
    ).toBe("");
  });
  it("requires review and explicit confirmation, then refreshes state and audit history", async () => {
    const mock = server();
    const user = userEvent.setup();
    render(<App />);
    await login(user);
    await openDetail(user);
    await review(user);
    expect(mock.writes).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Confirmar cambio" }));
    await screen.findByText("Cambio confirmado. Estado actual: Activa.");
    await screen.findByText(/^Administración ·/);
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Datos del establecimiento" })
          .closest("[aria-busy]")?.getAttribute("aria-busy"),
      ).toBe("false"),
    );
    expect(screen.getByText("Calle 80 # 20-30")).toBeTruthy();
    expect(screen.getByText("+573001234567")).toBeTruthy();
    expect(mock.writes).toHaveLength(1);
    expect(mock.writes[0]).toMatchObject({
      expectedVersion: 0,
      status: "ACTIVE",
      confirm: true,
      reason: "Revisión operativa aprobada",
    });
    expect(mock.writes[0].requestId).toMatch(/^[a-f0-9-]{36}$/);
    expect(
      mock.requests
        .filter((entry) => entry.path.startsWith("/admin"))
        .every(
          (entry) =>
            entry.headers.get("Authorization") ===
            "Bearer test-memory-only-token",
        ),
    ).toBe(true);
  });
  it("requires a suspension reason and allows review after completing it", async () => {
    const mock = server();
    mock.commit({
      status: "ACTIVE",
      expectedVersion: 0,
      reason: "Activación inicial aprobada",
      requestId: crypto.randomUUID(),
      confirm: true,
    });
    const user = userEvent.setup();
    render(<App />);
    await login(user);
    await openDetail(user);
    await user.selectOptions(screen.getByLabelText("Acción"), "SUSPENDED");
    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: "Revisar cambio",
    });
    const reason = screen.getByLabelText<HTMLInputElement>("Motivo");
    expect(button.disabled).toBe(false);
    expect(
      screen.getByText(
        /Motivo obligatorio para activar, suspender o reactivar/,
      ),
    ).toBeTruthy();
    await user.click(button);
    expect(reason.validity.valueMissing).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mock.writes).toHaveLength(0);
    await user.type(reason, "Corto");
    await user.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mock.writes).toHaveLength(0);
    await user.clear(reason);
    await user.type(reason, "Suspensión temporal por mantenimiento");
    await user.click(button);
    await screen.findByRole("dialog");
    expect(mock.writes).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Confirmar cambio" }));
    await screen.findByText("Cambio confirmado. Estado actual: Suspendida.");
    expect(mock.writes).toHaveLength(1);
    expect(mock.writes[0]).toMatchObject({
      status: "SUSPENDED",
      expectedVersion: 1,
      reason: "Suspensión temporal por mantenimiento",
      confirm: true,
    });
  });
  it("retries the identical operation after a lost response without creating another event", async () => {
    const mock = server();
    let saved: ReturnType<typeof mock.commit>;
    mock.setPatch(async (body) => {
      if (mock.writes.length === 1) {
        saved = mock.commit(body);
        throw new TypeError("connection lost after commit");
      }
      return json({ ...saved, replayed: true });
    });
    const user = userEvent.setup();
    render(<App />);
    await login(user);
    await openDetail(user);
    await review(user);
    await user.click(screen.getByRole("button", { name: "Confirmar cambio" }));
    await user.click(
      await screen.findByRole("button", { name: "Reintentar confirmación" }),
    );
    await screen.findByText("Cambio confirmado. Estado actual: Activa.");
    expect(mock.writes).toHaveLength(2);
    expect(mock.writes[0]).toEqual(mock.writes[1]);
  });
  it("refreshes a conflict without automatically resubmitting the previously confirmed change", async () => {
    const mock = server();
    mock.setPatch(async () => {
      mock.commit({
        status: "ACTIVE",
        expectedVersion: 0,
        reason: "Cambio de otro administrador",
        requestId: crypto.randomUUID(),
        confirm: true,
      });
      return json(
        {
          code: "STATUS_CONFLICT",
          message: "Otro administrador cambió esta lavandería.",
        },
        409,
      );
    });
    const user = userEvent.setup();
    render(<App />);
    await login(user);
    await openDetail(user);
    await review(user);
    await user.click(screen.getByRole("button", { name: "Confirmar cambio" }));
    await screen.findByText("Otro administrador cambió esta lavandería.");
    expect(
      (
        screen.getByRole("button", {
          name: "Confirmar cambio",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await user.click(screen.getByRole("button", { name: "Volver al detalle" }));
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Acción") as HTMLSelectElement).disabled,
      ).toBe(false),
    );
    expect(mock.writes).toHaveLength(1);
    expect(screen.getByRole("option", { name: "Suspender" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("discards a late detail response after selecting a different laundry", async () => {
    const mock = server();
    let release!: (response: Response) => void;
    mock.setDetail(async (id) =>
      id === firstId
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : json(laundryDetails(laundry(secondId, "Lavandería Sur"))),
    );
    const user = userEvent.setup();
    render(<App />);
    await login(user);
    await user.click(
      await screen.findByRole("button", { name: "Gestionar Lavandería Norte" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Gestionar Lavandería Sur" }),
    );
    await screen.findByRole("heading", { name: "Lavandería Sur" });
    release(json(laundryDetails()));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Lavandería Sur" }),
      ).toBeTruthy(),
    );
    expect(
      screen.queryByRole("heading", { name: "Lavandería Norte" }),
    ).toBeNull();
    expect(screen.getByText("Carrera 7 # 10-20")).toBeTruthy();
    expect(screen.getByText("+573007654321")).toBeTruthy();
    expect(screen.queryByText("+573001234567")).toBeNull();
  });
  it("clears a revoked session even when the API returns a non-JSON 401", async () => {
    const mock = server();
    const user = userEvent.setup();
    render(<App />);
    await login(user);
    await screen.findByRole("button", { name: "Gestionar Lavandería Norte" });
    mock.expire();
    await user.click(screen.getByRole("button", { name: "Actualizar lista" }));
    await screen.findByRole("heading", { name: "Gestiona la operación" });
    expect(screen.getByRole("status").textContent).toContain(
      "Tu sesión terminó",
    );
  });
});
