import { useCallback, useEffect, useRef, useState } from 'react';
import { settingsApi } from './api';

export function useModelConnectionTest(onTested: () => void) {
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const clear = useCallback(() => {
    setNotice('');
    setError('');
  }, []);

  const test = useCallback(async () => {
    if (testing) return;
    setTesting(true);
    setNotice('');
    setError('');
    try {
      const result = await settingsApi.testModelConnection();
      if (!mounted.current) {
        onTested();
        return;
      }
      if (result.status === 'ready') setNotice(result.detail);
      else setError(result.detail);
      onTested();
    } catch (err) {
      if (!mounted.current) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Could not test the model connection.',
      );
    } finally {
      if (mounted.current) setTesting(false);
    }
  }, [onTested, testing]);

  return { testing, notice, error, test, clear };
}
