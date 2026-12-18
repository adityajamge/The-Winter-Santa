import { ArrowRight, CalendarDays, Clock3, Crown, EllipsisVertical, Gift, Heart, Link2, Plus, Search, Users } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../components/Button';
import { EventStatusBadge, RegistrationBadge } from './Lifecycle';
import { Skeleton } from './Loading';
import { formatBudget, formatDrawDate, type Exchange } from './model';
import './my-events.css';

const filters = [
  { key: 'all', label: 'All Events', Icon: undefined },
  { key: 'organizing', label: 'Organizing', Icon: Crown },
  { key: 'participating', label: 'Participating', Icon: Users },
  { key: 'past', label: 'Past', Icon: Clock3 },
] as const;

type EventFilter = typeof filters[number]['key'];

function isPast(event: Exchange) {
  return event.status === 'completed' || event.status === 'cancelled';
}

type MyEventsProps = {
  events: Exchange[];
  loading: boolean;
  loaded: boolean;
  feedback: ReactNode;
  onCreate: () => void;
  onInvite: (id?: string) => void;
  onView: (id: string) => void;
  onWishlist?: (id: string) => void;
};

function EventActions({ event, onView, onInvite, onWishlist }: Pick<MyEventsProps, 'onView' | 'onInvite' | 'onWishlist'> & { event: Exchange }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const canInvite = event.isOrganizer && event.status === 'scheduled' && event.registrationState === 'open';

  useEffect(() => {
    if (!open) return;
    function dismissOutside(pointer: PointerEvent) {
      if (pointer.target instanceof Node && !container.current?.contains(pointer.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [open]);

  function choose(action: (id: string) => void) {
    setOpen(false);
    action(event.id);
  }

  return (
    <div className="workspace-event-menu" ref={container}
      onBlur={(blur) => { if (blur.relatedTarget && !blur.currentTarget.contains(blur.relatedTarget)) setOpen(false); }}
      onKeyDown={(key) => {
        if (key.key === 'Escape' && open) {
          key.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}>
      <Button ref={trigger} className="workspace-event-menu-trigger" aria-label={`Actions for ${event.name}`} aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((current) => !current)}><EllipsisVertical size={24} aria-hidden="true" /></Button>
      <div className="workspace-event-dropdown" id={menuId} hidden={!open} role="group" aria-label={`Actions for ${event.name}`}>
        <Button className="workspace-event-menu-item" onClick={() => choose(onView)}><ArrowRight size={18} aria-hidden="true" /> View event</Button>
        {canInvite && <Button className="workspace-event-menu-item" onClick={() => choose(onInvite)}><Link2 size={18} aria-hidden="true" /> Invite friends</Button>}
        {onWishlist && <Button className="workspace-event-menu-item" onClick={() => choose(onWishlist)}><Heart size={18} aria-hidden="true" /> My wishlist</Button>}
      </div>
    </div>
  );
}

function EventCard({ event, onView, onInvite, onWishlist }: Pick<MyEventsProps, 'onView' | 'onInvite' | 'onWishlist'> & { event: Exchange }) {
  const RoleIcon = event.isOrganizer ? Crown : Users;
  return (
    <article className="workspace-event-card data-reveal" aria-label={event.name}>
      <div className="workspace-event-cover"><img src={event.image} alt="" width="450" height="450" loading="lazy" decoding="async" /></div>
      <div className="workspace-event-summary">
        <h3>{event.name}</h3>
        <div className="event-badges">
          <EventStatusBadge status={event.status} />
          <span className={`event-status event-role-${event.isOrganizer ? 'organizing' : 'participating'}`}><RoleIcon size={15} aria-hidden="true" /> {event.isOrganizer ? 'Organizing' : 'Participating'}</span>
          {event.status === 'scheduled' && <RegistrationBadge state={event.registrationState} showIcon />}
        </div>
      </div>
      <EventActions event={event} onView={onView} onInvite={onInvite} onWishlist={onWishlist} />
      <dl className="workspace-event-facts">
        <div><dt className="visually-hidden">Budget</dt><dd><Gift size={19} aria-hidden="true" /> {formatBudget(event.budget)}</dd></div>
        <div><dt className="visually-hidden">Draw date</dt><dd><CalendarDays size={19} aria-hidden="true" /> <time dateTime={event.drawDate}>{formatDrawDate(event.drawDate)}</time></dd></div>
        <div><dt className="visually-hidden">Participants</dt><dd><Users size={19} aria-hidden="true" /> {event.participants}</dd></div>
      </dl>
      <Button className="workspace-event-view" onClick={() => onView(event.id)} aria-label={`View ${event.name}`} title="View event"><ArrowRight size={22} aria-hidden="true" /></Button>
    </article>
  );
}

export function MyEventsPage({ events, loading, loaded, feedback, onCreate, onInvite, onView, onWishlist }: MyEventsProps) {
  const [filter, setFilter] = useState<EventFilter>('all');
  const [search, setSearch] = useState('');
  const categories = {
    all: events,
    organizing: events.filter((event) => event.isOrganizer && !isPast(event)),
    participating: events.filter((event) => !event.isOrganizer && !isPast(event)),
    past: events.filter(isPast),
  };
  const query = search.trim().toLowerCase();
  const visibleEvents = categories[filter].filter((event) => event.name.toLowerCase().includes(query));

  function clearFilters() {
    setFilter('all');
    setSearch('');
  }

  return (
    <section className="workspace-page my-events-page content-width" aria-labelledby="my-events-heading">
      <header className="workspace-header">
        <div className="my-events-intro">
          <h1 id="my-events-heading"><span className="my-events-title-icon"><CalendarDays aria-hidden="true" /></span> My Events</h1>
          <p>Organize your gift exchanges and keep track of every celebration.</p>
        </div>
        <div className="workspace-actions">
          <Button className="button button-primary" onClick={onCreate}><Plus size={22} /> Create Event</Button>
          <Button className="button button-secondary" onClick={() => onInvite()}><Link2 size={20} /> Invite Friends</Button>
        </div>
      </header>
      <div className="my-events-toolbar">
        <div className="my-events-filters" role="group" aria-label="Filter events">
          {filters.map(({ key, label, Icon }) => (
            <Button key={key} className={`my-events-filter${filter === key ? ' my-events-filter-active' : ''}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {Icon && <Icon size={19} aria-hidden="true" />} <span>{label}</span>
              <span className="my-events-filter-count">{loaded ? categories[key].length : <Skeleton className="my-events-count-skeleton" />}</span>
            </Button>
          ))}
        </div>
        <label className="my-events-search">
          <Search size={22} aria-hidden="true" />
          <span className="visually-hidden">Search events</span><input type="search" value={search} placeholder="Search events…" onChange={(event) => setSearch(event.target.value)} />
        </label>
      </div>
      <section className="workspace-events" aria-labelledby="all-events-heading" aria-busy={loading}>
        <header className="section-heading"><h2 id="all-events-heading"><Gift aria-hidden="true" /> Your Gift Exchanges</h2></header>
        {feedback}
        {loaded && <p role="status" className="visually-hidden">{visibleEvents.length} {visibleEvents.length === 1 ? 'event' : 'events'} shown</p>}
        {loading ? <div className="workspace-event-grid" aria-hidden="true">
          {Array.from({ length: 4 }, (_, index) => <article className="workspace-event-card workspace-event-skeleton" key={index}>
            <Skeleton className="workspace-event-cover" /><div className="workspace-event-summary"><Skeleton className="workspace-event-skeleton-title" /><Skeleton className="workspace-event-skeleton-line" /></div>
            <Skeleton className="workspace-event-skeleton-facts" /><Skeleton className="workspace-event-skeleton-action" />
          </article>)}
        </div> : visibleEvents.length > 0 ? (
          <div className="workspace-event-grid">
            {visibleEvents.map((event) => <EventCard key={event.id} event={event} onView={onView} onInvite={onInvite} onWishlist={onWishlist} />)}
          </div>
        ) : loaded && (events.length === 0 ? (
          <div className="workspace-card workspace-empty"><span className="workspace-empty-icon"><CalendarDays size={31} /></span><h3>No gift exchanges yet</h3><p>Create an event or join one through a friend's invitation link.</p><Button className="button button-primary" onClick={onCreate}><Plus size={20} /> Create your first event</Button></div>
        ) : (
          <div className="workspace-card workspace-empty"><span className="workspace-empty-icon"><Search size={31} /></span><h3>No matching events</h3><p>Try a different search or event filter.</p><Button className="button button-secondary" onClick={clearFilters}>Clear filters</Button></div>
        ))}
      </section>
    </section>
  );
}
