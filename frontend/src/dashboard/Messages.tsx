import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, CalendarDays, Check, Gift, Info, MessageSquare, Search, Send, Smile, UserRoundPlus, Users, Wallet, X } from 'lucide-react';
import { directMessageLimits, type DirectConversation, type DirectInvite, type DirectMessage, type DirectThread, type InviteAction, type SendDirectMessage } from '../../../backend/src/direct-messages-contract';
import { Button } from '../components/Button';
import { EventsApiError, loadConversations, loadDirectThread, markDirectRead, respondToFriendInvite, sendDirectMessage } from './events-api';
import { EventStatusBadge } from './Lifecycle';
import { formatBudget, formatDrawDate, type Exchange } from './model';
import './event-chat.css';
import './messages.css';

type MessagesTab = 'friends' | 'events';

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const emojis = ['🎁', '🎄', '❄️', '😊', '👀', '❤️', '✨', '🎅'];

function messageOrder(message: DirectMessage) { return `${message.sentAt}#${message.id}`; }

function mergeMessages(first: DirectMessage[], second: DirectMessage[]): DirectMessage[] {
  return [...new Map([...first, ...second].map((message) => [message.id, message])).values()]
    .sort((a, b) => messageOrder(a).localeCompare(messageOrder(b)));
}

// A refresh returns only the newest page, so earlier pages the person already loaded are kept.
function mergeThread(previous: DirectThread | undefined, next: DirectThread): DirectThread {
  if (!previous || previous.friendId !== next.friendId) return next;
  const keepEarlierPage = previous.messages.length > 0 && (!next.messages.length || messageOrder(previous.messages[0]) < messageOrder(next.messages[0]));
  return { ...next, messages: mergeMessages(previous.messages, next.messages), before: keepEarlierPage ? previous.before : next.before };
}

function sortConversations(list: DirectConversation[]): DirectConversation[] {
  return list.slice().sort((a, b) => (b.lastMessage?.sentAt ?? '').localeCompare(a.lastMessage?.sentAt ?? '') || a.name.localeCompare(b.name));
}

function dateLabel(sentAt: string) {
  const date = new Date(sentAt);
  return date.toDateString() === new Date().toDateString() ? 'Today' : dayFormat.format(date);
}

function initial(name: string) { return name.trim().charAt(0).toUpperCase() || '?'; }

function FriendAvatar({ name }: { name: string }) {
  return <span className="event-chat-avatar chat-avatar-person" aria-hidden="true">{initial(name)}</span>;
}

function matchesFilter(person: { name: string; handle?: string }, filter: string) {
  const text = filter.trim().toLowerCase().replace(/^@/, '');
  return !text || person.name.toLowerCase().includes(text) || Boolean(person.handle?.toLowerCase().includes(text));
}

function InviteCard({ invite, isYou, friendName, busy, error, onRespond, onView }: {
  invite: DirectInvite; isYou: boolean; friendName: string; busy?: InviteAction; error?: string;
  onRespond: (action: InviteAction) => void; onView: (eventId: string) => void;
}) {
  const status = invite.status === 'accepted' ? (isYou ? `${friendName} joined this event` : 'You joined this event')
    : invite.status === 'declined' ? (isYou ? `${friendName} declined` : 'You declined this invitation')
      : invite.status === 'unavailable' ? 'This event is no longer accepting participants'
        : isYou ? `Waiting for ${friendName} to reply` : '';
  return <div className="dm-invite">
    <span className="dm-invite-badge"><Gift size={15} aria-hidden="true" /> Event invitation</span>
    <strong className="dm-invite-name">{invite.eventName}</strong>
    <dl className="dm-invite-facts">
      <div><dt><Wallet size={14} aria-hidden="true" /> Budget</dt><dd>{formatBudget(invite.budget)}</dd></div>
      <div><dt><CalendarDays size={14} aria-hidden="true" /> Draw date</dt><dd>{formatDrawDate(invite.drawDate)}</dd></div>
    </dl>
    {invite.canRespond ? <div className="dm-invite-actions">
      <Button className="button button-primary button-small" loading={busy === 'accept'} loadingLabel="Accepting invitation" disabled={Boolean(busy)} onClick={() => onRespond('accept')}><Check size={16} aria-hidden="true" /> Accept</Button>
      <Button className="button button-secondary button-small" loading={busy === 'decline'} loadingLabel="Declining invitation" disabled={Boolean(busy)} onClick={() => onRespond('decline')}><X size={16} aria-hidden="true" /> Decline</Button>
    </div> : <p className={`dm-invite-status dm-invite-${invite.status}`}>{status}</p>}
    {invite.eventId && invite.status !== 'declined' && <Button className="button button-secondary button-small dm-invite-view" onClick={() => onView(invite.eventId!)}>View event</Button>}
    {error && <p className="dm-invite-error" role="alert">{error}</p>}
  </div>;
}

type MessagesProps = {
  signedIn: boolean;
  events: Exchange[];
  eventsLoaded: boolean;
  selectedId?: string;
  onSelect: (friendId: string) => void;
  onOpenEvent: (eventId: string) => void;
  onViewEvent: (eventId: string) => void;
  onInviteAccepted: () => void;
  onOpenConnections: () => void;
};

export function MessagesPage({ signedIn, events, eventsLoaded, selectedId, onSelect, onOpenEvent, onViewEvent, onInviteAccepted, onOpenConnections }: MessagesProps) {
  const [tab, setTab] = useState<MessagesTab>('friends');
  const [conversations, setConversations] = useState<DirectConversation[]>();
  const [listError, setListError] = useState('');
  const [listRefresh, setListRefresh] = useState(0);
  const [filter, setFilter] = useState('');
  const [thread, setThread] = useState<DirectThread>();
  const [threadError, setThreadError] = useState('');
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadRefresh, setThreadRefresh] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [sendError, setSendError] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(Boolean(selectedId));
  const [inviteBusy, setInviteBusy] = useState<{ id: string; action: InviteAction }>();
  const [inviteErrors, setInviteErrors] = useState<Record<string, string>>({});
  const [, setReadTick] = useState(0);
  const pending = useRef(false);
  const requestRef = useRef<{ friendId: string; input: SendDirectMessage } | undefined>(undefined);
  const marked = useRef(new Map<string, string>());
  const log = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const keepBottom = useRef(true);
  const olderPosition = useRef<{ friendId: string; height: number; top: number } | undefined>(undefined);
  const olderRequest = useRef<AbortController | undefined>(undefined);

  const current = thread && thread.friendId === selectedId ? thread : undefined;
  const messages = current?.messages ?? [];
  const selected = conversations?.find(({ friendId }) => friendId === selectedId);
  const friendName = current?.name ?? selected?.name;
  const friendHandle = current?.handle ?? selected?.handle;
  const draft = selectedId ? drafts[selectedId] ?? '' : '';
  const canSend = Boolean(signedIn && current && draft.trim());

  useEffect(() => {
    if (!signedIn) return;
    let stopped = false;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    async function poll() {
      if (stopped) return;
      if (document.visibilityState === 'visible') {
        controller = new AbortController();
        try {
          const result = await loadConversations(controller.signal);
          if (!stopped) { setConversations(sortConversations(result)); setListError(''); }
        } catch (error) {
          if (!stopped && !controller.signal.aborted) setListError(error instanceof Error ? error.message : 'Could not load your conversations.');
        }
      }
      if (!stopped) timer = window.setTimeout(poll, 10_000);
    }
    void poll();
    return () => { stopped = true; controller?.abort(); window.clearTimeout(timer); };
  }, [signedIn, listRefresh]);

  useEffect(() => {
    olderRequest.current?.abort();
    setOlderLoading(false);
    setSendError('');
    setInfoOpen(false);
    setEmojiOpen(false);
    keepBottom.current = true;
    olderPosition.current = undefined;
    setThreadError('');
    if (!signedIn || !selectedId) { setThread(undefined); setThreadLoading(false); return; }
    let stopped = false;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    setThreadLoading(true);
    async function poll() {
      if (stopped || !selectedId) return;
      if (document.visibilityState === 'visible') {
        controller = new AbortController();
        try {
          const result = await loadDirectThread(selectedId, controller.signal);
          if (!stopped) { setThread((previous) => mergeThread(previous, result)); setThreadError(''); }
        } catch (error) {
          if (!stopped && !controller.signal.aborted) {
            if (error instanceof EventsApiError && (error.status === 404 || error.status === 401)) setThread(undefined);
            setThreadError(error instanceof Error ? error.message : 'Could not load this conversation.');
          }
        } finally { if (!stopped) setThreadLoading(false); }
      }
      if (!stopped) timer = window.setTimeout(poll, 5_000);
    }
    void poll();
    return () => { stopped = true; controller?.abort(); window.clearTimeout(timer); olderRequest.current?.abort(); };
  }, [signedIn, selectedId, threadRefresh]);

  useEffect(() => {
    // Opening a conversation marks everything shown as read, so the unread count follows the person.
    if (!current || !messages.length || document.visibilityState !== 'visible') return;
    const friendId = current.friendId;
    const last = messageOrder(messages[messages.length - 1]);
    if ((marked.current.get(friendId) ?? '') >= last) return;
    marked.current.set(friendId, last);
    setReadTick((value) => value + 1);
    markDirectRead(friendId, last).catch(() => { if (marked.current.get(friendId) === last) marked.current.delete(friendId); });
  }, [current, messages]);

  useLayoutEffect(() => {
    const element = log.current;
    if (!element) return;
    const older = olderPosition.current;
    if (older && older.friendId === selectedId) {
      element.scrollTop = older.top + element.scrollHeight - older.height;
      olderPosition.current = undefined;
    } else if (keepBottom.current) element.scrollTop = element.scrollHeight;
  }, [selectedId, messages]);

  function openFriend(friendId: string) {
    onSelect(friendId);
    setMobileThreadOpen(true);
  }

  function setDraft(text: string) {
    if (selectedId) setDrafts((previous) => ({ ...previous, [selectedId]: text.slice(0, directMessageLimits.text) }));
  }

  async function send(submission: FormEvent) {
    submission.preventDefault();
    if (!canSend || !selectedId || pending.current) return;
    const friendId = selectedId;
    const text = draft.trim();
    const previous = requestRef.current;
    // Retrying the same text reuses its request ID, so a lost response never creates a duplicate.
    const input: SendDirectMessage = previous?.friendId === friendId && previous.input.text === text ? previous.input : { requestId: crypto.randomUUID(), text };
    requestRef.current = { friendId, input };
    pending.current = true;
    setSending(true);
    setSendError('');
    try {
      const message = await sendDirectMessage(friendId, input);
      keepBottom.current = true;
      setThread((existing) => existing?.friendId === friendId ? { ...existing, messages: mergeMessages(existing.messages, [message]) } : existing);
      setConversations((list) => list && sortConversations(list.map((item) => item.friendId === friendId ? { ...item, lastMessage: message } : item)));
      setDrafts((all) => (all[friendId] ?? '').trim() === input.text ? { ...all, [friendId]: '' } : all);
      requestRef.current = undefined;
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'Could not send your message. Try again.');
      if (error instanceof EventsApiError && (error.status === 404 || error.status === 409)) { setListRefresh((value) => value + 1); setThreadRefresh((value) => value + 1); }
    } finally { pending.current = false; setSending(false); }
  }

  async function respondToInvite(invite: DirectInvite, action: InviteAction) {
    if (!selectedId || inviteBusy) return;
    const friendId = selectedId;
    setInviteBusy({ id: invite.id, action });
    setInviteErrors((current) => ({ ...current, [invite.id]: '' }));
    try {
      const updated = await respondToFriendInvite(friendId, invite.id, action);
      setThread((existing) => existing?.friendId === friendId ? { ...existing, messages: existing.messages.map((message) => message.invite?.id === updated.id ? { ...message, invite: updated } : message) } : existing);
      if (updated.status === 'accepted') onInviteAccepted();
    } catch (error) {
      setInviteErrors((current) => ({ ...current, [invite.id]: error instanceof Error ? error.message : 'Could not answer this invitation. Try again.' }));
      if (error instanceof EventsApiError && (error.status === 404 || error.status === 409)) setThreadRefresh((value) => value + 1);
    } finally { setInviteBusy(undefined); }
  }

  async function loadEarlier() {
    if (!current?.before || !selectedId || olderLoading) return;
    const friendId = selectedId;
    const before = current.before;
    const controller = new AbortController();
    olderRequest.current?.abort();
    olderRequest.current = controller;
    setOlderLoading(true);
    setSendError('');
    try {
      const page = await loadDirectThread(friendId, controller.signal, before);
      if (controller.signal.aborted) return;
      if (log.current) olderPosition.current = { friendId, height: log.current.scrollHeight, top: log.current.scrollTop };
      setThread((existing) => existing?.friendId === friendId && existing.before === before ? { ...existing, messages: mergeMessages(page.messages, existing.messages), before: page.before } : existing);
    } catch (error) {
      if (!controller.signal.aborted) setSendError(error instanceof Error ? error.message : 'Could not load earlier messages.');
    } finally { if (!controller.signal.aborted) setOlderLoading(false); }
  }

  function unreadFor(conversation: DirectConversation) {
    if (conversation.friendId === selectedId && current) return 0;
    const read = marked.current.get(conversation.friendId);
    return conversation.lastMessage && read && read >= messageOrder(conversation.lastMessage) ? 0 : conversation.unread;
  }

  const visibleFriends = (conversations ?? []).filter((person) => matchesFilter(person, filter));
  const totalUnread = (conversations ?? []).reduce((sum, item) => sum + unreadFor(item), 0);
  const listLoading = signedIn && !conversations && !listError;

  return <section className="messages-page workspace-page content-width" aria-labelledby="messages-heading">
    <header className="workspace-header messages-header"><div><h1 id="messages-heading"><span className="workspace-section-icon"><MessageSquare size={30} /></span> Messages</h1><p>Chat privately with your friends, or jump into an event conversation.</p></div></header>
    {!signedIn ? <div className="workspace-card workspace-empty"><span className="workspace-empty-icon"><MessageSquare size={30} /></span><h2>Sign in to message friends</h2><p>Sign in with your Winter Santa account to chat with your friends.</p></div>
      : <div className={`event-chat-layout messages-layout${mobileThreadOpen && selectedId && tab === 'friends' ? ' event-chat-mobile-thread' : ''}`}>
        <aside className="event-chat-sidebar" aria-label="Conversations">
          <header className="messages-sidebar-header">
            <h2><MessageSquare size={23} /> Chats</h2>
            <div className="messages-tabs" role="group" aria-label="Conversation type">
              <Button className={`messages-tab${tab === 'friends' ? ' messages-tab-active' : ''}`} aria-pressed={tab === 'friends'} onClick={() => setTab('friends')}>Friends{totalUnread > 0 && <span className="event-chat-unread">{totalUnread}</span>}</Button>
              <Button className={`messages-tab${tab === 'events' ? ' messages-tab-active' : ''}`} aria-pressed={tab === 'events'} onClick={() => setTab('events')}>Events</Button>
            </div>
          </header>
          {tab === 'friends' && <>
            {(conversations?.length ?? 0) > 0 && <div className="connection-search-input messages-filter"><Search size={18} aria-hidden="true" /><input type="search" aria-label="Search friends" placeholder="Search friends…" value={filter} onChange={(change) => setFilter(change.target.value)} /></div>}
            <div className="event-chat-thread-list">
              {listLoading && <p className="messages-note" role="status">Loading conversations…</p>}
              {listError && <div className="messages-note" role="alert"><p>{listError}</p><Button className="text-button" onClick={() => { setListError(''); setListRefresh((value) => value + 1); }}>Try again</Button></div>}
              {conversations && conversations.length === 0 && <div className="messages-note messages-empty"><Users size={28} /><strong>No friends to message yet</strong><p>Connect with people from your events, then chat here.</p><Button className="button button-primary button-small" onClick={onOpenConnections}><UserRoundPlus size={18} /> Find friends</Button></div>}
              {conversations && conversations.length > 0 && visibleFriends.length === 0 && <p className="messages-note">No friends match “{filter.trim()}”.</p>}
              {visibleFriends.map((person) => {
                const count = unreadFor(person);
                const last = person.lastMessage;
                return <Button key={person.friendId} className={`event-chat-thread${selectedId === person.friendId ? ' chat-thread-active' : ''}`} aria-pressed={selectedId === person.friendId} aria-label={count ? `${person.name}, ${count} unread` : person.name} onClick={() => openFriend(person.friendId)}>
                  <FriendAvatar name={person.name} />
                  <span className="event-chat-thread-copy"><strong>{person.name}</strong>
                    <span className="event-chat-preview-text">{last ? `${last.isYou ? 'You: ' : ''}${last.text}` : 'Say hello 👋'}</span>
                  </span>
                  <span className="event-chat-thread-meta">{last && <time dateTime={last.sentAt}>{timeFormat.format(new Date(last.sentAt))}</time>}{count > 0 && <span className="event-chat-unread">{count}</span>}</span>
                </Button>;
              })}
            </div>
          </>}
          {tab === 'events' && <div className="event-chat-thread-list">
            {!eventsLoaded && <p className="messages-note" role="status">Loading your events…</p>}
            {eventsLoaded && events.length === 0 && <div className="messages-note messages-empty"><MessageSquare size={28} /><strong>No event chats yet</strong><p>Join or create an event to chat with its group.</p></div>}
            {events.map((event) => <Button key={event.id} className="event-chat-thread" aria-label={`Open ${event.name} chat`} onClick={() => onOpenEvent(event.id)}>
              <span className="event-chat-avatar chat-avatar-group" aria-hidden="true"><Users size={22} /></span>
              <span className="event-chat-thread-copy"><strong>{event.name}</strong><span className="event-chat-preview-text">{event.participants} {event.participants === 1 ? 'participant' : 'participants'}</span></span>
              <span className="event-chat-thread-meta"><EventStatusBadge status={event.status} /></span>
            </Button>)}
          </div>}
        </aside>

        <section className="event-chat-window" aria-label={friendName ? `Conversation with ${friendName}` : 'Conversation'}>
          {selectedId && friendName ? <>
            <header className="event-chat-window-header">
              <Button className="event-chat-back" aria-label="Back to conversations" onClick={() => setMobileThreadOpen(false)}><ArrowLeft size={21} /></Button>
              <FriendAvatar name={friendName} />
              <div><h2>{friendName}</h2><p>{friendHandle ? `@${friendHandle.replace(/^@/, '')}` : 'Friend'}</p></div>
              <Button className="event-chat-info" aria-label="Conversation information" aria-expanded={infoOpen} onClick={() => setInfoOpen((open) => !open)}><Info size={23} /></Button>
            </header>
            {infoOpen && <p className="event-chat-privacy">Only you and {friendName} can read this conversation. You can message each other for as long as you are friends.</p>}
            <div className="event-chat-transcript" ref={log} role="log" aria-label={`Messages with ${friendName}`} onScroll={(scroll) => {
              const node = scroll.currentTarget;
              keepBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop < 80;
            }}>
              {threadLoading && !current && !threadError && <p className="event-chat-state" role="status">Loading messages…</p>}
              {threadError && <div className="event-chat-state" role="alert"><p>{threadError}</p><Button className="text-button" onClick={() => { setThreadLoading(true); setThreadRefresh((value) => value + 1); }}>Try again</Button></div>}
              {current && messages.length === 0 && <div className="event-chat-state"><MessageSquare size={29} /><strong>Start the conversation</strong><p>Send {friendName} a message. Only the two of you can read it.</p></div>}
              {current?.before && <Button className="event-chat-load-earlier" loading={olderLoading} loadingLabel="Loading earlier messages" onClick={() => void loadEarlier()}>Load earlier messages</Button>}
              {messages.map((message, index) => <div className="event-chat-message-entry" key={message.id}>
                {(index === 0 || new Date(message.sentAt).toDateString() !== new Date(messages[index - 1].sentAt).toDateString()) && <span className="event-chat-date">{dateLabel(message.sentAt)}</span>}
                <div className={`event-chat-message${message.isYou ? ' chat-message-own' : ''}`}>
                  {!message.isYou && <FriendAvatar name={friendName} />}
                  <div className={`event-chat-bubble${message.invite ? ' dm-invite-bubble' : ''}`}>
                    {message.invite ? <InviteCard invite={message.invite} isYou={message.isYou} friendName={friendName} busy={inviteBusy?.id === message.invite.id ? inviteBusy.action : undefined} error={inviteErrors[message.invite.id]} onRespond={(action) => void respondToInvite(message.invite!, action)} onView={onViewEvent} /> : <p>{message.text}</p>}
                    <time dateTime={message.sentAt}>{timeFormat.format(new Date(message.sentAt))}{message.isYou && <Check size={14} aria-label="Sent" />}</time>
                  </div>
                </div>
              </div>)}
            </div>
            {sendError && <p className="event-chat-send-error" role="alert">{sendError}</p>}
            <form className="event-chat-composer" onSubmit={(submission) => void send(submission)}>
              <div className="event-chat-input-wrap">
                <textarea ref={composer} aria-label={`Message ${friendName}`} rows={1} maxLength={directMessageLimits.text} value={draft} onChange={(change) => setDraft(change.target.value)} placeholder="Type a message…" disabled={!current || sending} onKeyDown={(key) => { if (key.key === 'Enter' && !key.shiftKey) { key.preventDefault(); key.currentTarget.form?.requestSubmit(); } }} />
                <Button className="event-chat-emoji" aria-label="Choose an emoji" aria-expanded={emojiOpen} disabled={!current || sending} onClick={() => setEmojiOpen((open) => !open)}><Smile size={23} /></Button>
                {emojiOpen && <div className="event-chat-emoji-picker" role="group" aria-label="Emojis">{emojis.map((emoji) => <Button key={emoji} onClick={() => { setDraft(draft + emoji); setEmojiOpen(false); composer.current?.focus(); }}>{emoji}</Button>)}</div>}
              </div>
              <Button className="event-chat-send button button-primary" type="submit" loading={sending} loadingLabel="Sending message" disabled={!canSend} aria-label="Send message"><Send size={22} /></Button>
            </form>
          </> : selectedId && (listLoading || (threadLoading && !threadError)) ? <div className="event-chat-transcript"><p className="event-chat-state" role="status">Loading messages…</p></div>
            : <div className="event-chat-transcript"><div className="event-chat-state"><MessageSquare size={32} /><strong>{selectedId ? 'This conversation is unavailable' : 'Select a conversation'}</strong><p>{selectedId ? 'You can only message people who are currently your friends.' : 'Choose a friend from the list to start chatting.'}</p></div></div>}
        </section>
      </div>}
  </section>;
}
