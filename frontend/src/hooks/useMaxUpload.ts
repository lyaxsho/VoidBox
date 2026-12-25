import { useEffect, useState } from 'react';
import { BASE_URL } from '../lib/api';

/** The biggest file this server takes, in bytes. 8 GB, the default, until it has answered. */
export function useMaxUpload() {
  const [bytes, setBytes] = useState(8 * 1024 ** 3);
  useEffect(() => {
    let gone = false;
    fetch(BASE_URL + '/limits').then((r) => (r.ok ? r.json() : null))
      .then((l) => { if (l?.maxUploadBytes && !gone) setBytes(l.maxUploadBytes); }).catch(() => {});
    return () => { gone = true; };
  }, []);
  return bytes;
}

/** The same in words: "8 GB". */
export function useMaxUploadText() {
  const gb = useMaxUpload() / 1024 ** 3;
  return `${Number(gb.toFixed(1))} GB`;
}
