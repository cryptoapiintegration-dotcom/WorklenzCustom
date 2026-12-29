import type { APIRequestContext } from '@playwright/test';

/** Envelope used by every Worklenz REST endpoint (`ServerResponse` in the backend). */
export interface Envelope<T = any> {
  done: boolean;
  body: T;
  title?: string | null;
  message?: string | null;
}

export interface ApiResult<T = any> {
  status: number;
  envelope: Envelope<T> | null;
  /** `envelope.body` for convenience. */
  body: T;
}

/**
 * Thin wrapper over an APIRequestContext that talks to the Worklenz backend.
 * State-changing calls need the CSRF token of the current session in `x-csrf-token`; it is
 * requested right before each write so it can never be stale.
 */
export class ApiClient {
  constructor(
    readonly request: APIRequestContext,
    private readonly baseUrl = '',
  ) {}

  private async csrfToken(): Promise<string> {
    const response = await this.request.get(`${this.baseUrl}/csrf-token`);
    const json = await response.json();
    if (!json?.token) throw new Error(`No CSRF token in response: ${JSON.stringify(json)}`);
    return json.token as string;
  }

  async call<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, data?: unknown): Promise<ApiResult<T>> {
    const headers: Record<string, string> = {};
    if (method !== 'GET') headers['x-csrf-token'] = await this.csrfToken();
    const response = await this.request.fetch(`${this.baseUrl}${url}`, { method, data, headers, maxRedirects: 0 });
    let envelope: Envelope<T> | null = null;
    try {
      envelope = (await response.json()) as Envelope<T>;
    } catch {
      envelope = null;
    }
    return { status: response.status(), envelope, body: envelope?.body as T };
  }

  get<T = any>(url: string) {
    return this.call<T>('GET', url);
  }
  post<T = any>(url: string, data?: unknown) {
    return this.call<T>('POST', url, data);
  }
  put<T = any>(url: string, data?: unknown) {
    return this.call<T>('PUT', url, data);
  }
  delete<T = any>(url: string) {
    return this.call<T>('DELETE', url);
  }

  /** Like `call` but fails the test setup loudly when the backend reports `done: false`. */
  async must<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, data?: unknown): Promise<T> {
    const result = await this.call<T>(method, url, data);
    if (result.status >= 400 || !result.envelope?.done) {
      throw new Error(
        `${method} ${url} failed: HTTP ${result.status} ${JSON.stringify(result.envelope)}`,
      );
    }
    return result.body;
  }

  // ---------------------------------------------------------------------------------------
  // Domain helpers (fast fixture setup; the behaviour under test is driven through the UI)
  // ---------------------------------------------------------------------------------------

  async session(): Promise<{ authenticated: boolean; user?: any }> {
    const response = await this.request.get(`${this.baseUrl}/secure/verify?strategy=login`);
    return response.json();
  }

  async statusIds(projectId: string): Promise<Record<string, string>> {
    const statuses = await this.must<Array<{ id: string; name: string }>>('GET', `/api/v1/statuses?project=${projectId}`);
    return Object.fromEntries(statuses.map((status) => [status.name, status.id]));
  }

  /** Task priority name -> id (Low / Medium / High / Critical). */
  async priorityIds(): Promise<Record<string, string>> {
    const priorities = await this.must<Array<{ id: string; name: string }>>('GET', '/api/v1/task-priorities');
    return Object.fromEntries(priorities.map((priority) => [priority.name, priority.id]));
  }

  async createProject(name: string): Promise<string> {
    const statuses = await this.must<Array<{ id: string; is_default: boolean }>>('GET', '/api/v1/project-statuses');
    const healths = await this.must<Array<{ id: string }>>('GET', '/api/v1/project-healths');
    const project = await this.must<{ id: string }>('POST', '/api/v1/projects', {
      name,
      color_code: '#154c9b',
      status_id: (statuses.find((status) => status.is_default) ?? statuses[0]).id,
      health_id: healths[0].id,
      notes: '',
      project_type: 'general',
    });
    return project.id;
  }

  async listProjects(): Promise<Array<{ id: string; name: string }>> {
    const result = await this.must<{ data: Array<{ id: string; name: string }> }>('GET', '/api/v1/projects?index=1&size=100');
    return result.data;
  }

  async createTask(
    projectId: string,
    name: string,
    options: { status?: string; parentTaskId?: string; priority?: string } = {},
  ): Promise<string> {
    const statusId = options.status ? (await this.statusIds(projectId))[options.status] : undefined;
    if (options.status && !statusId) throw new Error(`Unknown status "${options.status}"`);
    const priorityId = options.priority ? (await this.priorityIds())[options.priority] : undefined;
    if (options.priority && !priorityId) throw new Error(`Unknown priority "${options.priority}"`);
    const result = await this.must<{ task_id: { id: string } }>('POST', '/api/v1/tasks/quick-task', {
      name,
      priority_id: priorityId,
      project_id: projectId,
      status_id: statusId,
      parent_task_id: options.parentTaskId,
    });
    return result.task_id.id;
  }

  async getTask(taskId: string, projectId: string) {
    const info = await this.must<{ task: any; priorities: Array<{ id: string; name: string }>; statuses: Array<{ id: string; name: string }> }>(
      'GET',
      `/api/v1/tasks/info?task_id=${taskId}&project_id=${projectId}`,
    );
    const statusName = info.statuses.find((status) => status.id === info.task.status_id)?.name;
    const priorityName = info.priorities.find((priority) => priority.id === info.task.priority_id)?.name;
    return { ...info.task, statusName, priorityName } as {
      id: string;
      name: string;
      description: string | null;
      status_id: string;
      priority_id: string | null;
      statusName?: string;
      priorityName?: string;
      assignees: string[];
      assignee_names: Array<{ name: string; team_member_id: string }>;
      labels: Array<{ id?: string; name: string }>;
      sub_tasks_count: number;
      parent_task_id: string | null;
    };
  }

  /** Direct subtasks of `parentTaskId` (id and name), as the drawer lists them. */
  async getSubtasks(parentTaskId: string): Promise<Array<{ id: string; name: string }>> {
    return this.must('GET', `/api/v1/sub-tasks/${parentTaskId}`);
  }

  async getComments(taskId: string): Promise<Array<{ id: string; content: string; created_by?: string; user_name?: string }>> {
    return this.must('GET', `/api/v1/task-comments/${taskId}`);
  }

  /** Both directions of the dependency graph: `blocked_by` (tasks blocking `taskId`) and `blocks` (tasks blocked by it). */
  async getDependencies(taskId: string): Promise<{
    blocked_by: Array<{ id: string; related_task_id: string; task_name: string | null; dependency_type: string }>;
    blocks: Array<{ id: string; related_task_id: string; task_name: string | null; dependency_type: string }>;
  }> {
    return this.must('GET', `/api/v1/task-dependencies/${taskId}`);
  }

  async getActivityLogs(taskId: string): Promise<{ logs: Array<Record<string, any>> }> {
    return this.must('GET', `/api/v1/activity-logs/${taskId}`);
  }
}
