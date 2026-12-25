jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn() },
}));
jest.mock("nodemailer", () => ({
  __esModule: true,
  default: { createTransport: jest.fn() },
  createTransport: jest.fn(),
}));

jest.unmock("../shared/email");

import nodemailer from "nodemailer";
import db from "../config/db";
import { sendEmail, sendEmailEnhanced } from "../shared/email";

const keys = ["EMAIL_PROVIDER", "EMAIL_FROM", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD"] as const;
const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));

afterAll(() => {
  for (const key of keys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
});

const message = { to: ["person@example.com"], subject: "Hi", html: "<p>Hello</p>" };

describe("sendEmail with SMTP disabled", () => {
  beforeEach(() => {
    process.env.EMAIL_PROVIDER = "smtp";
    process.env.EMAIL_FROM = "Worklenz <noreply@example.com>";
    process.env.SMTP_HOST = "";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_USER = "";
    process.env.SMTP_PASSWORD = "";
  });

  it("skips without touching the DB or nodemailer when SMTP_HOST is empty", async () => {
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(sendEmail(message)).resolves.toBeNull();

    const result = await sendEmailEnhanced(message);
    expect(result).toMatchObject({ success: false, error: { code: "EMAIL_DISABLED" } });
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
    expect((db as any).query).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("treats a whitespace-only SMTP_HOST as disabled", async () => {
    process.env.SMTP_HOST = "   ";

    const result = await sendEmailEnhanced(message);

    expect(result.error?.code).toBe("EMAIL_DISABLED");
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });
});
