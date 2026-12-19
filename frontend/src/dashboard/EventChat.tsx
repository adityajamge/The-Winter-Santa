import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Check, Gift, Info, MessageSquare, Send, Smile, Users } from 'lucide-react';
import { chatChannels, chatLimits, type ChatChannel, type EventChat as ChatSnapshot, type EventChatMessage, type EventChatThread, type SendChatMessage } from '../../../backend/src/exchanges-contract';
import santaCap from '../assets/santa-cap.png';
import { Button } from '../components/Button';
import { EventsApiError, loadEventChat, sendChatMessage } from './events-api';
import type { Exchange } from './model';
import './event-chat.css';

const labels: Record<ChatChannel, string> = { group: 'Event Group Chat', santa: 'My Santa', recipient: 'My Recipient' };
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const emojis = ['🎁', '🎄', '❄️', '😊', '👀', '❤️', '✨', '🎅'];
const emptyDrafts: Record<ChatChannel, string> = { group: '', santa: '', recipient: '' };

function messageOrder(message: EventChatMessage) { return `${message.sentAt}#${message.id}`; }

function mergeMessages(first: EventChatMessage[], second: EventChatMessage[]): EventChatMessage[] {
  return [...new Map([...first, ...second].map((message) => [message.id, message])).values()]
    .sort((a, b) => messageOrder(a).localeCompare(messageOrder(b)));
}

function mergeSnapshot(previous: ChatSnapshot | undefined, next: ChatSnapshot): ChatSnapshot {
  if (!previous) return next;
  if ((previous.assignmentVersion ?? 0) > (next.assignmentVersion ?? 0)) return previous;
  const sameAssignment = previous.assignmentVersion === next.assignmentVersion;
  return { ...next, threads: next.threads.map((thread) => {
    const prior = previous.threads.find(({ channel }) => channel === thread.channel);
    if (!prior || (!sameAssignment && thread.channel !== 'group')) return thread;
    const keepEarlierPage = prior.messages.length > 0 && (!thread.messages.length || messageOrder(prior.messages[0]) < messageOrder(thread.messages[0]));
    return { ...thread, messages: mergeMessages(prior.messages, thread.messages), before: keepEarlierPage ? prior.before : thread.before };
  }) };
}

function ChatAvatar({ channel, name }: { channel: ChatChannel; name?: string }) {
  return <span className={`event-chat-avatar chat-avatar-${channel}${name ? ' chat-avatar-person' : ''}`} aria-hidden="true">
    {name ? name.trim().charAt(0).toUpperCase() || '?' : channel === 'group' ? <Users size={25} /> : channel === 'santa' ? <img src={santaCap} alt="" /> : <Gift size={25} />}
  </span>;
}

function ChatBubble({ message, channel }: { message: EventChatMessage; channel: ChatChannel }) {
  return <div className={`event-chat-message${message.isYou ? ' chat-message-own' : ''}`}>
    {!message.isYou && <ChatAvatar channel={channel === 'santa' ? 'santa' : channel} name={channel === 'santa' ? undefined : message.senderName} />}
    <div className="event-chat-bubble">
      {!message.isYou && <strong className="event-chat-sender">{message.senderName}</strong>}
      <p>{message.text}</p>
      <time dateTime={message.sentAt}>{timeFormat.format(new Date(message.sentAt))}{message.isYou && <Check size={14} aria-label="Sent" />}</time>
    </div>
  </div>;
}

function dateLabel(sentAt: string) {
  const date = new Date(sentAt);
  return date.toDateString() === new Date().toDateString() ? 'Today' : dayFormat.format(date);
}

export function EventChat({ event, signedIn, initialChannel, onRefreshEvent }: { event: Exchange; signedIn: boolean; initialChannel: ChatChannel; onRefreshEvent: () => void }) {
  const [channel, setChannel] = useState<ChatChannel>(initialChannel);
  const [chat, setChat] = useState<ChatSnapshot>();
  const [drafts, setDrafts] = useState(emptyDrafts);
  const [readThrough, setReadThrough] = useState<Partial<Record<ChatChannel, string>>>({});
  const [loading, setLoading] = useState(signedIn);
  const [sending, setSending] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [sendError, setSendError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [infoOpen, setInfoOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(initialChannel !== 'group');
  const pending = useRef(false);
  const requestRef = useRef<SendChatMessage | undefined>(undefined);
  const log = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const keepBottom = useRef(true);
  const olderPosition = useRef<{ channel: ChatChannel; height: number; top: number } | undefined>(undefined);
  const olderRequest = useRef<AbortController | undefined>(undefined);
  const currentVersion = chat?.assignmentVersion;
  const privateVersion = Math.max(currentVersion ?? 0, event.assignmentVersion ?? 0);
  const privateCurrent = (currentVersion ?? 0) >= (event.assignmentVersion ?? 0);
  const threads = chat?.threads ?? [];
  const thread = threads.find((item) => item.channel === channel && (channel === 'group' || privateCurrent));
  const messages = thread?.messages ?? [];
  const draft = drafts[channel];
  const canSend = Boolean(signedIn && thread && chat?.canWrite && draft.trim() && (channel === 'group' || (privateCurrent && currentVersion)));

  useEffect(() => {
    if (!signedIn) return;
    let stopped = false;
    let timeout: number | undefined;
    let controller: AbortController | undefined;
    async function poll() {
      if (stopped) return;
      if (document.visibilityState === 'visible') {
        controller = new AbortController();
        try {
          const result = await loadEventChat(event.id, controller.signal);
          if (!stopped) { setChat((previous) => mergeSnapshot(previous, result)); setLoadError(''); }
        } catch (error) {
          if (!stopped && !controller.signal.aborted) {
            if (error instanceof EventsApiError && (error.status === 404 || error.status === 409 || error.status === 401)) setChat(undefined);
            setLoadError(error instanceof Error ? error.message : 'Could not load event chat.');
          }
        } finally { if (!stopped) setLoading(false); }
      }
      if (!stopped) timeout = window.setTimeout(poll, 12_000);
    }
    void poll();
    return () => { stopped = true; controller?.abort(); window.clearTimeout(timeout); olderRequest.current?.abort(); };
  }, [event.id, event.assignmentVersion, signedIn, refresh]);

  useEffect(() => {
    // Never carry a draft or unread cursor across a repaired private assignment.
    setDrafts((current) => ({ ...current, santa: '', recipient: '' }));
    setReadThrough((current) => ({ group: current.group }));
    olderRequest.current?.abort();
    setOlderLoading(false);
  }, [privateVersion]);

  useEffect(() => {
    if (!messages.length) return;
    const last = messageOrder(messages[messages.length - 1]);
    setReadThrough((previous) => previous[channel] === last ? previous : { ...previous, [channel]: last });
  }, [channel, messages]);

  useLayoutEffect(() => {
    const element = log.current;
    if (!element) return;
    const older = olderPosition.current;
    if (older?.channel === channel) {
      element.scrollTop = older.top + element.scrollHeight - older.height;
      olderPosition.current = undefined;
    } else if (keepBottom.current) element.scrollTop = element.scrollHeight;
  }, [channel, messages]);

  function openThread(next: ChatChannel) {
    olderRequest.current?.abort();
    setOlderLoading(false);
    setChannel(next);
    setMobileThreadOpen(true);
    setSendError('');
    setInfoOpen(false);
    setEmojiOpen(false);
    keepBottom.current = true;
    olderPosition.current = undefined;
  }

  function setDraft(text: string) { setDrafts((current) => ({ ...current, [channel]: text.slice(0, chatLimits.text) })); }

  async function send(submission: FormEvent) {
    submission.preventDefault();
    if (!canSend || pending.current) return;
    const text = draft.trim();
    const previous = requestRef.current;
    const version = channel === 'group' ? undefined : currentVersion;
    const input: SendChatMessage = previous?.channel === channel && previous.text === text && previous.assignmentVersion === version
      ? previous : { channel, text, assignmentVersion: version, requestId: crypto.randomUUID() };
    requestRef.current = input;
    pending.current = true;
    setSending(true);
    setSendError('');
    try {
      const result = await sendChatMessage(event.id, input);
      keepBottom.current = true;
      setChat((current) => current && (result.channel === 'group' || current.assignmentVersion === result.assignmentVersion)
        ? { ...current, threads: current.threads.map((item) => item.channel === result.channel ? { ...item, messages: mergeMessages(item.messages, [result.message]) } : item) }
        : current);
      setDrafts((current) => current[input.channel].trim() === input.text ? { ...current, [input.channel]: '' } : current);
      requestRef.current = undefined;
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'Could not send your message. Try again.');
      if (error instanceof EventsApiError && (error.status === 409 || error.status === 404)) { onRefreshEvent(); setRefresh((value) => value + 1); }
    } finally { pending.current = false; setSending(false); }
  }

  async function loadEarlier() {
    if (!thread?.before || olderLoading) return;
    const before = thread.before;
    const selected = channel;
    const controller = new AbortController();
    olderRequest.current?.abort();
    olderRequest.current = controller;
    setOlderLoading(true);
    setSendError('');
    try {
      const result = await loadEventChat(event.id, controller.signal, { channel: selected, before });
      const page = result.threads[0];
      if (controller.signal.aborted || !page) return;
      if (selected !== 'group' && result.assignmentVersion !== currentVersion) { setRefresh((value) => value + 1); return; }
      if (log.current) olderPosition.current = { channel: selected, height: log.current.scrollHeight, top: log.current.scrollTop };
      setChat((current) => current && (selected === 'group' || current.assignmentVersion === result.assignmentVersion) ? {
        ...current, threads: current.threads.map((item) => item.channel === selected && item.before === before ? { ...item, messages: mergeMessages(page.messages, item.messages), before: page.before } : item),
      } : current);
    } catch (error) {
      if (!controller.signal.aborted) setSendError(error instanceof Error ? error.message : 'Could not load earlier messages.');
    } finally { if (!controller.signal.aborted) setOlderLoading(false); }
  }

  function unread(item?: EventChatThread) {
    if (!item || item.channel === channel) return 0;
    return item.messages.filter((message) => !message.isYou && messageOrder(message) > (readThrough[item.channel] ?? '')).length;
  }

  const privacyNote = channel === 'group' ? 'Everyone in this event can read group messages. Your name is visible.' : channel === 'santa' ? 'Your Santa’s identity is hidden from you. They can see that you are their assigned recipient.' : 'You can see your assigned recipient. Your identity is hidden from them in this conversation.';

  return <div className={`event-chat-layout${mobileThreadOpen ? ' event-chat-mobile-thread' : ''}`}>
    <aside className="event-chat-sidebar" aria-label="Event chats">
      <header><h2><MessageSquare size={23} /> Event Chats</h2></header>
      <div className="event-chat-thread-list">{chatChannels.map((item) => {
        const conversation = threads.find((candidate) => candidate.channel === item && (item === 'group' || privateCurrent));
        const last = conversation?.messages.at(-1);
        const count = unread(conversation);
        return <Button key={item} className={`event-chat-thread${channel === item ? ' chat-thread-active' : ''}`} aria-pressed={channel === item} onClick={() => openThread(item)}>
          <ChatAvatar channel={item} />
          <span className="event-chat-thread-copy"><strong>{labels[item]} {item === 'santa' && <small>(Anonymous)</small>}</strong>
            {item === 'recipient' && conversation && <span className="chat-recipient-name">{conversation.description}</span>}
            <span className="event-chat-preview-text">{last ? `${last.isYou ? 'You: ' : item === 'group' ? `${last.senderName}: ` : ''}${last.text}` : !conversation && item !== 'group' ? 'Available after the draw' : 'No messages yet'}</span>
          </span>
          <span className="event-chat-thread-meta">{last && <time dateTime={last.sentAt}>{timeFormat.format(new Date(last.sentAt))}</time>}{count > 0 && <span className="event-chat-unread">{count}</span>}</span>
        </Button>;
      })}</div>
    </aside>

    <section className="event-chat-window" aria-label={labels[channel]}>
      <header className="event-chat-window-header">
        <Button className="event-chat-back" aria-label="Back to conversations" onClick={() => setMobileThreadOpen(false)}><ArrowLeft size={21} /></Button>
        <ChatAvatar channel={channel} />
        <div><h2>{labels[channel]}{channel === 'santa' && <small> (Anonymous)</small>}</h2><p>{thread?.description ?? (channel === 'group' ? `All participants · ${event.participants} members` : channel === 'santa' ? 'Your anonymous Santa' : 'Your assigned recipient')}</p></div>
        <Button className="event-chat-info" aria-label="Conversation information" aria-expanded={infoOpen} onClick={() => setInfoOpen((current) => !current)}><Info size={23} /></Button>
      </header>
      {infoOpen && <p className="event-chat-privacy">{privacyNote}</p>}
      <div className="event-chat-transcript" ref={log} role="log" aria-label="Messages" onScroll={(scroll) => {
        const node = scroll.currentTarget;
        keepBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop < 80;
      }}>
        {loading && !chat && <p className="event-chat-state" role="status">Loading conversations…</p>}
        {loadError && <div className="event-chat-state" role="alert"><p>{loadError}</p><Button className="text-button" onClick={() => { setLoading(true); setRefresh((value) => value + 1); }}>Try again</Button></div>}
        {!signedIn && <p className="event-chat-state">Sign in to join the event chat.</p>}
        {signedIn && !loading && !loadError && !thread && <p className="event-chat-state">Private conversations become available after the draw.</p>}
        {thread && messages.length === 0 && <div className="event-chat-state"><MessageSquare size={29} /><strong>Start the conversation</strong><p>{privacyNote}</p></div>}
        {thread?.before && <Button className="event-chat-load-earlier" loading={olderLoading} loadingLabel="Loading earlier messages" onClick={() => void loadEarlier()}>Load earlier messages</Button>}
        {messages.map((message, index) => <div className="event-chat-message-entry" key={message.id}>
          {(index === 0 || new Date(message.sentAt).toDateString() !== new Date(messages[index - 1].sentAt).toDateString()) && <span className="event-chat-date">{dateLabel(message.sentAt)}</span>}
          <ChatBubble channel={channel} message={message} />
        </div>)}
      </div>
      {sendError && <p className="event-chat-send-error" role="alert">{sendError}</p>}
      <form className="event-chat-composer" onSubmit={(submission) => void send(submission)}>
        <div className="event-chat-input-wrap">
          <textarea ref={composer} aria-label="Type a message" rows={1} maxLength={chatLimits.text} value={draft} onChange={(change) => setDraft(change.target.value)} placeholder={chat && !chat.canWrite ? 'This conversation is read-only' : 'Type a message…'} disabled={!thread || !chat?.canWrite || sending} onKeyDown={(key) => { if (key.key === 'Enter' && !key.shiftKey) { key.preventDefault(); key.currentTarget.form?.requestSubmit(); } }} />
          <Button className="event-chat-emoji" aria-label="Choose an emoji" aria-expanded={emojiOpen} disabled={!thread || !chat?.canWrite || sending} onClick={() => setEmojiOpen((current) => !current)}><Smile size={23} /></Button>
          {emojiOpen && <div className="event-chat-emoji-picker" role="group" aria-label="Emojis">{emojis.map((emoji) => <Button key={emoji} onClick={() => { setDraft(draft + emoji); setEmojiOpen(false); composer.current?.focus(); }}>{emoji}</Button>)}</div>}
        </div>
        <Button className="event-chat-send button button-primary" type="submit" loading={sending} loadingLabel="Sending message" disabled={!canSend} aria-label="Send message"><Send size={22} /></Button>
      </form>
    </section>
  </div>;
}
