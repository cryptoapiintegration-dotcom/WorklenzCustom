import { IUserSignUpRequest } from '@/types/auth/signup.types';

export interface ISignupInvitationParams {
  teamId: string;
  teamMemberId: string;
}

export type ISignupInvitationFields = Pick<
  IUserSignUpRequest,
  'team_id' | 'team_member_id' | 'invitation_token'
>;

/**
 * Invitation fields sent with BOTH `POST /secure/signup/check` and `POST /secure/signup`.
 * The check endpoint needs them too: with public signup disabled the server only lets an
 * invitation signup through when `team_id`, `team_member_id` and `invitation_token` are present.
 */
export const getSignupInvitationFields = (
  params: ISignupInvitationParams,
  invitationToken?: string
): ISignupInvitationFields => {
  const fields: ISignupInvitationFields = {};
  if (params.teamId) fields.team_id = params.teamId;
  if (params.teamMemberId) {
    fields.team_member_id = params.teamMemberId;
    fields.invitation_token = invitationToken;
  }
  return fields;
};
