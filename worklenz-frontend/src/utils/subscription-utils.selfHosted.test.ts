import { describe, expect, it } from 'vitest';
import {
  canUseFeature,
  hasBusinessFeatureAccess,
  isExpiredTrialSession,
  isFreeUser,
  isLicenseExpired,
  isSelfHostedSession,
} from './subscription-utils';
import type { ILocalSession } from '@/types/auth/local-session.types';

const session = (overrides: Partial<ILocalSession>) => overrides as ILocalSession;
const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

describe('isSelfHostedSession', () => {
  it('is true for deployment_mode self_hosted whatever the license type is', () => {
    for (const subscription_type of ['TRIAL', 'FREE', 'SELF_HOSTED']) {
      expect(isSelfHostedSession(session({ deployment_mode: 'self_hosted', subscription_type }))).toBe(true);
    }
  });

  it('is true for business_features_enabled and for the SELF_HOSTED license type', () => {
    expect(isSelfHostedSession(session({ business_features_enabled: true }))).toBe(true);
    expect(isSelfHostedSession(session({ subscription_type: 'SELF_HOSTED' }))).toBe(true);
  });

  it('is false for cloud sessions, sessions without deployment info and no session', () => {
    expect(isSelfHostedSession(session({ deployment_mode: 'cloud', subscription_type: 'TRIAL' }))).toBe(false);
    expect(isSelfHostedSession(session({ subscription_type: 'FREE' }))).toBe(false);
    expect(isSelfHostedSession(null)).toBe(false);
    expect(isSelfHostedSession(undefined)).toBe(false);
  });
});

describe('isFreeUser', () => {
  it('cloud: FREE is a free user, TRIAL is not, and a missing session counts as free', () => {
    expect(isFreeUser(session({ deployment_mode: 'cloud', subscription_type: 'FREE' }))).toBe(true);
    expect(isFreeUser(session({ subscription_type: 'FREE' }))).toBe(true);
    expect(isFreeUser(session({ subscription_type: 'TRIAL' }))).toBe(false);
    expect(isFreeUser(null)).toBe(true);
  });

  it('self-hosted: never a free user, even with a FREE license', () => {
    expect(isFreeUser(session({ deployment_mode: 'self_hosted', subscription_type: 'FREE' }))).toBe(false);
    expect(isFreeUser(session({ deployment_mode: 'self_hosted', subscription_type: 'TRIAL' }))).toBe(false);
    expect(isFreeUser(session({ deployment_mode: 'self_hosted', subscription_type: 'SELF_HOSTED' }))).toBe(false);
  });
});

describe('isExpiredTrialSession', () => {
  const expiredTrial = { subscription_type: 'TRIAL', valid_till_date: daysFromNow(-30) };

  it('cloud: an expired trial past the grace period is expired', () => {
    expect(isExpiredTrialSession(session(expiredTrial))).toBe(true);
    expect(isExpiredTrialSession(session({ ...expiredTrial, deployment_mode: 'cloud' }))).toBe(true);
    expect(isExpiredTrialSession(session({ subscription_type: 'TRIAL', valid_till_date: daysFromNow(10) }))).toBe(false);
  });

  it('self-hosted: a trial license is never treated as expired', () => {
    expect(isExpiredTrialSession(session({ ...expiredTrial, deployment_mode: 'self_hosted' }))).toBe(false);
    expect(
      isExpiredTrialSession(session({ ...expiredTrial, deployment_mode: 'self_hosted', is_expired: true }))
    ).toBe(false);
  });
});

describe('business feature access on self-hosted', () => {
  it.each(['TRIAL', 'FREE', 'SELF_HOSTED'])('unlocks Business features for a %s license', subscription_type => {
    const selfHosted = session({ deployment_mode: 'self_hosted', subscription_type });
    expect(hasBusinessFeatureAccess(selfHosted)).toBe(true);
    expect(canUseFeature(selfHosted, 'finance_module')).toBe(true);
    expect(canUseFeature(selfHosted, 'client_portal_branding')).toBe(true);
  });

  it('cloud FREE stays locked', () => {
    const cloudFree = session({ deployment_mode: 'cloud', subscription_type: 'FREE' });
    expect(hasBusinessFeatureAccess(cloudFree)).toBe(false);
    expect(canUseFeature(cloudFree, 'finance_module')).toBe(false);
  });
});

describe('isLicenseExpired', () => {
  it('cloud: follows is_expired', () => {
    expect(isLicenseExpired(session({ subscription_type: 'TRIAL', is_expired: true }))).toBe(true);
    expect(isLicenseExpired(session({ deployment_mode: 'cloud', is_expired: true }))).toBe(true);
    expect(isLicenseExpired(session({ subscription_type: 'TRIAL', is_expired: false }))).toBe(false);
    expect(isLicenseExpired(null)).toBe(false);
  });

  it('self-hosted: a really expired legacy TRIAL license is never treated as expired', () => {
    expect(
      isLicenseExpired(session({ deployment_mode: 'self_hosted', subscription_type: 'TRIAL', is_expired: true }))
    ).toBe(false);
    expect(
      isLicenseExpired(session({ deployment_mode: 'self_hosted', subscription_type: 'FREE', is_expired: true }))
    ).toBe(false);
  });
});
