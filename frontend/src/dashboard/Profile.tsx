import { Button } from '../components/Button';
import { Camera, Check, Clock3, Globe2, LogOut, Mail, MapPin, Pencil, Phone, Trash2, UserRound } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { confirmUserAttribute, deleteUserAttributes, fetchUserAttributes, sendUserAttributeVerificationCode, updateUserAttributes, type FetchUserAttributesOutput } from 'aws-amplify/auth';
import { deletePhoto, legacyPhotoUrl, photoTypes, savePhoto, type AccountProfile } from './profile-api';
import { Avatar } from './Avatar';
import { ProfileLoading } from './Loading';

const profileFields = [
  { key: 'given_name', label: 'First name', required: true, autoComplete: 'given-name', icon: UserRound },
  { key: 'family_name', label: 'Last name', required: true, autoComplete: 'family-name', icon: UserRound },
  { key: 'email', label: 'Email address', required: true, type: 'email', autoComplete: 'email', icon: Mail },
  { key: 'phone_number', label: 'Phone number', type: 'tel', autoComplete: 'tel', icon: Phone },
  { key: 'custom:city', label: 'City', autoComplete: 'address-level2', icon: MapPin },
  { key: 'custom:country', label: 'Country', autoComplete: 'country-name', icon: Globe2 },
] as const;

const defaultTimeZone = 'Asia/Kolkata';
const timeZones = [defaultTimeZone, ...Intl.supportedValuesOf('timeZone').filter((zone) => zone !== defaultTimeZone && zone !== 'Asia/Calcutta')];
function displayError(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function PhotoEditor({ account, name, initials, onSignOut, signingOut }: { account: AccountProfile; name: string; initials: string; onSignOut: () => void; signingOut: boolean }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadTrigger = useRef<'camera' | 'upload'>('upload');
  const [busyAction, setBusyAction] = useState<'camera' | 'upload' | 'remove'>();
  const busy = Boolean(busyAction) || signingOut;
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const legacyUrl = legacyPhotoUrl(account.attributes?.picture);
  const source = account.photoUrl ?? legacyUrl;

  async function upload(file: File) {
    if (busy) return;
    setBusyAction(uploadTrigger.current);
    setError('');
    setFeedback('');
    try {
      await savePhoto(file);
      account.setPhoto(file);
      setFeedback('Profile photo saved.');
    } catch (failure) {
      setError(displayError(failure, 'Could not upload your photo.'));
    } finally {
      setBusyAction(undefined);
    }
  }

  async function clearPhoto() {
    if (busy) return;
    setBusyAction('remove');
    setError('');
    setFeedback('');
    try {
      if (account.attributes?.picture) {
        await deleteUserAttributes({ userAttributeKeys: ['picture'] });
        account.setAttributes((current) => current ? { ...current, picture: undefined } : current);
      }
      if (account.photo) await deletePhoto();
      account.setPhoto(null);
      setFeedback('Profile photo removed.');
    } catch (failure) {
      setError(displayError(failure, 'Could not remove your photo.'));
    } finally {
      setBusyAction(undefined);
    }
  }

  function choosePhoto(trigger: 'camera' | 'upload') {
    uploadTrigger.current = trigger;
    fileInput.current?.click();
  }

  return (
    <div className="account-identity">
      <input ref={fileInput} type="file" accept={photoTypes.join(',')} hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void upload(file);
      }} />
      <div className="account-identity-row">
        <div className="account-avatar-wrap">
          <Avatar src={source} initials={initials} loading={account.photoLoading} />
          <Button type="button" className="account-camera" aria-label={source ? 'Change profile photo' : 'Upload profile photo'} title={source ? 'Change profile photo' : 'Upload profile photo'} disabled={busy || account.photoState !== 'ready'} loading={busyAction === 'camera'} loadingLabel="Uploading profile photo" onClick={() => choosePhoto('camera')}><Camera size={19} /></Button>
        </div>
        <div className="account-name">
          <div className="account-name-line"><h2>{name}</h2>
            {account.attributes?.email_verified === 'true' && <span className="account-verified"><Check size={16} /> Email verified</span>}
          </div>
          {account.attributes?.email !== name && <p>{account.attributes?.email}</p>}
        </div>
        <div className="account-photo-controls">
          <div className="account-identity-actions">
            <Button type="button" className="button button-primary" disabled={busy || account.photoState !== 'ready'} loading={busyAction === 'upload'} loadingLabel="Uploading profile photo" onClick={() => choosePhoto('upload')}><Camera size={21} /> {source ? 'Change photo' : 'Upload photo'}</Button>
            <Button type="button" className="button button-secondary" disabled={busy} loading={signingOut} loadingLabel="Signing out" onClick={onSignOut}><LogOut size={20} /> Sign out</Button>
          </div>
          <div className="account-photo-meta">
            <span>JPG, PNG or WebP · Up to 5 MB</span>
            {source && <Button type="button" className="text-button" disabled={busy || account.photoState === 'loading' || account.photoState === 'error'} loading={busyAction === 'remove'} loadingLabel="Removing profile photo" onClick={clearPhoto}><Trash2 size={15} /> Remove photo</Button>}
          </div>
          {account.photoState === 'loading' && !account.photoRetrying && <p role="status" className="account-photo-message field-hint">Loading your photo…</p>}
          {account.photoState === 'unavailable' && <p className="account-photo-message field-hint">Photo uploads aren't available yet.</p>}
          {(account.photoState === 'error' || account.photoRetrying) && <div className="account-photo-message"><p className={account.photoRetrying ? 'field-hint' : 'form-error'} role={account.photoRetrying ? 'status' : 'alert'}>{account.photoRetrying ? 'Retrying photo…' : 'Could not load your saved photo.'}</p><Button type="button" className="text-button" loading={account.photoRetrying} loadingLabel="Retrying photo" onClick={account.retryPhoto}>Try again</Button></div>}
          {error && <p role="alert" className="account-photo-message form-error">{error}</p>}
          {feedback && <p role="status" className="account-photo-message account-success">{feedback}</p>}
        </div>
      </div>
    </div>
  );
}

function ProfileDetails({ attributes, onSave }: { attributes: FetchUserAttributesOutput; onSave: (value: FetchUserAttributesOutput) => void }) {
  const [draft, setDraft] = useState<FetchUserAttributesOutput & { zoneinfo: string }>(() => ({ ...attributes, zoneinfo: attributes.zoneinfo || defaultTimeZone }));
  const [busyAction, setBusyAction] = useState<'save' | 'confirm' | 'send'>();
  const busy = Boolean(busyAction);
  const [editing, setEditing] = useState(false);
  const [pendingEmailVerification, setPendingEmailVerification] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || pendingEmailVerification) return;
    setBusyAction('save');
    setError('');
    setFeedback('');
    try {
      if (!draft.given_name?.trim() || !draft.family_name?.trim()) throw new Error('Enter your first and last names.');
      const keys = [...profileFields.map((field) => field.key), 'zoneinfo'] as const;
      const changes: FetchUserAttributesOutput = {};
      for (const key of keys) {
        const value = draft[key]?.trim() ?? '';
        if (value !== (attributes[key] ?? '')) changes[key] = value;
      }
      if (!Object.keys(changes).length) {
        setFeedback('Your profile is up to date.');
        setEditing(false);
        return;
      }
      const result = await updateUserAttributes({ userAttributes: changes });
      const verification = result.email?.nextStep.updateAttributeStep === 'CONFIRM_ATTRIBUTE_WITH_CODE';
      setPendingEmailVerification(verification);
      const updated = await fetchUserAttributes();
      onSave(updated);
      if (!verification) setEditing(false);
      setFeedback(verification ? 'Confirm your updated email address using the code sent to you.' : 'Profile saved.');
    } catch (failure) {
      setError(displayError(failure, 'Could not save your profile.'));
    } finally {
      setBusyAction(undefined);
    }
  }

  async function verifyEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    setBusyAction('confirm');
    setError('');
    setFeedback('');
    try {
      await confirmUserAttribute({ userAttributeKey: 'email', confirmationCode: code });
      onSave(await fetchUserAttributes());
      setPendingEmailVerification(false);
      setEditing(false);
      setFeedback('Email address verified.');
    } catch (failure) {
      setError(displayError(failure, 'Could not verify your email address.'));
    } finally {
      setBusyAction(undefined);
    }
  }

  async function sendEmailCode() {
    if (busy) return;
    setBusyAction('send');
    setError('');
    setFeedback('');
    try {
      await sendUserAttributeVerificationCode({ userAttributeKey: 'email' });
      setPendingEmailVerification(true);
      setFeedback('A verification code has been sent.');
    } catch (failure) {
      setError(displayError(failure, 'Could not send a verification code.'));
    } finally {
      setBusyAction(undefined);
    }
  }

  const unverifiedEmail = Boolean(attributes.email && attributes.email_verified !== 'true' && !pendingEmailVerification);

  function startEditing() {
    setDraft({ ...attributes, zoneinfo: attributes.zoneinfo || defaultTimeZone });
    setError('');
    setFeedback('');
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setError('');
    setFeedback('');
  }

  function fieldInput(field: typeof profileFields[number]) {
    return (
      <label key={field.key}><span className="account-field-label">{field.label}{'required' in field ? '' : <small>Optional</small>}</span>
        <input name={field.key} type={'type' in field ? field.type : 'text'} autoComplete={field.autoComplete} maxLength={256} required={'required' in field}
          autoFocus={field.key === 'given_name'}
          pattern={field.key === 'phone_number' ? '\\+[1-9][0-9]{6,14}' : undefined} placeholder={field.key === 'phone_number' ? '+919876543210' : undefined}
          disabled={busy || pendingEmailVerification} value={draft[field.key] ?? ''} onChange={(event) => setDraft((current) => ({ ...current, [field.key]: event.target.value }))} />
      </label>
    );
  }

  function fieldValue(field: typeof profileFields[number]) {
    const value = attributes[field.key];
    const Icon = field.icon;
    return (
      <div className="account-info-field" key={field.key} data-field={field.key}>
        <dt><span className="account-field-icon"><Icon size={22} aria-hidden="true" /></span>{field.label}</dt>
        <dd className={value ? undefined : 'account-info-empty'}>{value || 'Not set'}
          {field.key === 'email' && attributes.email_verified === 'true' && <span className="account-verified account-verified-small"><Check size={13} /> Verified</span>}
        </dd>
      </div>
    );
  }

  return (
    <section className="account-card account-details" aria-labelledby="details-heading">
      <header className="account-details-heading">
        <h2 id="details-heading"><UserRound size={29} /> Personal information</h2>
        {!editing && <Button type="button" className="account-edit-button" disabled={busy || pendingEmailVerification} onClick={startEditing}><Pencil size={19} /> Edit profile</Button>}
      </header>
      {editing ? <form className="panel-form account-form" onSubmit={save}>
        <div className="form-grid">
          {profileFields.map(fieldInput)}
          <label className="account-wide-field">Time zone
            <select value={draft.zoneinfo} disabled={busy || pendingEmailVerification} onChange={(event) => setDraft((current) => ({ ...current, zoneinfo: event.target.value }))}>
              {!timeZones.includes(draft.zoneinfo) && <option value={draft.zoneinfo}>{draft.zoneinfo}</option>}
              {timeZones.map((zone) => <option key={zone} value={zone}>{zone === defaultTimeZone ? 'India Standard Time (Asia/Kolkata)' : zone.replaceAll('_', ' ')}</option>)}
            </select>
          </label>
        </div>
        <div className="account-form-actions">
          <Button className="button button-secondary" type="button" disabled={busy || pendingEmailVerification} onClick={cancelEditing}>Cancel</Button>
          <Button className="button button-primary" type="submit" disabled={busy || pendingEmailVerification} loading={busyAction === 'save'} loadingLabel="Saving profile"><Check size={18} /> Save changes</Button>
        </div>
      </form> : <>
        <dl className="account-info-grid">
          {profileFields.map(fieldValue)}
          <div className="account-info-field account-wide-field"><dt><span className="account-field-icon"><Clock3 size={22} aria-hidden="true" /></span>Time zone</dt><dd className={attributes.zoneinfo ? undefined : 'account-info-empty'}>{attributes.zoneinfo === defaultTimeZone ? 'India Standard Time (Asia/Kolkata)' : attributes.zoneinfo?.replaceAll('_', ' ') || 'Not set'}</dd></div>
        </dl>
        {unverifiedEmail && <Button type="button" className="text-button" disabled={busy} loading={busyAction === 'send'} loadingLabel="Sending verification code" onClick={sendEmailCode}>Verify email address</Button>}
      </>}
      {pendingEmailVerification && (
        <form className="panel-form account-card account-verification" onSubmit={verifyEmail}>
          <label>Email verification code<input name="code" inputMode="numeric" autoComplete="one-time-code" required disabled={busy} /></label>
          <div className="account-form-actions">
            <Button className="button button-primary button-small" type="submit" disabled={busy} loading={busyAction === 'confirm'} loadingLabel="Confirming email code">Confirm code</Button>
            <Button className="text-button" type="button" disabled={busy} loading={busyAction === 'send'} loadingLabel="Resending email code" onClick={sendEmailCode}>Resend code</Button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="form-error">{error}</p>}
      {feedback && <p role="status" className="account-success">{feedback}</p>}
    </section>
  );
}

function ProfileCompleteness({ account }: { account: AccountProfile }) {
  const attributes = account.attributes;
  const steps = [
    { label: 'Verify your email', complete: attributes?.email_verified === 'true' },
    { label: 'Add your name', complete: Boolean(attributes?.given_name && attributes?.family_name) },
    { label: 'Add a phone number', complete: Boolean(attributes?.phone_number) },
    { label: 'Add a profile photo', complete: Boolean(account.photo || legacyPhotoUrl(attributes?.picture)) },
    { label: 'Set location and time zone', complete: Boolean(attributes?.['custom:city'] && attributes?.['custom:country'] && attributes?.zoneinfo) },
  ];
  const percent = Math.round(steps.filter((step) => step.complete).length / steps.length * 100);
  return (
    <aside className="account-card account-completeness" aria-labelledby="completeness-heading">
      <header className="account-completeness-heading">
        <div className="account-progress" role="progressbar" aria-label="Profile completeness" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} style={{ background: `conic-gradient(#158645 ${percent}%, #d9e0ed 0)` }}><span>{percent}%</span></div>
        <div><h2 id="completeness-heading">Profile completeness</h2><p>{percent === 100 ? 'Your profile is complete.' : 'Complete your profile for a personal gifting experience.'}</p></div>
      </header>
      <ul className="account-checklist">
        {steps.map((step) => <li key={step.label}><span className={`account-step ${step.complete ? 'account-step-complete' : ''}`} aria-hidden="true">{step.complete && <Check size={17} />}</span><span>{step.label}</span>{step.complete && <span className="account-check-label" aria-label="Completed"><Check size={20} /></span>}</li>)}
      </ul>
    </aside>
  );
}

export function ProfilePage({ account, name, initials, onSignOut, signingOut = false }: { account: AccountProfile; name: string; initials: string; onSignOut?: () => void; signingOut?: boolean }) {
  if (account.attributesLoading && !account.attributesRetrying) return <ProfileLoading />;

  return (
    <section className="account-page content-width" aria-labelledby="profile-heading">
      <div className="account-banner">
        <header className="account-cover"><h1 id="profile-heading">My Profile</h1><p>Manage your account, personal details, and preferences.</p></header>
        {onSignOut && <PhotoEditor account={account} name={name} initials={initials} onSignOut={onSignOut} signingOut={signingOut} />}
      </div>
      {onSignOut ? (
        <div className="account-content">
          <div className="account-tab-rail"><span className="account-current-tab"><UserRound size={23} /> Account Details</span></div>
          {account.attributes ? <div className="account-details-grid"><ProfileDetails attributes={account.attributes} onSave={account.setAttributes} /><ProfileCompleteness account={account} /></div> : (
            <section className="account-card" aria-live="polite">
              {account.attributesError || account.attributesRetrying ? <><p className={account.attributesRetrying ? 'field-hint' : 'form-error'}>{account.attributesRetrying ? 'Retrying account information…' : 'Could not load your account information.'}</p><Button type="button" className="text-button" loading={account.attributesRetrying} loadingLabel="Retrying account information" onClick={account.retryProfile}>Try again</Button></> : <p>Loading your account information…</p>}
            </section>
          )}
        </div>
      ) : <div className="account-card"><p>Sign in with Cognito to update your account.</p></div>}
    </section>
  );
}
