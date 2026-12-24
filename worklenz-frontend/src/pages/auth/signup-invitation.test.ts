import { describe, expect, it } from 'vitest';
import { getSignupInvitationFields } from './signup-invitation';

describe('getSignupInvitationFields', () => {
  it('returns nothing for a public (non-invited) signup', () => {
    expect(getSignupInvitationFields({ teamId: '', teamMemberId: '' }, undefined)).toEqual({});
  });

  it('returns team, member and token for an invitation signup', () => {
    expect(getSignupInvitationFields({ teamId: 't1', teamMemberId: 'm1' }, 'tok')).toEqual({
      team_id: 't1',
      team_member_id: 'm1',
      invitation_token: 'tok',
    });
  });

  it('does not attach a token without a team member', () => {
    expect(getSignupInvitationFields({ teamId: 't1', teamMemberId: '' }, 'tok')).toEqual({
      team_id: 't1',
    });
  });
});
