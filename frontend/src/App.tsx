import { Button, ButtonLink } from './components/Button';
import { lazy, Suspense, useEffect, useRef, useState, type MouseEvent } from 'react';
import { ArrowRight, Bell, CalendarDays, Check, ChevronDown, Gift, Heart, House, Link2, Menu, MessageSquare, Plus, Snowflake, Sparkle, Sparkles, UserRound, UserRoundPlus, Users, X, type LucideIcon } from 'lucide-react';
import type { CreateExchangeRequest } from '../../backend/src/exchanges-contract';
import santaCap from './assets/santa-cap.png';
import { Concierge, CreateEvent, EventDetails, EventList, Messages, Notifications, Panel } from './dashboard/Panels';
import { Invite } from './dashboard/Invite';
import { EventStatusBadge, LifecycleActions } from './dashboard/Lifecycle';
import { Participants } from './dashboard/Participants';
import { Wishlist } from './dashboard/Wishlist';
import { Avatar } from './dashboard/Avatar';
import { EventSkeletons, ProfileLoading, Skeleton } from './dashboard/Loading';
import { legacyPhotoUrl, useAccountProfile } from './dashboard/profile-api';
import { EventsApiError, loadEvent, loadEvents, saveEvent } from './dashboard/events-api';
import { eventArtwork, giftIdeas, initialEvents, initialMessages, type DeliveryStage, type Exchange } from './dashboard/model';

const ProfilePage = lazy(() => import('./dashboard/Profile').then((module) => ({ default: module.ProfilePage })));

const titles = {
  create: 'Create Event', events: 'My Events', wishlist: 'My Wishlist',
  concierge: 'AI Gift Concierge', messages: 'Anonymous Santa Chat', profile: 'Profile',
  notifications: 'Notifications', invite: 'Invite Friends',
};

type PanelView = keyof typeof titles | 'event';
type PanelState = { view: PanelView; id?: string };

const dashboardRoute = '/app/dashboard';
const profileRoute = '/app/profile';

function isProfileRoute() {
  return window.location.pathname.replace(/\/$/, '').replace(/\.html$/, '') === profileRoute;
}

const navigation = [
  { view: 'events', label: 'My Events', icon: CalendarDays },
  { view: 'wishlist', label: 'Wishlist', icon: Heart },
  { view: 'concierge', label: 'AI Gift Concierge', icon: Sparkles },
  { view: 'messages', label: 'Messages', icon: MessageSquare },
  { view: 'profile', label: 'Profile', icon: UserRound },
] satisfies { view: PanelView; label: string; icon: LucideIcon }[];

const quickActions = [
  { view: 'create', label: 'Create Event', icon: Gift },
  { view: 'events', label: 'My Events', icon: CalendarDays },
  { view: 'wishlist', label: 'Update Wishlist', icon: Heart },
  { view: 'messages', label: 'Messages', icon: MessageSquare },
  { view: 'invite', label: 'Invite Friends', icon: Link2 },
] satisfies { view: PanelView; label: string; icon: LucideIcon }[];

function EventCard({ event, onView }: { event: Exchange; onView: () => void }) {
  return (
    <article className="event-card data-reveal">
      <div className="event-art"><img src={event.image} alt="" width="450" height="450" loading="lazy" decoding="async" /></div>
      <div className="event-card-body">
        <h3 title={event.name}>{event.name}</h3>
        <p><Users size={17} /> {event.participants} {event.participants === 1 ? 'participant' : 'participants'}</p>
        {event.status === 'scheduled' && <p className="event-registration">Registration {event.registrationState}</p>}
        <div className="event-card-actions">
          <EventStatusBadge status={event.status} />
          <Button type="button" className="event-view" aria-label={`View ${event.name}`} onClick={onView}>View <ArrowRight size={16} /></Button>
        </div>
      </div>
    </article>
  );
}

export default function App({ email, onSignOut, signingOut = false }: { email?: string; onSignOut?: () => void; signingOut?: boolean }) {
  const signedIn = Boolean(onSignOut);
  const account = useAccountProfile(signedIn);
  const [showingProfile, setShowingProfile] = useState(isProfileRoute);
  const [events, setEvents] = useState<Exchange[]>(() => signedIn ? [] : initialEvents);
  const [eventsStatus, setEventsStatus] = useState<'loading' | 'ready' | 'error'>(signedIn ? 'loading' : 'ready');
  const [eventsLoaded, setEventsLoaded] = useState(!signedIn);
  const [eventsRefresh, setEventsRefresh] = useState(0);
  const [eventsRetrying, setEventsRetrying] = useState(false);
  const [messages, setMessages] = useState(initialMessages);
  const [unread, setUnread] = useState(initialMessages.length);
  const [notificationUnread, setNotificationUnread] = useState(true);
  const [panel, setPanel] = useState<PanelState>();
  const [delivery, setDelivery] = useState<Record<string, DeliveryStage>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const menuButton = useRef<HTMLButtonElement>(null);
  const dashboardLink = useRef<HTMLAnchorElement>(null);
  const pendingIndex = useRef(new Set<string>());

  useEffect(() => {
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, []);

  useEffect(() => {
    function onHistoryChange() {
      setShowingProfile(isProfileRoute());
      setPanel(undefined);
      setMenuOpen(false);
    }
    window.addEventListener('popstate', onHistoryChange);
    return () => window.removeEventListener('popstate', onHistoryChange);
  }, []);

  useEffect(() => {
    document.title = `${showingProfile ? 'My Profile' : 'Dashboard'} | The Winter Santa`;
  }, [showingProfile]);

  useEffect(() => {
    if (menuOpen) dashboardLink.current?.focus();
  }, [menuOpen]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!signedIn) return;
    const request = new AbortController();
    loadEvents(request.signal).then(async (saved) => {
      if (request.signal.aborted) return;
      const loadedIds = new Set(saved.map((exchange) => exchange.id));
      const pending = [...pendingIndex.current];
      const unindexed = pending.filter((id) => !loadedIds.has(id));
      const verified = new Map<string, Exchange>();
      const inaccessible = await Promise.all(unindexed.map(async (id) => {
        try {
          verified.set(id, await loadEvent(id, request.signal));
        } catch (error) {
          if (error instanceof EventsApiError && error.status === 404) return id;
        }
      }));
      if (request.signal.aborted) return;
      for (const id of [...loadedIds, ...inaccessible]) if (id) pendingIndex.current.delete(id);
      const stillPending = new Set(pendingIndex.current);
      setEvents((current) => [...current.filter((exchange) => stillPending.has(exchange.id)).map((event) => verified.get(event.id) ?? event), ...saved]);
      setEventsLoaded(true);
      setEventsStatus('ready');
      setEventsRetrying(false);
    }).catch(() => {
      if (!request.signal.aborted) {
        setEventsStatus('error');
        setEventsRetrying(false);
      }
    });
    return () => request.abort();
  }, [eventsRefresh, signedIn]);

  useEffect(() => {
    const eventId = new URLSearchParams(window.location.search).get('event');
    if (!signedIn || !eventId) return;

    const request = new AbortController();
    loadEvent(eventId, request.signal).then((event) => {
      if (request.signal.aborted) return;
      pendingIndex.current.add(event.id);
      setEvents((current) => [event, ...current.filter((item) => item.id !== event.id)]);
      setPanel({ view: 'event', id: event.id });
    }).catch((error: Error) => {
      if (!request.signal.aborted) setNotice(error.message);
    });
    return () => request.abort();
  }, [signedIn]);

  function refreshEvents() {
    setEventsStatus('loading');
    setEventsRefresh((current) => current + 1);
  }

  function retryEvents() {
    setEventsRetrying(true);
    refreshEvents();
  }

  function navigatePage(route: typeof dashboardRoute | typeof profileRoute) {
    if (window.location.pathname !== route) window.history.pushState(null, '', route);
    setShowingProfile(route === profileRoute);
    setPanel(undefined);
    setMenuOpen(false);
    window.scrollTo(0, 0);
  }

  function followPage(event: MouseEvent<HTMLAnchorElement>, route: typeof dashboardRoute | typeof profileRoute) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigatePage(route);
  }

  function openPanel(view: PanelView, id?: string) {
    setMenuOpen(false);
    if (view === 'profile') {
      navigatePage(profileRoute);
      return;
    }
    if (showingProfile && view !== 'notifications') navigatePage(dashboardRoute);
    if (view === 'notifications') setNotificationUnread(false);
    if (view === 'messages') setUnread(0);
    if (signedIn && eventsStatus !== 'loading' && (view === 'events' || view === 'event' || view === 'invite' || view === 'wishlist')) refreshEvents();
    setPanel({ view, id });
  }

  function closeMenu() {
    setMenuOpen(false);
    menuButton.current?.focus();
  }

  async function createEvent({ requestId, ...fields }: CreateExchangeRequest) {
    const exchange: Exchange = signedIn ? await saveEvent({ requestId, ...fields }) : {
      ...fields, id: requestId, participants: 1, status: 'scheduled', registrationState: 'open', exclusions: 0,
      image: eventArtwork[events.length % eventArtwork.length], isOrganizer: false,
    };
    if (signedIn) pendingIndex.current.add(exchange.id);
    setEvents((current) => [exchange, ...current.filter((item) => item.id !== exchange.id)]);
    setPanel((current) => current === panel ? { view: 'event', id: exchange.id } : current);
    setNotice(signedIn ? 'Event saved to My Events.' : 'Event created for this session.');
  }

  function leaveEvent(id: string) {
    pendingIndex.current.delete(id);
    setEvents((current) => current.filter((event) => event.id !== id));
    setPanel((current) => current?.id === id ? undefined : current);
    const url = new URL(window.location.href);
    if (url.searchParams.get('event') === id) {
      url.searchParams.delete('event');
      window.history.replaceState(null, '', url);
    }
    setNotice('You left the event.');
    refreshEvents();
  }

  function applyLifecycle(event: Exchange) {
    setEvents((current) => current.map((item) => item.id === event.id ? event : item));
    refreshEvents();
  }

  const selectedEvent = events.find((event) => event.id === panel?.id);
  const inviteableEvents = events.filter((event) => event.isOrganizer && event.status === 'scheduled' && event.registrationState === 'open');
  const scheduledEvents = events.filter((event) => event.status === 'scheduled');
  const hasUnreadNotifications = notificationUnread && scheduledEvents.length > 0;
  const panelTitle = panel?.view === 'event' ? selectedEvent?.name : panel && titles[panel.view];
  const fullName = [account.attributes?.given_name?.trim(), account.attributes?.family_name?.trim()].filter(Boolean).join(' ') || account.attributes?.name?.trim();
  const firstName = signedIn ? account.attributes?.given_name?.trim() || fullName?.split(/\s+/)[0] || 'Friend' : 'Aditya';
  const profileName = signedIn ? fullName || (account.attributes ? account.attributes.email || email : undefined) || 'Your account' : 'Aditya Jamge';
  const profileInitials = signedIn ? (fullName ? fullName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('') : 'WS').toUpperCase() : 'AJ';
  const profilePhoto = account.photoUrl ?? legacyPhotoUrl(account.attributes?.picture);
  const initialEventsLoading = eventsStatus === 'loading' && !eventsLoaded;
  const eventsListLoading = eventsStatus === 'loading' && (!eventsLoaded || events.length === 0);
  const eventsFeedback = eventsStatus === 'error' || eventsRetrying ? (
    <div className="events-feedback">
      <p role={eventsRetrying ? 'status' : 'alert'}>{eventsRetrying ? 'Retrying your events…' : 'Could not load your events.'}</p>
      <Button type="button" className="text-button" loading={eventsRetrying} loadingLabel="Retrying events" onClick={retryEvents}>Try again</Button>
    </div>
  ) : eventsStatus === 'loading' ? (
    <p className="visually-hidden" role="status">Loading your events…</p>
  ) : events.length === 0 ? (
    <p className="events-feedback">Create an event to get started.</p>
  ) : null;
  const stats = [
    { label: 'Total Events', icon: Gift, value: eventsLoaded ? events.length : undefined },
    { label: 'Friends Involved', icon: UserRoundPlus, value: eventsLoaded ? events.reduce((count, event) => count + event.participants, 0) : undefined },
    { label: 'Scheduled Events', icon: CalendarDays, value: eventsLoaded ? scheduledEvents.length : undefined },
    { label: 'AI Suggestions', icon: Sparkle, value: giftIdeas.length },
  ];

  return (
    <div className="dashboard-layout" onKeyDown={(event) => { if (event.key === 'Escape' && menuOpen) closeMenu(); }}>
      <a className="skip-link" href="#dashboard">Skip to dashboard</a>
      {menuOpen && <Button type="button" className="nav-backdrop" onClick={closeMenu} aria-label="Close navigation" />}
      <aside className={`sidebar${menuOpen ? ' sidebar-open' : ''}`} id="dashboard-sidebar">
        <a href="/" className="sidebar-brand" aria-label="The Winter Santa home">
          <img src={santaCap} alt="" width="94" height="70" />
          <span><small>The</small>Winter Santa</span>
        </a>
        <div className="brand-ornament" aria-hidden="true"><i /><Snowflake size={25} /><i /></div>
        <nav className="sidebar-nav" aria-label="Dashboard navigation">
          <ButtonLink href={dashboardRoute} ref={dashboardLink} className={`nav-link${showingProfile ? '' : ' nav-active'}`} aria-current={showingProfile ? undefined : 'page'} onClick={(event) => followPage(event, dashboardRoute)}><House /><span>Home</span></ButtonLink>
          {navigation.map(({ view, label, icon: Icon }) => view === 'profile' ? (
            <ButtonLink key={view} href={profileRoute} className={`nav-link nav-profile${showingProfile ? ' nav-active' : ''}`} aria-current={showingProfile ? 'page' : undefined} onClick={(event) => followPage(event, profileRoute)}><Icon /><span>{label}</span></ButtonLink>
          ) : (
            <Button type="button" key={view} onClick={() => openPanel(view)} className={`nav-link nav-${view}`}>
              <Icon /><span>{label}</span>{view === 'messages' && unread > 0 && <span className="nav-count" aria-label={`${unread} unread`}>{unread}</span>}
            </Button>
          ))}
        </nav>
      </aside>

      <main className={`dashboard-main${showingProfile ? ' profile-page-active' : ''}`} id="dashboard" tabIndex={-1} onFocus={() => { if (menuOpen) setMenuOpen(false); }}>
        <section className={`hero${showingProfile ? ' profile-hero' : ''}`} aria-labelledby={showingProfile ? 'profile-heading' : 'welcome-heading'}>
          <header className="dashboard-topbar">
            <Button type="button" ref={menuButton} className="icon-button mobile-menu" aria-controls="dashboard-sidebar" aria-expanded={menuOpen} aria-label="Open navigation" onClick={() => setMenuOpen(true)}><Menu size={24} /></Button>
            <div className="topbar-actions">
              <Button type="button" className="notification-button" aria-label={hasUnreadNotifications ? 'Notifications, unread draws' : 'Notifications'} onClick={() => openPanel('notifications')}>
                <span><Bell size={27} />{hasUnreadNotifications && <small aria-hidden="true">{scheduledEvents.length}</small>}</span>
              </Button>
              <ButtonLink href={profileRoute} className="profile-button" aria-label={account.attributesLoading ? 'My Profile, loading account details' : `My Profile, ${profileName}`} onClick={(event) => followPage(event, profileRoute)}>
                <Avatar src={profilePhoto} initials={profileInitials} loading={account.attributesLoading || account.photoLoading} />
                <span className="profile-button-label">{account.attributesLoading ? <Skeleton className="profile-name-skeleton" /> : <span className="data-reveal">{profileName}</span>}</span>
                <ChevronDown size={17} />
              </ButtonLink>
            </div>
          </header>
          {!showingProfile && <div className="hero-copy content-width">
            <p className="hero-eyebrow">Welcome back,</p>
            <h1 id="welcome-heading" aria-busy={account.attributesLoading}>{account.attributesLoading ? <><Skeleton className="greeting-skeleton" /><span className="visually-hidden">Loading your name…</span></> : <span className="data-reveal">{firstName}!</span>}</h1>
            <p className="hero-description">Bring your friends together and make<br className="hero-line-break" /> gifting more meaningful this winter.</p>
            <div className="hero-actions">
              <Button type="button" className="button button-primary" onClick={() => openPanel('create')}><Plus size={26} /> Create Event</Button>
              <Button type="button" className="button button-secondary" onClick={() => openPanel('invite')}><Link2 size={25} /> Invite Friends</Button>
            </div>
          </div>}
        </section>

        {showingProfile ? <Suspense fallback={<ProfileLoading />}><ProfilePage account={account} name={profileName} initials={profileInitials} onSignOut={onSignOut} signingOut={signingOut} /></Suspense> : <div className="dashboard-content content-width">
          <section className="overview" aria-label="Exchange overview">
            <dl className="stats-card" aria-busy={initialEventsLoading}>
              <Snowflake className="frost frost-top" aria-hidden="true" />
              <Snowflake className="frost frost-bottom" aria-hidden="true" />
              {stats.map(({ label, icon: Icon, value }) => (
                <div className="stat" key={label}>
                  <Icon aria-hidden="true" />
                  <dt>{label}</dt>
                  <dd>{value === undefined ? initialEventsLoading ? <><Skeleton className="stat-value-skeleton" /><span className="visually-hidden">Loading</span></> : <span aria-label="Unavailable">—</span> : <span className="data-reveal">{value}</span>}</dd>
                </div>
              ))}
            </dl>
            <section className="concierge-card" aria-labelledby="concierge-title">
              <div className="concierge-copy">
                <h2 id="concierge-title">AI Gift Concierge <Sparkles size={22} aria-hidden="true" /></h2>
                <p>Get personalized, budget-friendly gift ideas for your Secret Santa.</p>
                <Button type="button" className="button button-secondary button-small" onClick={() => openPanel('concierge')}>Get Gift Ideas <ArrowRight size={17} /></Button>
              </div>
            </section>
          </section>

          <section className="dashboard-section events-section" aria-labelledby="events-heading">
            <header className="section-heading">
              <h2 id="events-heading"><CalendarDays aria-hidden="true" /> Your Events</h2>
              <Button type="button" className="text-button" onClick={() => openPanel('events')}>View All <ArrowRight size={18} /></Button>
            </header>
            {eventsFeedback}
            {eventsListLoading ? <EventSkeletons /> : events.length > 0 && <div className="events-grid">{events.slice(0, 3).map((event) => <EventCard key={event.id} event={event} onView={() => openPanel('event', event.id)} />)}</div>}
          </section>

          <section className="dashboard-section" aria-labelledby="actions-heading">
            <header className="section-heading"><h2 id="actions-heading"><Sparkles aria-hidden="true" /> Quick Actions</h2></header>
            <div className="quick-grid">{quickActions.map(({ view, label, icon: Icon }) => (
              <Button type="button" className="quick-action" key={view} onClick={() => openPanel(view)}><Icon aria-hidden="true" /><span>{label}</span></Button>
            ))}</div>
          </section>
        </div>}
      </main>

      {panel && panelTitle && (
        <Panel title={panelTitle} key={`${panel.view}:${panel.id ?? ''}`} onClose={() => setPanel(undefined)}>
          {panel.view === 'create' && <CreateEvent onCreate={createEvent} />}
          {panel.view === 'events' && <>{eventsFeedback}{eventsListLoading ? <EventSkeletons list /> : events.length > 0 && <EventList exchanges={events} onView={(id) => openPanel('event', id)} />}</>}
          {panel.view === 'event' && selectedEvent && (
            <EventDetails
              exchange={selectedEvent}
              participants={signedIn && <Participants key={selectedEvent.status} event={selectedEvent} onChange={refreshEvents} onLeave={() => leaveEvent(selectedEvent.id)} />}
              lifecycle={signedIn && <LifecycleActions event={selectedEvent} onUpdate={applyLifecycle} onRefresh={refreshEvents} />}
              delivery={delivery[selectedEvent.id] ?? 'Preparing'}
              onDelivery={(value) => setDelivery((current) => ({ ...current, [selectedEvent.id]: value }))}
              onInvite={inviteableEvents.includes(selectedEvent) ? () => openPanel('invite', selectedEvent.id) : undefined}
              onWishlist={signedIn ? () => openPanel('wishlist', selectedEvent.id) : undefined}
            />
          )}
          {panel.view === 'wishlist' && <Wishlist events={signedIn ? events : []} initialId={panel.id} onViewEvent={(id) => openPanel('event', id)} />}
          {panel.view === 'concierge' && <Concierge budget={events.find((event) => event.status === 'active')?.budget ?? events[0]?.budget ?? 500} />}
          {panel.view === 'messages' && <Messages messages={messages} onSend={(message) => setMessages((current) => [...current, message])} />}
          {panel.view === 'notifications' && <Notifications events={scheduledEvents} />}
          {panel.view === 'invite' && <Invite events={inviteableEvents} initialId={panel.id} />}
        </Panel>
      )}
      {notice && <div className="toast" role="status"><Check size={19} /> {notice}<Button type="button" className="icon-button" onClick={() => setNotice('')} aria-label="Dismiss confirmation"><X size={17} /></Button></div>}
    </div>
  );
}
