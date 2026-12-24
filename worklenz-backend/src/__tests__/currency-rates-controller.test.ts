import { EventEmitter } from "events";

jest.mock("https", () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

jest.unmock("../models/server-response");
jest.unmock("../controllers/currency-rates-controller");

import https from "https";
import CurrencyRatesController from "../controllers/currency-rates-controller";

const getMock = https.get as unknown as jest.Mock;

const PRIMARY = "https://primary.example.com/v1/currencies";
const FALLBACK = "https://fallback.example.com/v1/currencies";

function mockResponse() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.send = jest.fn().mockReturnValue(res);
  return res;
}

/** Route https.get by URL: a payload string answers 200, an Error fails the request. */
function routeHttps(routes: Record<string, string | Error>) {
  getMock.mockImplementation((url: string, _options: unknown, callback: (res: EventEmitter) => void) => {
    const request: any = new EventEmitter();
    request.destroy = jest.fn((err?: Error) => err && request.emit("error", err));
    const outcome = routes[url];
    setImmediate(() => {
      if (outcome instanceof Error) {
        request.emit("error", outcome);
        return;
      }
      const res: any = new EventEmitter();
      res.statusCode = 200;
      res.resume = jest.fn();
      callback(res);
      res.emit("data", outcome);
      res.emit("end");
    });
    return request;
  });
}

const originalPrimary = process.env.CURRENCY_API_PRIMARY_URL;
const originalFallback = process.env.CURRENCY_API_FALLBACK_URL;

afterEach(() => {
  if (originalPrimary === undefined) delete process.env.CURRENCY_API_PRIMARY_URL;
  else process.env.CURRENCY_API_PRIMARY_URL = originalPrimary;
  if (originalFallback === undefined) delete process.env.CURRENCY_API_FALLBACK_URL;
  else process.env.CURRENCY_API_FALLBACK_URL = originalFallback;
});

describe("CurrencyRatesController.getRates", () => {
  it("returns a clear 503 message when the primary API URL is not configured", async () => {
    delete process.env.CURRENCY_API_PRIMARY_URL;
    const res = mockResponse();

    await CurrencyRatesController.getRates({ query: { base: "AAA" } } as any, res);

    expect(getMock).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
    const body = res.send.mock.calls[0][0];
    expect(body.done).toBe(false);
    expect(body.message).toContain("CURRENCY_API_PRIMARY_URL");
    expect(body.message).not.toBe("Unknown error has occurred.");
  });

  it("returns a clear 503 message when the primary fails and no fallback is configured", async () => {
    process.env.CURRENCY_API_PRIMARY_URL = PRIMARY;
    delete process.env.CURRENCY_API_FALLBACK_URL;
    routeHttps({ [`${PRIMARY}/bbb.json`]: new Error("ECONNREFUSED") });
    const res = mockResponse();

    await CurrencyRatesController.getRates({ query: { base: "BBB" } } as any, res);

    expect(res.status).toHaveBeenCalledWith(503);
    const body = res.send.mock.calls[0][0];
    expect(body.done).toBe(false);
    expect(body.message).toContain("CURRENCY_API_FALLBACK_URL");
  });

  it("returns a clear 503 message when both providers are unreachable", async () => {
    process.env.CURRENCY_API_PRIMARY_URL = PRIMARY;
    process.env.CURRENCY_API_FALLBACK_URL = FALLBACK;
    routeHttps({
      [`${PRIMARY}/ccc.json`]: new Error("ECONNREFUSED"),
      [`${FALLBACK}/ccc.json`]: new Error("ETIMEDOUT"),
    });
    const res = mockResponse();

    await CurrencyRatesController.getRates({ query: { base: "CCC" } } as any, res);

    expect(getMock).toHaveBeenCalledTimes(2);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.send.mock.calls[0][0].message).toMatch(/primary and the fallback/);
  });

  it("returns a clear 503 message for a malformed or unexpected response", async () => {
    process.env.CURRENCY_API_PRIMARY_URL = PRIMARY;
    delete process.env.CURRENCY_API_FALLBACK_URL;
    routeHttps({
      [`${PRIMARY}/ddd.json`]: "<html>not json</html>",
      [`${PRIMARY}/eee.json`]: JSON.stringify({ date: "2026-01-01" }),
    });

    const badJson = mockResponse();
    await CurrencyRatesController.getRates({ query: { base: "DDD" } } as any, badJson);
    expect(badJson.status).toHaveBeenCalledWith(503);
    expect(badJson.send.mock.calls[0][0].message).toMatch(/invalid response/);

    const badShape = mockResponse();
    await CurrencyRatesController.getRates({ query: { base: "EEE" } } as any, badShape);
    expect(badShape.status).toHaveBeenCalledWith(503);
    expect(badShape.send.mock.calls[0][0].message).toMatch(/unexpected response/);
  });

  it("keeps the success payload unchanged and falls back to the mirror", async () => {
    process.env.CURRENCY_API_PRIMARY_URL = PRIMARY;
    process.env.CURRENCY_API_FALLBACK_URL = FALLBACK;
    routeHttps({
      [`${PRIMARY}/fff.json`]: new Error("ECONNREFUSED"),
      [`${FALLBACK}/fff.json`]: JSON.stringify({ date: "2026-07-27", fff: { eur: 0.5, usd: 2 } }),
    });
    const res = mockResponse();

    await CurrencyRatesController.getRates({ query: { base: "fff" } } as any, res);

    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.send.mock.calls[0][0];
    expect(body.done).toBe(true);
    expect(body.body).toMatchObject({
      base: "FFF",
      rates: { EUR: 0.5, USD: 2 },
      date: "2026-07-27",
      cached: false,
    });
    expect(typeof body.body.fetched_at).toBe("string");
  });
});
