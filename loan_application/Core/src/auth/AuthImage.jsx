import { useEffect, useRef } from 'react';
import { useAuthedObjectUrlState } from './useAuthedObjectUrl';

const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** Drop-in <img> for API-served images that require the Bearer token. */
export default function AuthImage({ src, alt = '', ...props }) {
  const { value: resolvedSrc, status } = useAuthedObjectUrlState(src);
  const imageRef = useRef(null);
  const onErrorRef = useRef(props.onError);
  const notifiedErrorRef = useRef(null);

  useEffect(() => {
    onErrorRef.current = props.onError;
  }, [props.onError]);

  useEffect(() => {
    if (status !== 'error' || typeof onErrorRef.current !== 'function') {
      if (status !== 'error') notifiedErrorRef.current = null;
      return;
    }

    const errorKey = String(src || '');
    if (notifiedErrorRef.current === errorKey) return;
    notifiedErrorRef.current = errorKey;

    const target = imageRef.current;
    onErrorRef.current({
      type: 'error',
      target,
      currentTarget: target,
      authenticatedFetchFailed: true,
    });
  }, [src, status]);

  return <img {...props} ref={imageRef} alt={alt} src={resolvedSrc ?? (src ? TRANSPARENT_PIXEL : src)} />;
}
