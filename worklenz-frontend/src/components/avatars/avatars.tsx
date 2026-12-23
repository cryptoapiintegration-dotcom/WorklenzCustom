import React from 'react';
import { Avatar, Tooltip } from '@/shared/antd-imports';
import { InlineMember } from '@/types/teamMembers/inlineMember.types';

interface AvatarsProps {
  members: InlineMember[];
  maxCount?: number;
  allowClickThrough?: boolean;
  /** Avatar diameter in px. Defaults to 28; dense surfaces pass 14 or 18. */
  size?: number;
}

const getDisplayName = (member: InlineMember) =>
  member.end && member.names ? member.names.join(', ') : member.name;

const DEFAULT_AVATAR_SIZE = 28;

const renderAvatar = (
  member: InlineMember,
  index: number,
  allowClickThrough: boolean = false,
  size: number = DEFAULT_AVATAR_SIZE
) => (
  <span key={member.team_member_id || index} onClick={allowClickThrough ? undefined : (e: React.MouseEvent) => e.stopPropagation()}>
    <Tooltip title={getDisplayName(member)}>
      {member.avatar_url ? (
        <Avatar src={member.avatar_url} size={size} />
      ) : (
        <Avatar
          size={size}
          style={{
            backgroundColor: member.color_code || 'var(--wl-fill-active)',
            fontSize: size < DEFAULT_AVATAR_SIZE ? Math.max(8, Math.round(size * 0.55)) : 14,
          }}
        >
          {member.end && member.names ? member.name : member.name?.charAt(0).toUpperCase()}
        </Avatar>
      )}
    </Tooltip>
  </span>
);

const HiddenMembersList = ({ members }: { members: InlineMember[] }) => (
  <div style={{ padding: '8px 0', maxWidth: 300 }}>
    <span style={{ fontSize: '13px', lineHeight: '1.5', wordWrap: 'break-word' }}>
      {members.map((member, index) => (
        <span key={member.team_member_id || index}>
          {getDisplayName(member)}
          {index < members.length - 1 && ', '}
        </span>
      ))}
    </span>
  </div>
);

const Avatars: React.FC<AvatarsProps> = React.memo(
  ({ members, maxCount, allowClickThrough = false, size = DEFAULT_AVATAR_SIZE }) => {
    const isCompact = size < DEFAULT_AVATAR_SIZE;
    // Filter out members with null or empty names
    const validMembers = (members || []).filter(member => member.name && member.name.trim());
    
    const displayMembers = maxCount ? validMembers.slice(0, maxCount) : validMembers;
    const hiddenMembers = maxCount ? validMembers.slice(maxCount) : [];
    const hasOverflow = maxCount && validMembers.length > maxCount;

    return (
      <div
        onClick={allowClickThrough ? undefined : (e: React.MouseEvent) => e.stopPropagation()}
        className={isCompact ? 'wl-avatars wl-avatars--compact' : undefined}
        style={{ display: 'inline-flex', alignItems: 'center' }}
      >
        <Avatar.Group>
          {displayMembers.map((member, index) => renderAvatar(member, index, allowClickThrough, size))}
          {hasOverflow && (
            <Tooltip
              title={<HiddenMembersList members={hiddenMembers} />}
              overlayClassName="avatar-overflow-tooltip"
            >
              <Avatar
                style={
                  isCompact
                    ? {
                        backgroundColor: 'var(--wl-fill-active)',
                        color: 'var(--wl-text-secondary)',
                        fontSize: Math.max(8, Math.round(size * 0.55)),
                        fontWeight: 500,
                        cursor: 'pointer',
                      }
                    : {
                        backgroundColor: '#fde3cf',
                        color: '#f56a00',
                        fontSize: '12px',
                        fontWeight: 500,
                        cursor: 'pointer',
                      }
                }
                size={size}
              >
                +{hiddenMembers.length}
              </Avatar>
            </Tooltip>
          )}
        </Avatar.Group>
      </div>
    );
  }
);

Avatars.displayName = 'Avatars';

export default Avatars;