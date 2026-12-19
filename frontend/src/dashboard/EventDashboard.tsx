import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Activity, ArrowRight, CalendarDays, ChevronRight, Gift, House, Link2, LockKeyhole, MessageSquare, Settings, Truck, Users, Wallet, Trophy } from 'lucide-react';
import type { ChatChannel, RecipientDetails } from '../../../backend/src/exchanges-contract';
import { Button, ButtonLink } from '../components/Button';
import santaCap from '../assets/santa-cap.png';
import { EventStatusBadge, LifecycleActions, RegistrationBadge } from './Lifecycle';
import { Participants } from './Participants';
import { DrawControls, ExclusionManager, RecipientReveal } from './SecretSanta';
import { GiftTracking } from './GiftTracking';
import { EventChat } from './EventChat';
import { Championship } from './Championship';
import { formatBudget, formatDrawDate, giftNoticeText, type Exchange } from './model';
import './event-dashboard.css';

type BackHandler = (event: MouseEvent<HTMLAnchorElement>) => void;
const tabs = [
  { id: 'overview', label: 'Overview', icon: House },
  { id: 'participants', label: 'Participants', icon: Users },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'tracking', label: 'Gift Tracking', icon: Truck },
  { id: 'championship', label: 'Championship', icon: Trophy },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
] as const;
type EventTab = typeof tabs[number]['id'];

function EventBreadcrumb({ name, section, onBack }: { name?: string; section?: string; onBack: BackHandler }) {
  return <nav className="event-breadcrumb" aria-label="Event navigation">
    <ButtonLink href="/app/my-events" onClick={onBack}><House size={19} /> My Events</ButtonLink>
    {name && <><ChevronRight size={17} aria-hidden="true" /><span aria-current={section ? undefined : 'page'}>{name}</span></>}
    {section && <><ChevronRight size={17} aria-hidden="true" /><span aria-current="page">{section}</span></>}
  </nav>;
}

export function EventDashboardState({ loading, message, onBack, onRetry }: { loading: boolean; message?: string; onBack: BackHandler; onRetry?: () => void }) {
  return <section className="event-dashboard content-width" aria-busy={loading} aria-labelledby="event-heading">
    <EventBreadcrumb onBack={onBack} />
    <div className="workspace-card workspace-empty">
      <span className="workspace-empty-icon"><CalendarDays size={30} /></span>
      <h1 id="event-heading">{loading ? 'Loading event…' : 'Event unavailable'}</h1>
      {loading ? <span className="dashboard-entry-loader" aria-hidden="true" /> : <><p>{message || 'This event is unavailable to your account.'}</p>
        <div className="invite-actions"><ButtonLink className="button button-secondary" href="/app/my-events" onClick={onBack}>My Events</ButtonLink>{onRetry && <Button className="button button-primary" onClick={onRetry}>Try again</Button>}</div></>}
    </div>
  </section>;
}

function ChatPreview({ drawn, onOpen }: { drawn: boolean; onOpen: (channel: ChatChannel) => void }) {
  return <section className="panel-section event-chat-card" aria-label="Anonymous chat">
    <div className="event-card-heading"><h3><MessageSquare size={21} /> <span>Chat &amp; Connect{drawn && <> <small>(Anonymous Santa)</small></>}</span></h3>{drawn && <Button className="text-button" onClick={() => onOpen('group')}>Group Chat <ArrowRight size={15} /></Button>}</div>
    {drawn ? <div className="event-chat-options">
      <Button className="event-chat-option event-chat-santa" onClick={() => onOpen('santa')}><span className="event-chat-icon"><img src={santaCap} alt="" /></span><span><strong>Chat with My Santa</strong><small>Talk to the person giving you a gift.</small></span><ChevronRight size={20} /></Button>
      <Button className="event-chat-option event-chat-recipient" onClick={() => onOpen('recipient')}><span className="event-chat-icon"><Gift size={24} /></span><span><strong>Chat with My Recipient</strong><small>Discuss gift ideas and preferences.</small></span><ChevronRight size={20} /></Button>
    </div> : <>
      <div className="event-chat-options event-chat-options-single">
        <Button className="event-chat-option event-chat-group" onClick={() => onOpen('group')}><span className="event-chat-icon"><Users size={24} /></span><span><strong>Event Group Chat</strong><small>Chat with everyone in this event.</small></span><ChevronRight size={20} /></Button>
      </div>
      <p className="field-hint">Private chats with your Santa and your recipient open after the draw.</p>
    </>}
  </section>;
}

function EventActivity({ event }: { event: Exchange }) {
  const activity = [
    ...(event.recipientChange ? [{ id: `assignment-${event.recipientChange.version}`, title: 'Your assignment changed', date: event.recipientChange.changedAt }] : []),
    ...(event.giftNotices ?? []).map((notice) => ({ id: `${notice.kind}-${notice.direction}-${notice.revision}`, title: giftNoticeText(notice), date: notice.occurredAt })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  return <section className="panel-section event-activity-card">
    <h3><Activity size={22} /> Your event activity</h3>
    {activity.length ? <ul className="panel-list event-activity-list">{activity.map((item) => <li key={item.id}><span className="event-activity-icon"><Gift size={19} /></span><div><strong>{item.title}</strong><time dateTime={item.date}>{new Date(item.date).toLocaleString()}</time></div></li>)}</ul> : <p>No private assignment or gift updates yet.</p>}
  </section>;
}

type EventDashboardProps = {
  event: Exchange;
  initialTab?: EventTab;
  signedIn: boolean;
  onBack: BackHandler;
  onInvite?: () => void;
  onWishlist?: () => void;
  onChange: () => void;
  onUpdate: (event: Exchange) => void;
  onLeave: () => void;
  onGiftIdeas: (recipient: RecipientDetails) => void;
  onExclusionsChange: (count: number) => void;
};

export function EventDashboard({ event, initialTab = 'overview', signedIn, onBack, onInvite, onWishlist, onChange, onUpdate, onLeave, onGiftIdeas, onExclusionsChange }: EventDashboardProps) {
  const [tab, setTab] = useState<EventTab>(initialTab);
  const [editingExclusions, setEditingExclusions] = useState(false);
  const [chatChannel, setChatChannel] = useState<ChatChannel>('group');
  const tabBar = useRef<HTMLElement>(null);
  const drawn = event.status === 'active' || event.status === 'completed';
  const canDraw = signedIn && event.isOrganizer && event.status === 'scheduled';
  const canManage = signedIn && event.isOrganizer && (event.status === 'scheduled' || event.status === 'active');

  useEffect(() => {
    // The section bar scrolls sideways on small screens, so keep the open section in view.
    const bar = tabBar.current;
    const active = bar?.querySelector<HTMLElement>('.is-active');
    if (bar && active) bar.scrollTo({ left: active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2 });
  }, [tab]);

  function openTab(next: EventTab) {
    setEditingExclusions(false);
    setTab(next);
  }

  function manageExclusions() {
    setTab('settings');
    setEditingExclusions(true);
  }

  function openChat(channel: ChatChannel) {
    setChatChannel(channel);
    openTab('chat');
  }

  const participants = signedIn ? <Participants key={event.status} event={event} onChange={onChange} onLeave={onLeave} onRebalanced={onUpdate} /> : <section className="panel-section event-participants-card"><h3><Users size={21} /> Participants ({event.participants})</h3><p>Sign in to manage your event participants.</p></section>;
  const lifecycle = <LifecycleActions event={event} onUpdate={onUpdate} onRefresh={onChange} />;
  const drawControls = <DrawControls event={event} onManageExclusions={manageExclusions} onDraw={onUpdate} onRefresh={onChange} />;
  const unavailableTracking = <section className="panel-section gift-tracking-panel"><h3><Truck size={21} /> Gift exchange tracking</h3><p>{event.status === 'cancelled' ? 'This exchange was cancelled.' : drawn ? 'Sign in to view your private gift progress.' : 'Gift tracking becomes available after the Secret Santa draw.'}</p></section>;

  function renderOverview(tracking: ReactNode, aggregate?: ReactNode) {
    return <div className={`event-dashboard-grid ${drawn ? 'is-drawn' : 'is-pregame'}`}>
      <div className="event-overview-left">
        <div className="event-roster-area">{participants}</div>
        {aggregate}
      </div>
      <div className="event-overview-right">
        <div className="event-overview-main">
          <div className="event-assignment-area">
            {signedIn && drawn ? <RecipientReveal event={event} onGiftIdeas={onGiftIdeas} /> : <section className="panel-section recipient-assignment recipient-assignment-closed"><h3><Gift size={22} /> Your Secret Santa assignment</h3><p>{event.status === 'cancelled' ? 'This event was cancelled.' : drawn ? 'Sign in to view your private recipient.' : 'Your private recipient will be available after the draw.'}</p>{canDraw && <Button className="button button-secondary button-small" onClick={() => openTab('settings')}>Manage Draw <ArrowRight size={17} /></Button>}</section>}
            {canDraw && <><section className="panel-section"><h3><LockKeyhole size={20} /> Registration</h3>{lifecycle}</section>{drawControls}</>}
          </div>
          <ChatPreview drawn={drawn} onOpen={openChat} />
        </div>
        {tracking}
      </div>
    </div>;
  }

  return <section className="event-dashboard content-width" aria-labelledby="event-heading">
    <EventBreadcrumb name={event.name} section={tab === 'chat' ? 'Chat' : undefined} onBack={onBack} />
    <header className="event-dashboard-header">
      <img className="event-dashboard-art" src={event.image} alt="" width="112" height="112" />
      <div className="event-dashboard-identity">
        <div className="event-dashboard-title"><h1 id="event-heading">{event.name}</h1>{event.status === 'active' && canManage && tab !== 'settings' && <div className="event-title-management">{lifecycle}</div>}</div>
        <div className="event-dashboard-status"><EventStatusBadge status={event.status} /><RegistrationBadge state={event.registrationState} showIcon /></div>
      </div>
    </header>

    {tab !== 'chat' && <div className="event-dashboard-facts">
      <dl>
        <div><span className="event-fact-icon"><Wallet size={23} /></span><div><dt>Budget</dt><dd>{formatBudget(event.budget)}</dd></div></div>
        <div><span className="event-fact-icon"><CalendarDays size={23} /></span><div><dt>Draw date</dt><dd>{formatDrawDate(event.drawDate)}</dd></div></div>
        <div><span className="event-fact-icon"><Users size={23} /></span><div><dt>Participants</dt><dd>{event.participants}</dd></div></div>
      </dl>
      <div className="event-fact-actions">
        {onInvite && <Button className="button button-secondary button-small" onClick={onInvite}><Link2 size={18} /> Invite Friends</Button>}
        {onWishlist && <Button className="button button-secondary button-small" onClick={onWishlist}><Gift size={19} /> My Wishlist</Button>}
      </div>
    </div>}

    <nav className="event-dashboard-tabs" aria-label="Event sections" ref={tabBar}>
      {tabs.map(({ id, label, icon: Icon }) => <Button key={id} className={`event-dashboard-tab${tab === id ? ' is-active' : ''}`} aria-pressed={tab === id} onClick={() => openTab(id)}><Icon size={21} /> <span>{label}{id === 'participants' ? ` (${event.participants})` : ''}</span></Button>)}
    </nav>

    {tab === 'overview' && (signedIn && drawn ? <GiftTracking event={event} onChange={onChange} renderLayout={renderOverview} /> : renderOverview(unavailableTracking))}
    {tab === 'participants' && <div className="event-dashboard-tab-content">{participants}</div>}
    {tab === 'tracking' && <div className="event-dashboard-tab-content event-tracking-tab">{signedIn && drawn ? <GiftTracking event={event} onChange={onChange} /> : unavailableTracking}</div>}
    {tab === 'chat' && <EventChat event={event} signedIn={signedIn} initialChannel={chatChannel} onRefreshEvent={onChange} />}
    {tab === 'championship' && <Championship key={event.id} event={event} signedIn={signedIn} onChange={onChange} />}
    {tab === 'activity' && <div className="event-dashboard-tab-content"><EventActivity event={event} /></div>}
    {tab === 'settings' && <div className="event-dashboard-tab-content event-settings-content">
      <section className="panel-section"><h3><Settings size={22} /> Event settings</h3><p>Your role: {event.isOrganizer ? 'Organizer' : 'Participant'}</p><p>Registration {event.registrationState} · {event.status === 'scheduled' ? 'Draw pending' : event.status}</p>{canManage && lifecycle}{!canManage && <p className="field-hint">{event.isOrganizer ? 'This event is read-only.' : 'Event management is available to the organizer.'}</p>}</section>
      {canDraw && (editingExclusions ? <section className="panel-section event-exclusions-panel"><h3><LockKeyhole size={20} /> Manage exclusions</h3><ExclusionManager event={event} onBack={() => setEditingExclusions(false)} onChange={onExclusionsChange} /></section> : drawControls)}
    </div>}
  </section>;
}
