import { useState } from 'react';
import { Button, type AppWindowProps } from '@cofy-x/camp-platinum';
import { useRead } from '../../shared/reads/useRead';
import { useAccount } from '../../team/AuthContext';
import { teamApi, type Invitation, type User } from '../../team/api';
import { useTeam } from '../../team/TeamContext';
import { IdentityAvatar } from '../identity/IdentityAvatar';

export function TeamPanel({ desktop }: { desktop: AppWindowProps['desktop'] }) {
  const { user } = useAccount();
  const team = useTeam();
  const invitationsRead = useRead<{ invites: Invitation[] }>('/team/invites');
  const invitations = invitationsRead.data?.invites ?? [];
  const [name, setName] = useState(team.name);
  const [link, setLink] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const refresh = team.refresh;

  async function invite() {
    setPending(true);
    setError('');
    try {
      const result = await teamApi.invite();
      setLink(`${location.origin}/#invite=${encodeURIComponent(result.token)}`);
      refresh();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not create an invitation.',
      );
    } finally {
      setPending(false);
    }
  }

  async function update(
    member: User,
    value: { enabled?: boolean; role?: User['role'] },
  ) {
    setPending(true);
    setError('');
    try {
      await teamApi.updateMember(member.id, value);
      refresh();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not update this account.',
      );
    } finally {
      setPending(false);
    }
  }

  async function changeAccess(member: User) {
    if (member.enabled) {
      const answer = await desktop.dialog({
        title: 'Disable Account',
        message: `Disable ${member.name}? They will be signed out and their queued and active work will be canceled.`,
        buttons: [
          { label: 'Cancel', value: 'cancel', cancel: true, default: true },
          { label: 'Disable Account', value: 'disable' },
        ],
      });
      if (answer?.button !== 'disable') return;
    }
    await update(member, { enabled: !member.enabled });
  }

  return (
    <section aria-label="Team settings">
      <form
        className="camp-settings-form camp-team-name"
        onSubmit={(event) => {
          event.preventDefault();
          setPending(true);
          setError('');
          void teamApi
            .renameTeam(name.trim())
            .then(() => team.refresh())
            .catch((error: unknown) =>
              setError(
                error instanceof Error
                  ? error.message
                  : 'Could not rename the team.',
              ),
            )
            .finally(() => setPending(false));
        }}
      >
        <label>
          Team name
          <input
            className="p9-field"
            required
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <Button disabled={pending || name.trim() === team.name} type="submit">
          Save Team Name
        </Button>
      </form>
      <div className="camp-settings-section-heading">
        <h3>Members</h3>
        <Button primary disabled={pending} onClick={() => void invite()}>
          Create Invitation
        </Button>
      </div>
      {link && (
        <div className="camp-invitation">
          <label>
            Invitation link
            <input
              className="p9-field"
              readOnly
              value={link}
              onFocus={(event) => event.target.select()}
            />
          </label>
          <p>Single use · expires in 48 hours. Copy before closing.</p>
          <Button
            onClick={() =>
              void navigator.clipboard
                .writeText(link)
                .catch(() =>
                  setError('Select and copy the invitation link manually.'),
                )
            }
          >
            Copy Invitation
          </Button>
          <Button onClick={() => setLink('')}>Dismiss Link</Button>
        </div>
      )}
      <ul className="camp-team-list">
        {team.members.map((member) => (
          <li key={member.id}>
            <div className="camp-member-identity">
              <IdentityAvatar avatar={member.avatar} kind="member" />
              <div>
                <strong>
                  {member.name}
                  {member.id === user.id ? ' (you)' : ''}
                </strong>
                <small>
                  @{member.username} ·{' '}
                  {member.role === 'admin' ? 'Administrator' : 'Member'}
                  {!member.enabled && ' · Disabled'}
                </small>
              </div>
            </div>
            {member.id !== user.id && (
              <div className="app-actions">
                <Button
                  disabled={pending}
                  onClick={() =>
                    void update(member, {
                      role: member.role === 'admin' ? 'member' : 'admin',
                    })
                  }
                >
                  {member.role === 'admin' ? 'Make Member' : 'Make Admin'}
                </Button>
                <Button
                  disabled={pending}
                  onClick={() => void changeAccess(member)}
                >
                  {member.enabled ? 'Disable' : 'Enable'}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <details className="camp-settings-details">
        <summary>Invitations ({invitations.length})</summary>
        {!invitations.length && <p>No invitations yet.</p>}
        {invitations.length > 0 && (
          <ul className="camp-team-list">
            {invitations.map((item) => {
              const expired = Date.parse(item.expiresAt) <= Date.now();
              return (
                <li key={item.id}>
                  <span>
                    {item.consumedAt
                      ? 'Accepted'
                      : item.revokedAt
                        ? 'Revoked'
                        : `${expired ? 'Expired' : 'Expires'} ${new Date(item.expiresAt).toLocaleString()}`}
                  </span>
                  {!item.consumedAt && !item.revokedAt && !expired && (
                    <Button
                      onClick={() =>
                        void teamApi
                          .revokeInvite(item.id)
                          .then(refresh)
                          .catch((error: unknown) =>
                            setError(
                              error instanceof Error
                                ? error.message
                                : 'Could not revoke invitation.',
                            ),
                          )
                      }
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </details>
      {(error || invitationsRead.error) && (
        <p className="app-error" role="alert">
          {error || invitationsRead.error}
        </p>
      )}
    </section>
  );
}
