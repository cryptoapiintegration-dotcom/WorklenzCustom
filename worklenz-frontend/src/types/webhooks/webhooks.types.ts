export type WebhookEventCategory = 'task' | 'project' | 'team' | 'system';

export interface IWebhookEventDescriptor {
  event: string;
  category: WebhookEventCategory;
  description: string;
}

export interface IWebhook {
  id: string;
  team_id: string;
  organization_id: string;
  project_id: string | null;
  project_name?: string | null;
  name: string;
  url: string;
  events: string[];
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface IWebhookCreated extends IWebhook {
  secret: string;
}

export type WebhookDeliveryStatus = 'pending' | 'processing' | 'delivered' | 'failed';

export interface IWebhookDelivery {
  id: string;
  webhook_id: string;
  event_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  status: WebhookDeliveryStatus;
  attempts: number;
  next_attempt_at: string;
  response_status: number | null;
  response_body_excerpt: string | null;
  error_message: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface IWebhookDeliveriesResponse {
  total: number;
  data: IWebhookDelivery[];
}

export interface ICreateWebhookPayload {
  name: string;
  url: string;
  events: string[];
  project_id?: string | null;
  is_active?: boolean;
  secret?: string;
}

export interface IUpdateWebhookPayload {
  name?: string;
  url?: string;
  events?: string[];
  project_id?: string | null;
  is_active?: boolean;
}

export type ServiceTokenScope = 'read' | 'write';

export interface IServiceToken {
  id: string;
  team_id: string;
  organization_id: string;
  user_id: string;
  name: string;
  token_prefix: string;
  scopes: ServiceTokenScope[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
  user_name?: string;
  issued_by?: string | null;
  issued_by_name?: string | null;
  on_behalf?: boolean;
  can_rotate?: boolean;
}

/** A Member of the workspace a service token can be issued for. */
export interface IServiceTokenAccount {
  id: string;
  name: string;
  email: string;
}

export interface IServiceTokenCreated extends IServiceToken {
  token: string;
}

export interface ICreateServiceTokenPayload {
  name: string;
  scopes?: ServiceTokenScope[];
  expires_at?: string | null;
  /** Account the token acts as; omitted for the caller's own token. */
  user_id?: string;
}
