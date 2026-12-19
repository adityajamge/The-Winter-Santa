import { Button, ButtonLink } from '../components/Button';
import { Check, Copy, MessageCircle, Search, Send, UserRoundPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Invitation } from '../../../backend/src/exchanges-contract';
import type { Connection } from '../../../backend/src/connections-contract';
import { formatInvitationDrawDate, formatInvitationExpiry, invitationPath } from '../invitation-link';
import { EventsApiError, issueInvitation, loadConnections, loadParticipants, revokeInvitation, sendFriendInvite } from './events-api';
import { formatBudget, type Exchange } from './model';
import './friend-invites.css';

function InvitationLink({ event }: { event: Exchange }) {
  const [invitation, setInvitation] = useState<Invitation>();
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<'generate' | 'regenerate' | 'revoke'>();
  const busy = loading || Boolean(action);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const request = new AbortController();
    issueInvitation(event.id, false, request.signal).then((link) => {
      if (!request.signal.aborted) setInvitation(link);
    }).catch((failure: Error) => {
      if (!request.signal.aborted) setError(failure.message);
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [event.id]);

  useEffect(() => {
    if (!invitation) return;
    const remaining = new Date(invitation.expiresAt).getTime() - Date.now();
    const timer = window.setTimeout(() => {
      setInvitation(undefined);
      setFeedback('Invitation link expired.');
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [invitation]);

  async function changeLink(action: 'generate' | 'regenerate' | 'revoke') {
    if (busy) return;
    setAction(action);
    setError('');
    setFeedback('');
    try {
      if (action === 'revoke') {
        await revokeInvitation(event.id);
        setInvitation(undefined);
        setFeedback('Invitation link revoked.');
      } else {
        setInvitation(await issueInvitation(event.id, action === 'regenerate'));
        setFeedback('Invitation link ready.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update the invitation. Try again.');
    } finally {
      setAction(undefined);
    }
  }

  const link = invitation ? new URL(invitationPath(invitation.token), window.location.origin).href : undefined;
  const expires = invitation && formatInvitationExpiry(invitation.expiresAt);
  const shareMessage = [
    `You’re invited to ${event.name} on The Winter Santa!`,
    `The gift budget is ${formatBudget(event.budget)}.`,
    `The draw is on ${formatInvitationDrawDate(event.drawDate)}.`,
    `Invitation expires ${expires}.`,
    link,
  ].join('\n');

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setFeedback('Invitation link copied.');
    } catch {
      setFeedback('Select the invitation link to copy it.');
    }
  }

  return (
    <>
      {invitation && link && (
        <>
          <label className="panel-label">Invitation link<input value={link} readOnly onFocus={(event) => event.currentTarget.select()} /></label>
          <p className="field-hint">Anyone with the link can join before <time dateTime={invitation.expiresAt}>{expires}</time> while the event is open.</p>
          <div className="invite-actions">
            <Button type="button" className="button button-primary button-small" onClick={copyLink} disabled={busy}><Copy size={16} /> Copy Link</Button>
            {!busy && <ButtonLink className="button button-secondary button-small" href={`https://wa.me/?text=${encodeURIComponent(shareMessage)}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} /> Share via WhatsApp</ButtonLink>}
          </div>
          <div className="invite-actions">
            <Button type="button" className="text-button" onClick={() => changeLink('regenerate')} disabled={busy} loading={action === 'regenerate'} loadingLabel="Regenerating invitation link">Regenerate Link</Button>
            <Button type="button" className="text-button" onClick={() => changeLink('revoke')} disabled={busy} loading={action === 'revoke'} loadingLabel="Revoking invitation link">Revoke Link</Button>
          </div>
          <p className="field-hint">Regenerating or revoking disables the current link.</p>
        </>
      )}
      {!invitation && !loading && <Button type="button" className="button button-primary button-small" onClick={() => changeLink('generate')} disabled={busy} loading={action === 'generate'} loadingLabel="Generating invitation link">Generate Link</Button>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {busy && <p className="field-hint" role="status">Updating invitation link…</p>}
      {feedback && <p className="field-hint" role="status">{feedback}</p>}
    </>
  );
}

function FriendInvites({ event }: { event: Exchange }) {
  const [friends, setFriends] = useState<Connection[]>();
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [invited, setInvited] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState<string>();
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    const request = new AbortController();
    setFriends(undefined);
    setLoadError('');
    Promise.all([loadConnections(request.signal), loadParticipants(event.id, request.signal)]).then(([connections, roster]) => {
      if (request.signal.aborted) return;
      setFriends(connections.filter((person) => person.status === 'connected').sort((a, b) => a.name.localeCompare(b.name)));
      setMembers(new Set(roster.participants.map((member) => member.id)));
    }).catch((failure: unknown) => {
      if (!request.signal.aborted) setLoadError(failure instanceof Error ? failure.message : 'Could not load your friends.');
    });
    return () => request.abort();
  }, [event.id]);

  async function invite(friend: Connection) {
    if (sending) return;
    setSending(friend.id);
    setError('');
    setFeedback('');
    try {
      await sendFriendInvite(friend.id, event.id);
      setInvited((current) => new Set(current).add(friend.id));
      setFeedback(`Invitation sent to ${friend.name}. They can accept it in Messages.`);
    } catch (failure) {
      // A friend who already has a pending invitation is shown as invited.
      if (failure instanceof EventsApiError && failure.status === 409 && /pending invitation/.test(failure.message)) setInvited((current) => new Set(current).add(friend.id));
      setError(failure instanceof Error ? failure.message : 'Could not send the invitation. Try again.');
    } finally { setSending(undefined); }
  }

  const visible = (friends ?? []).filter((person) => !filter.trim() || person.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return <section className="friend-invites" aria-labelledby="friend-invites-title">
    <h3 id="friend-invites-title"><UserRoundPlus size={18} aria-hidden="true" /> Invite a friend</h3>
    <p className="field-hint">They get the invitation in their chat and can accept it with one tap.</p>
    {!friends && !loadError && <p className="field-hint" role="status">Loading your friends…</p>}
    {loadError && <p className="form-error" role="alert">{loadError}</p>}
    {friends && friends.length === 0 && <p className="field-hint">You have no friends yet. Add some in Connections, or share the link above.</p>}
    {friends && friends.length > 5 && <label className="panel-label">Search friends<span className="friend-invite-search"><Search size={16} aria-hidden="true" /><input type="search" value={filter} placeholder="Search friends…" onChange={(change) => setFilter(change.target.value)} /></span></label>}
    {friends && friends.length > 0 && <ul className="friend-invite-list">
      {visible.map((friend) => {
        const inEvent = members.has(friend.id);
        const sent = invited.has(friend.id);
        return <li key={friend.id}>
          <span className="friend-invite-avatar" aria-hidden="true">{friend.name.trim().charAt(0).toUpperCase() || '?'}</span>
          <span className="friend-invite-name">{friend.name}</span>
          {inEvent ? <span className="friend-invite-state"><Check size={15} aria-hidden="true" /> In event</span>
            : sent ? <span className="friend-invite-state"><Check size={15} aria-hidden="true" /> Invited</span>
              : <Button type="button" className="button button-secondary button-small" aria-label={`Send invitation to ${friend.name}`} disabled={Boolean(sending)} loading={sending === friend.id} loadingLabel={`Inviting ${friend.name}`} onClick={() => void invite(friend)}><Send size={15} aria-hidden="true" /> Invite</Button>}
        </li>;
      })}
      {visible.length === 0 && <li className="friend-invite-empty">No friends match “{filter.trim()}”.</li>}
    </ul>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {feedback && <p className="field-hint" role="status">{feedback}</p>}
  </section>;
}

export function Invite({ events, initialId }: { events: Exchange[]; initialId?: string }) {
  const [id, setId] = useState(initialId ?? events[0]?.id ?? '');
  const event = events.find((item) => item.id === id) ?? events[0];
  if (!event) return <p className="field-hint">Open registration for a scheduled event you organize to share an invitation link.</p>;

  return (
    <div className="panel-stack">
      <label className="panel-label">Event<select value={event.id} onChange={(selection) => setId(selection.target.value)}>
        {events.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>
      <InvitationLink key={event.id} event={event} />
      <FriendInvites key={`friends:${event.id}`} event={event} />
    </div>
  );
}
