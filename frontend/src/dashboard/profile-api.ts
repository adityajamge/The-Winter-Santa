import { Amplify } from 'aws-amplify';
import { fetchUserAttributes, type FetchUserAttributesOutput } from 'aws-amplify/auth';
import { downloadData, list, remove, uploadData } from 'aws-amplify/storage';
import { useEffect, useState } from 'react';

function photoFolder({ identityId }: { identityId?: string }) {
  if (!identityId) throw new Error('Your photo storage session is unavailable.');
  return `profile-photos/${identityId}/`;
}

const photoPath = (identity: { identityId?: string }) => `${photoFolder(identity)}avatar`;
export const photoStorageConfigured = Boolean(Amplify.getConfig().Storage?.S3?.bucket);
export const photoMaxBytes = 5 * 1024 * 1024;
export const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];

async function loadPhoto() {
  const files = await list({ path: photoFolder, options: { listAll: true } });
  const avatar = files.items.find((item) => item.path.endsWith('/avatar'));
  if (!avatar) return null;
  return (await downloadData({ path: photoPath }).result).body.blob();
}

export async function savePhoto(file: File) {
  if (!photoTypes.includes(file.type)) throw new Error('Choose a JPG, PNG or WebP image.');
  if (file.size === 0 || file.size > photoMaxBytes) throw new Error('Choose an image smaller than 5 MB.');
  await uploadData({ path: photoPath, data: file, options: { contentType: file.type } }).result;
}

export async function deletePhoto() {
  await remove({ path: photoPath });
}

export function legacyPhotoUrl(picture?: string) {
  if (!picture) return undefined;
  try {
    const url = new URL(picture);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function useAccountProfile(signedIn: boolean) {
  const [attributes, setAttributes] = useState<FetchUserAttributesOutput>();
  const [attributesError, setAttributesError] = useState(false);
  const [profileRefresh, setProfileRefresh] = useState(0);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string>();
  const [photoState, setPhotoState] = useState<'loading' | 'ready' | 'error' | 'unavailable'>(photoStorageConfigured && signedIn ? 'loading' : 'unavailable');
  const [photoRefresh, setPhotoRefresh] = useState(0);

  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    fetchUserAttributes().then((result) => {
      if (current) setAttributes(result);
    }).catch(() => {
      if (current) setAttributesError(true);
    });
    return () => { current = false; };
  }, [signedIn, profileRefresh]);

  useEffect(() => {
    if (!signedIn || !photoStorageConfigured) return;
    let current = true;
    loadPhoto().then((result) => {
      if (!current) return;
      setPhoto(result);
      setPhotoState('ready');
    }).catch(() => {
      if (current) setPhotoState('error');
    });
    return () => { current = false; };
  }, [signedIn, photoRefresh]);

  useEffect(() => {
    if (!photo) {
      setPhotoUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function retryProfile() {
    setAttributesError(false);
    setProfileRefresh((value) => value + 1);
  }

  function retryPhoto() {
    setPhotoState('loading');
    setPhotoRefresh((value) => value + 1);
  }

  const attributesLoading = signedIn && !attributes && !attributesError;
  const photoLoading = signedIn && (photoState === 'loading' || Boolean(photo && !photoUrl));
  const attributesRetrying = attributesLoading && profileRefresh > 0;
  const photoRetrying = photoState === 'loading' && photoRefresh > 0;

  return { attributes, setAttributes, attributesError, attributesLoading, attributesRetrying, retryProfile, photo, photoUrl, setPhoto, photoState, photoLoading, photoRetrying, retryPhoto };
}

export type AccountProfile = ReturnType<typeof useAccountProfile>;
