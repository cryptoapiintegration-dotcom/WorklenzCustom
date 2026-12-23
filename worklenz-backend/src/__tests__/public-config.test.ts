import express from "express";
import http from "http";
import publicConfigRouter from "../routes/public-config-router";
import { isSimplifiedUiEnabled } from "../shared/simplified-ui";

const original = process.env.WORKLENZ_SIMPLIFIED_UI;

const setFlag = (value: string | undefined): void => {
  if (value === undefined) {
    delete process.env.WORKLENZ_SIMPLIFIED_UI;
    return;
  }
  process.env.WORKLENZ_SIMPLIFIED_UI = value;
};

afterAll(() => setFlag(original));

describe("isSimplifiedUiEnabled", () => {
  it.each([undefined, "", "false", "TRUE", "True", "1", "yes", " true "])(
    "treats %p as disabled",
    value => {
      setFlag(value);
      expect(isSimplifiedUiEnabled()).toBe(false);
    },
  );

  it("is enabled only for the exact string 'true'", () => {
    setFlag("true");
    expect(isSimplifiedUiEnabled()).toBe(true);
  });
});

describe("GET /api/v1/public/config", () => {
  let server: http.Server;
  let baseUrl: string;
  const isLoggedIn = jest.fn((_req, res) => res.status(401).json({ done: false }));

  beforeAll(async () => {
    const app = express();
    // Same ordering as app.ts: public config first, authenticated router after.
    app.use("/api/v1/public", publicConfigRouter);
    app.use("/api/v1", isLoggedIn);
    await new Promise<void>(resolve => {
      server = app.listen(0, "127.0.0.1", () => {
        baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  it("returns simplified_ui=false by default, without authentication", async () => {
    setFlag(undefined);
    const res = await fetch(`${baseUrl}/api/v1/public/config`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ simplified_ui: false });
    expect(isLoggedIn).not.toHaveBeenCalled();
  });

  it("returns simplified_ui=true when WORKLENZ_SIMPLIFIED_UI=true", async () => {
    setFlag("true");
    const res = await fetch(`${baseUrl}/api/v1/public/config`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ simplified_ui: true });
  });

  it("returns false for non-strict values", async () => {
    setFlag("1");
    const res = await fetch(`${baseUrl}/api/v1/public/config`);
    expect(await res.json()).toEqual({ simplified_ui: false });
  });

  it("does not expose other /api/v1 routes without authentication", async () => {
    const res = await fetch(`${baseUrl}/api/v1/projects`);
    expect(res.status).toBe(401);
  });
});
