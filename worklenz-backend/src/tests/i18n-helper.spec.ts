import fs from "fs";
import path from "path";
import db from "../config/db";
import { initializeI18n } from "../config/i18n";
import { I18nHelper } from "../shared/i18n-helper";
import { ExternalNotificationsService } from "../services/external-notifications.service";

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn() },
}));

describe("I18nHelper and Backend i18n", () => {
  beforeAll(async () => {
    await initializeI18n();
  });

  describe("Notifications Translation", () => {
    it("should translate notification messages in Italian", () => {
      const text = I18nHelper.translate("notifications.taskAssigned", "it", {
        reporter: "Alice",
        task: "Design System",
      });
      expect(text).toBe("<b>Alice</b> ti ha assegnato a <b>Design System</b>");
    });
    it("should translate notification message in English", () => {
      const text = I18nHelper.translate(
        "notifications.taskAssigned",
        "en",
        { reporter: "Alice", task: "Design System" }
      );
      expect(text).toBe("<b>Alice</b> has assigned you to <b>Design System</b>");
    });

    it("should translate notification message in German", () => {
      const text = I18nHelper.translate(
        "notifications.taskAssigned",
        "de",
        { reporter: "Alice", task: "Design System" }
      );
      expect(text).toBe("<b>Alice</b> hat Ihnen <b>Design System</b> zugewiesen");
    });

    it("should translate notification message in French", () => {
      const text = I18nHelper.translate(
        "notifications.taskAssigned",
        "fr",
        { reporter: "Alice", task: "Design System" }
      );
      expect(text).toBe("<b>Alice</b> vous a assigné à <b>Design System</b>");
    });

    it("should translate notification message in Polish", () => {
      const text = I18nHelper.translate(
        "notifications.taskAssigned",
        "pl",
        { reporter: "Alice", task: "Design System" }
      );
      expect(text).toBe("<b>Alice</b> przypisał(a) Cię do <b>Design System</b>");
    });

    it("should translate notification message in Spanish", () => {
      const text = I18nHelper.translate(
        "notifications.taskAssigned",
        "es",
        { reporter: "Alice", task: "Design System" }
      );
      expect(text).toBe("<b>Alice</b> te ha asignado en <b>Design System</b>");
    });

    it("should translate notification message in Portuguese", () => {
      const text = I18nHelper.translate(
        "notifications.taskAssigned",
        "pt",
        { reporter: "Alice", task: "Design System" }
      );
      expect(text).toBe("<b>Alice</b> atribuiu-lhe <b>Design System</b>");
    });

    it("should translate notification message in Albanian", () => {
      const text = I18nHelper.translate(
        "notifications.taskAssigned",
        "alb",
        { reporter: "Alice", task: "Design System" }
      );
      expect(text).toBe("<b>Alice</b> ju ka caktuar në <b>Design System</b>");
    });

    it("should translate notification message in Chinese", () => {
      const text = I18nHelper.translate(
        "notifications.taskAssigned",
        "zh",
        { reporter: "Alice", task: "Design System" }
      );
      expect(text).toBe("<b>Alice</b> 已将 <b>Design System</b> 指派给您");
    });
  });

  describe("Russian (ru) locale", () => {
    it("should map the ru database language to the ru locale", async () => {
      (db.query as jest.Mock).mockResolvedValueOnce({ rows: [{ language: "ru" }] });
      await expect(I18nHelper.getUserLanguage("user-1")).resolves.toBe("ru");
    });

    it("should keep mapping the other database languages", async () => {
      (db.query as jest.Mock).mockResolvedValueOnce({ rows: [{ language: "zh_cn" }] });
      await expect(I18nHelper.getUserLanguage("user-1")).resolves.toBe("zh");
    });

    it("should translate notification messages in Russian", () => {
      const text = I18nHelper.translate("notifications.taskAssigned", "ru", {
        reporter: "Alice",
        task: "Design System",
      });
      expect(text).toBe("<b>Alice</b> назначил(а) вас исполнителем задачи <b>Design System</b>");
      expect(I18nHelper.translate("notifications.security.invitationsPaused", "ru")).toBe(
        "Приглашения временно приостановлены. Обратитесь к администратору."
      );
    });

    it("should translate external integration texts in Russian", () => {
      expect(I18nHelper.translate("external.slack.task_created.title", "ru")).toBe("Задача создана");
      expect(I18nHelper.translate("external.slack.updatedByWithUser", "ru", { user: "Alice" })).toBe(
        "Обновил(а): Alice"
      );
      expect(I18nHelper.translate("external.teams.assignees", "ru")).toBe("Исполнители");
    });

    it("should ship a ru copy of every en locale file with the same key tree", () => {
      const localesDir = path.resolve(__dirname, "../public/locales");
      const listFiles = (dir: string, prefix = ""): string[] =>
        fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
          entry.isDirectory()
            ? listFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`)
            : entry.name.endsWith(".json")
              ? [`${prefix}${entry.name}`]
              : []
        );
      const pluralSuffix = /_(zero|one|two|few|many|other)$/;
      const leafKeys = (value: unknown, prefix = ""): string[] =>
        value !== null && typeof value === "object"
          ? Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
              leafKeys(child, prefix ? `${prefix}.${key}` : key)
            )
          : [prefix.replace(pluralSuffix, "_plural")];

      const enFiles = listFiles(path.join(localesDir, "en")).sort();
      expect(enFiles).toHaveLength(78);
      expect(listFiles(path.join(localesDir, "ru")).sort()).toEqual(enFiles);

      for (const file of enFiles) {
        const en = JSON.parse(fs.readFileSync(path.join(localesDir, "en", file), "utf8"));
        const ru = JSON.parse(fs.readFileSync(path.join(localesDir, "ru", file), "utf8"));
        const enKeys = new Set(leafKeys(en));
        const ruKeys = new Set(leafKeys(ru));
        expect({ file, keys: [...ruKeys].sort() }).toEqual({ file, keys: [...enKeys].sort() });
      }
    });
  });

  describe("External Integrations (Slack & Teams)", () => {
    it("should translate Slack message titles in English and Spanish", () => {
      const textEn = I18nHelper.translate("external.slack.task_created.title", "en");
      expect(textEn).toBe("Task Created");

      const textEs = I18nHelper.translate("external.slack.task_created.title", "es");
      expect(textEs).toBe("Tarea creada");
    });

    it("should translate Teams fields in French and German", () => {
      const textFr = I18nHelper.translate("external.teams.assignees", "fr");
      expect(textFr).toBe("Assignés");

      const textDe = I18nHelper.translate("external.teams.assignees", "de");
      expect(textDe).toBe("Zugewiesene");
    });

    it("should format Slack message with localized strings in Spanish", () => {
      const taskData = {
        task_id: "t1",
        task_name: "Auth Feature",
        project_id: "p1",
        project_name: "Core App",
        status_name: "In Progress",
        status_color: "#3AA3E3",
        assignee_names: ["Bob"],
        task_url: "http://localhost/task"
      };

      const slackEs = (ExternalNotificationsService as any).formatSlackMessage(
        "task_created",
        taskData,
        "Alice",
        "es"
      );
      expect(slackEs.text).toContain("Tarea creada");
      expect(slackEs.blocks[0].text.text).toContain("Tarea creada");
      expect(slackEs.blocks[0].accessory.text.text).toBe("Ver tarea");
    });

    it("should format Teams message with localized strings in French", () => {
      const taskData = {
        task_id: "t1",
        task_name: "Auth Feature",
        project_id: "p1",
        project_name: "Core App",
        status_name: "In Progress",
        assignee_names: ["Bob"],
        task_url: "http://localhost/task"
      };

      const teamsFr = (ExternalNotificationsService as any).formatTeamsMessage(
        "task_created",
        taskData,
        "Alice",
        "fr"
      );
      const card = teamsFr.attachments[0].content;
      expect(card.body[0].text).toContain("Tâche créée");
      expect(card.body[2].actions[0].title).toBe("Afficher la tâche");
    });
  });

  describe("Key normalization and fallbacks", () => {
    it("should support both dot notation and colon namespace notation", () => {
      const dotNotation = I18nHelper.translate(
        "notifications.commentAdded",
        "en",
        { user: "Bob", task: "API Docs" }
      );
      const colonNotation = I18nHelper.translate(
        "notifications:commentAdded",
        "en",
        { user: "Bob", task: "API Docs" }
      );
      expect(dotNotation).toBe("<b>Bob</b> added a comment on <b>API Docs</b>");
      expect(colonNotation).toBe(dotNotation);
    });

    it("should fallback gracefully if translation key is missing", () => {
      const fallbackText = I18nHelper.translate(
        "notifications.nonExistentKey",
        "en",
        { defaultValue: "Default Notification" }
      );
      expect(fallbackText).toBe("Default Notification");
    });
  });
});
