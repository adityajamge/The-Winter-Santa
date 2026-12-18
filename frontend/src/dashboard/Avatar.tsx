import { useState } from 'react';

export function Avatar({ src, initials, loading = false }: { src?: string; initials: string; loading?: boolean }) {
  const [loadedSource, setLoadedSource] = useState<string>();
  const [failedSource, setFailedSource] = useState<string>();
  const showImage = Boolean(src && failedSource !== src && !loading);
  const imageLoading = showImage && loadedSource !== src;

  return (
    <span className={`avatar${loading || imageLoading ? ' loading-skeleton' : ''}`} aria-hidden="true">
      {showImage ? <img key={src} src={src} alt="" className={imageLoading ? 'avatar-image-loading' : 'avatar-image-ready'} onLoad={() => setLoadedSource(src)} onError={() => setFailedSource(src)} /> : !loading && <span className="data-reveal">{initials}</span>}
    </span>
  );
}
