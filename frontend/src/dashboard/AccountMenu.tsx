import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { Button, ButtonLink } from '../components/Button';
import { Avatar } from './Avatar';
import { Skeleton } from './Loading';

type AccountMenuProps = {
  name: string;
  initials: string;
  photo?: string;
  nameLoading: boolean;
  photoLoading: boolean;
  profileHref: string;
  onProfileClick: (event: MouseEvent<HTMLAnchorElement>) => void;
  onSignOut?: () => void;
  signingOut: boolean;
};

export function AccountMenu({ name, initials, photo, nameLoading, photoLoading, profileHref, onProfileClick, onSignOut, signingOut }: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    }
    function dismissOnHistoryChange() { setOpen(false); }
    document.addEventListener('pointerdown', dismissOutside);
    window.addEventListener('popstate', dismissOnHistoryChange);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      window.removeEventListener('popstate', dismissOnHistoryChange);
    };
  }, [open]);

  return (
    <div className="profile-menu" ref={container}
      onBlur={(event) => { if (!signingOut && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}>
      <Button type="button" ref={trigger} className="profile-button" aria-label={nameLoading ? 'Account menu, loading account details' : `Account menu, ${name}`} aria-expanded={open} aria-controls={menuId} disabled={signingOut} onClick={() => setOpen((current) => !current)}>
        <Avatar src={photo} initials={initials} loading={nameLoading || photoLoading} />
        <span className="profile-button-label">{nameLoading ? <Skeleton className="profile-name-skeleton" /> : <span className="data-reveal">{name}</span>}</span>
        <ChevronDown size={17} className="profile-menu-chevron" aria-hidden="true" />
      </Button>

      <div id={menuId} className="profile-dropdown" hidden={!open} role="group" aria-label="Account actions">
        <ButtonLink className="profile-dropdown-item" href={profileHref} aria-disabled={signingOut || undefined} tabIndex={signingOut ? -1 : undefined} onClick={(event) => { if (signingOut) { event.preventDefault(); return; } setOpen(false); onProfileClick(event); }}><UserRound size={19} aria-hidden="true" /> My Profile</ButtonLink>
        {onSignOut && <Button type="button" className="profile-dropdown-item profile-dropdown-signout" loading={signingOut} loadingLabel="Signing out" onClick={onSignOut}><LogOut size={19} aria-hidden="true" /> Sign out</Button>}
      </div>
    </div>
  );
}
