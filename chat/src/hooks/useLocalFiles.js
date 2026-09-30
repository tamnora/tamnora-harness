import { useState, useCallback } from 'react';
import {
  isLocalFilesSupported,
  getSharedSource,
  pickDirectory,
  setSharedFiles,
  clearSharedSource,
} from '@/lib/localFiles';

/**
 * Exposes the shared local folder state and the picker/clear actions used by
 * the settings UI. The handle/file list itself lives in `lib/localFiles`
 * (session scope).
 */
export function useLocalFiles() {
  const [source, setSource] = useState(() => getSharedSource());
  const [error, setError] = useState(null);

  const pick = useCallback(async () => {
    try {
      // Call the picker before any state update so the user activation is intact.
      const handle = await pickDirectory();
      setError(null);
      setSource({ type: 'directory', name: handle.name });
    } catch (err) {
      if (err?.name !== 'AbortError') {
        const prefix = err?.name ? `[${err.name}] ` : '';
        setError(`${prefix}${err?.message ?? 'No se pudo compartir la carpeta'}`);
      }
    }
  }, []);

  const pickFiles = useCallback((fileList) => {
    const result = setSharedFiles(fileList);
    if (result) {
      setError(null);
      setSource({ type: 'files', name: result.name });
    }
  }, []);

  const clear = useCallback(() => {
    clearSharedSource();
    setSource(null);
    setError(null);
  }, []);

  return {
    supported: isLocalFilesSupported(),
    source,
    name: source?.name ?? null,
    mode: source?.type ?? null,
    error,
    pick,
    pickFiles,
    clear,
  };
}
