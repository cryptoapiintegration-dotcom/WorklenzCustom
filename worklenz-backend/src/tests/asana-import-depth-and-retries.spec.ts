import axios from "axios";
import AsanaProvider, {
  MAX_SUBTASK_DEPTH,
} from "../services/import-providers/asana-provider";
import {
  getWithRetries,
  parseRetryAfterMs,
} from "../services/import-providers/http-utils";
import ImportIngestionService from "../services/import-ingestion-service";
import ImportsService, { ImportJob } from "../services/imports-service";

jest.mock("axios");
jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  },
}));

const mockedAxios = axios as jest.MockedFunction<typeof axios>;

function createAsanaJob(): ImportJob {
  return {
    id: "job-asana-143",
    team_id: "team-1",
    organization_id: "org-1",
    user_id: "user-1",
    provider: "asana",
    flow_type: "direct",
    status: "pending",
    source_reference: {
      auth: { asana: { access_token: "test-asana-token" } },
      source: { asana: { projectId: "proj-1", projectName: "Migration" } },
    },
  } as unknown as ImportJob;
}

function make429Error(retryAfter?: string | number) {
  const err: any = new Error("Request failed with status code 429");
  err.response = {
    status: 429,
    headers: retryAfter !== undefined ? { "retry-after": retryAfter } : {},
  };
  return err;
}

describe("http-utils parseRetryAfterMs and getWithRetries", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("parses numeric seconds, HTTP dates, and caps at 60s", () => {
    expect(parseRetryAfterMs("3")).toBe(3000);
    expect(parseRetryAfterMs(0)).toBe(0);
    expect(parseRetryAfterMs("120")).toBe(60_000);
    expect(parseRetryAfterMs("invalid")).toBeNull();
    expect(parseRetryAfterMs(undefined)).toBeNull();

    const futureDate = new Date(Date.now() + 5000).toUTCString();
    const parsed = parseRetryAfterMs(futureDate);
    expect(parsed).not.toBeNull();
    expect(parsed!).toBeGreaterThanOrEqual(0);
    expect(parsed!).toBeLessThanOrEqual(6000);
  });

  it("retries up to 5 times on 429 using Retry-After header", async () => {
    const delays: number[] = [];
    const setTimeoutSpy = jest
      .spyOn(global, "setTimeout")
      .mockImplementation(((fn: (...args: any[]) => void, ms?: number) => {
        delays.push(ms ?? 0);
        fn();
        return 0 as unknown as NodeJS.Timeout;
      }) as typeof setTimeout);

    try {
      mockedAxios
        .mockRejectedValueOnce(make429Error("2"))
        .mockRejectedValueOnce(make429Error("4"))
        .mockResolvedValueOnce({ data: { ok: true } } as any);

      const data = await getWithRetries<{ ok: boolean }>({
        method: "GET",
        url: "https://app.asana.com/api/1.0/tasks/t1/subtasks",
      });

      expect(data).toEqual({ ok: true });
      expect(mockedAxios).toHaveBeenCalledTimes(3);
      expect(delays).toEqual([2000, 4000]);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it("throws after exhausting 5 retries on persistent 429", async () => {
    const delays: number[] = [];
    const setTimeoutSpy = jest
      .spyOn(global, "setTimeout")
      .mockImplementation(((fn: (...args: any[]) => void, ms?: number) => {
        delays.push(ms ?? 0);
        fn();
        return 0 as unknown as NodeJS.Timeout;
      }) as typeof setTimeout);

    try {
      mockedAxios.mockRejectedValue(make429Error("1"));

      await expect(
        getWithRetries({
          method: "GET",
          url: "https://app.asana.com/api/1.0/tasks/t1/subtasks",
        })
      ).rejects.toThrow("429");

      // 1 initial attempt + 5 retries = 6 attempts
      expect(mockedAxios).toHaveBeenCalledTimes(6);
      expect(delays).toEqual([1000, 1000, 1000, 1000, 1000]);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });
});

describe("AsanaProvider 9-level hierarchy and 429 warnings", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("imports a 9-level task chain with correct parent links and stops at level 9", async () => {
    expect(MAX_SUBTASK_DEPTH).toBe(9);

    mockedAxios.mockImplementation(async (config: any) => {
      const url: string = config.url || "";
      if (url.endsWith("/custom_field_settings")) {
        return { data: { data: [] } } as any;
      }
      if (url.endsWith("/sections")) {
        return { data: { data: [] } } as any;
      }
      if (url.endsWith("/projects/proj-1/tasks")) {
        return {
          data: {
            data: [{ gid: "L1", name: "Level 1 Task", completed: false }],
          },
        } as any;
      }
      if (url.endsWith("/stories") || url.endsWith("/attachments")) {
        return { data: { data: [] } } as any;
      }
      const match = url.match(/\/tasks\/L(\d+)\/subtasks$/);
      if (match) {
        const level = Number(match[1]);
        if (level < 9) {
          return {
            data: {
              data: [
                {
                  gid: `L${level + 1}`,
                  name: `Level ${level + 1} Task`,
                  completed: false,
                  num_subtasks: level + 1 < 9 ? 1 : 0,
                },
              ],
            },
          } as any;
        }
        return { data: { data: [] } } as any;
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const provider = new AsanaProvider();
    const result = await provider.ingest(createAsanaJob());

    expect(result.warnings).toEqual([]);
    expect(result.tasks).toHaveLength(9);

    const byId = new Map(
      (result.tasks || []).map((t) => [t.source_task_id, t])
    );
    expect(byId.get("L1")?.parent_source_task_id).toBeUndefined();
    for (let level = 2; level <= 9; level += 1) {
      expect(byId.get(`L${level}`)?.parent_source_task_id).toBe(
        `L${level - 1}`
      );
    }
    expect(byId.has("L10")).toBe(false);
  });

  it("emits a warning when a level-9 task has deeper subtasks (level 10+)", async () => {
    mockedAxios.mockImplementation(async (config: any) => {
      const url: string = config.url || "";
      if (url.endsWith("/custom_field_settings") || url.endsWith("/sections")) {
        return { data: { data: [] } } as any;
      }
      if (url.endsWith("/projects/proj-1/tasks")) {
        return {
          data: {
            data: [
              { gid: "L1", name: "Level 1 Task", completed: false, num_subtasks: 1 },
            ],
          },
        } as any;
      }
      if (url.endsWith("/stories") || url.endsWith("/attachments")) {
        return { data: { data: [] } } as any;
      }
      const match = url.match(/\/tasks\/L(\d+)\/subtasks$/);
      if (match) {
        const level = Number(match[1]);
        if (level < 9) {
          return {
            data: {
              data: [
                {
                  gid: `L${level + 1}`,
                  name: `Level ${level + 1} Task`,
                  completed: false,
                  num_subtasks: level + 1 === 9 ? 2 : 1,
                },
              ],
            },
          } as any;
        }
        return { data: { data: [] } } as any;
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const provider = new AsanaProvider();
    const result = await provider.ingest(createAsanaJob());

    expect(result.tasks).toHaveLength(9);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings?.[0]).toMatchObject({
      message: "Subtasks deeper than maximum supported depth were skipped",
      context: {
        provider: "asana",
        source_task_id: "L9",
        task_title: "Level 9 Task",
        depth: 9,
        max_depth: 9,
        skipped_subtasks_count: 2,
      },
    });
  });

  it("retries 429 subtasks fetch and logs warning in result and import_logs when retries are exhausted", async () => {
    const setTimeoutSpy = jest
      .spyOn(global, "setTimeout")
      .mockImplementation(((fn: (...args: any[]) => void) => {
        fn();
        return 0 as unknown as NodeJS.Timeout;
      }) as typeof setTimeout);

    const appendLogSpy = jest
      .spyOn(ImportsService, "appendLog")
      .mockResolvedValue();
    const upsertFieldsSpy = jest
      .spyOn(ImportsService, "upsertFields")
      .mockResolvedValue();
    const upsertHierarchySpy = jest
      .spyOn(ImportsService, "upsertHierarchy")
      .mockResolvedValue();
    const upsertStageTasksSpy = jest
      .spyOn(ImportsService, "upsertStageTasks")
      .mockResolvedValue();
    const upsertUserMappingsSpy = jest
      .spyOn(ImportsService, "upsertUserMappings")
      .mockResolvedValue();

    let l1Attempts = 0;
    let l2Attempts = 0;

    mockedAxios.mockImplementation(async (config: any) => {
      const url: string = config.url || "";
      if (url.endsWith("/custom_field_settings") || url.endsWith("/sections")) {
        return { data: { data: [] } } as any;
      }
      if (url.endsWith("/projects/proj-1/tasks")) {
        return {
          data: {
            data: [{ gid: "L1", name: "Root Task", completed: false }],
          },
        } as any;
      }
      if (url.endsWith("/stories") || url.endsWith("/attachments")) {
        return { data: { data: [] } } as any;
      }
      if (url.endsWith("/tasks/L1/subtasks")) {
        l1Attempts += 1;
        if (l1Attempts === 1) {
          throw make429Error("1");
        }
        return {
          data: {
            data: [{ gid: "L2", name: "Child Task", completed: false }],
          },
        } as any;
      }
      if (url.endsWith("/tasks/L2/subtasks")) {
        l2Attempts += 1;
        throw make429Error("1");
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    try {
      const job = createAsanaJob();
      const result = await ImportIngestionService.ingest(job);

      // L1 recovered after 1 retry
      expect(l1Attempts).toBe(2);
      // L2 exhausted 1 initial + 5 retries = 6 attempts
      expect(l2Attempts).toBe(6);

      // Imported L1 and L2, and recorded a warning for L2's subtasks
      expect(result.tasks?.map((t) => t.source_task_id)).toEqual(["L1", "L2"]);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings?.[0]).toMatchObject({
        message: "Failed to fetch subtasks for task",
        context: {
          provider: "asana",
          source_task_id: "L2",
          task_title: "Child Task",
          depth: 2,
          status: 429,
        },
      });

      // Logged to import_logs as a warning
      expect(appendLogSpy).toHaveBeenCalledWith(
        job.id,
        "warning",
        "Failed to fetch subtasks for task",
        expect.objectContaining({
          provider: "asana",
          source_task_id: "L2",
          status: 429,
        })
      );
    } finally {
      setTimeoutSpy.mockRestore();
      appendLogSpy.mockRestore();
      upsertFieldsSpy.mockRestore();
      upsertHierarchySpy.mockRestore();
      upsertStageTasksSpy.mockRestore();
      upsertUserMappingsSpy.mockRestore();
    }
  });
});
