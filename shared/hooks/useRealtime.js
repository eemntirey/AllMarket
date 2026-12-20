
// shared/hooks/useRealtime.js
// Hook temps-rÃ©el pour les mises Ã  jour (favoris, colonnes, filtres, notifications).
// Utilise le polling par dÃ©faut (via /api/v1/desk/events).
// Support optionnel de WebSocket via socket.io-client si disponible.

import { useState, useEffect, useCallback, useRef } from 'react';
import { syncService } from '../services/api';
import { tokenStore } from '../storage/tokenStore';

const POLL_INTERVAL_MS = 5000;
const USE_WEBSOCKET = false;

export function useRealtime(options = {}) {
  const { onFavoriteUpdate, onColumnUpdate, onFilterUpdate, onNotification, onUserUpdate, onTenantUpdate, pollInterval = POLL_INTERVAL_MS } = options;
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState(null);
  const intervalRef = useRef(null);
  const sinceRef = useRef(Date.now());

  const processEvent = useCallback((event) => {
    setLastEvent(event);
    const entity = event.entity || event.type || '';

    if (entity.includes('favorite') && typeof onFavoriteUpdate === 'function') {
      onFavoriteUpdate(event);
    }
    if (entity.includes('column') && typeof onColumnUpdate === 'function') {
      onColumnUpdate(event);
    }
    if (entity.includes('filter') && typeof onFilterUpdate === 'function') {
      onFilterUpdate(event);
    }
    if (entity.includes('notification') && typeof onNotification === 'function') {
      onNotification(event);
    }
    if (entity.includes('user') && typeof onUserUpdate === 'function') {
      onUserUpdate(event);
    }
    if (entity.includes('tenant') && typeof onTenantUpdate === 'function') {
      onTenantUpdate(event);
    }
  }, [onFavoriteUpdate, onColumnUpdate, onFilterUpdate, onNotification, onUserUpdate, onTenantUpdate]);

  useEffect(() => {
    if (USE_WEBSOCKET && typeof window !== 'undefined') {
      let socket = null;
      try {
        const { io } = require('socket.io-client');
          // A1 : web — withCredentials envoie le cookie HttpOnly au handshake.
          // Electron — le token est dans secureStore et passé via auth dict.
          const token = tokenStore.getAccessToken();
          const isElectron = !!(typeof window !== 'undefined' && window.electron && window.electron.secureStore);
          socket = io(window.location.origin, {
            path: '/socket.io',
            auth: isElectron && token ? { token } : undefined,
            withCredentials: !isElectron,
            transports: ['polling', 'websocket'],
        upgrade: true,
          });

          socket.on('connect', () => setConnected(true));
          socket.on('disconnect', () => setConnected(false));
          socket.on('favorite:updated', (data) => processEvent({ entity: 'favorite', data }));
          socket.on('column:updated', (data) => processEvent({ entity: 'column', data }));
          socket.on('filter:updated', (data) => processEvent({ entity: 'filter', data }));
          socket.on('notification:new', (data) => processEvent({ entity: 'notification', data }));
          socket.on('user:updated', (data) => processEvent({ entity: 'user', data }));
          socket.on('tenant:updated', (data) => processEvent({ entity: 'tenant', data }));
      } catch {
        // socket.io-client non disponible, on utilisera le polling
      }

      return () => {
        if (socket) {
          socket.disconnect();
        }
      };
    }

    return () => {};
  }, [processEvent]);

  useEffect(() => {
    if (USE_WEBSOCKET) return;

    let stopped = false;

    const stopPolling = () => {
      stopped = true;
      setConnected(false);
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };

    const poll = async () => {
      if (stopped) return;
      try {
        const since = sinceRef.current;
        const response = await syncService.events(since);
        const events = response.data?.events || [];
        if (events.length > 0) {
          sinceRef.current = response.data?.now || Date.now();
          events.forEach(processEvent);
        }
        setConnected(true);
      } catch (err) {
        setConnected(false);
        if (err?.response?.status === 401 || err?.response?.status === 403) {
          stopPolling();
        }
      }
    };

    const startPolling = () => {
      if (intervalRef.current) return;
      stopped = false;
      poll();
      intervalRef.current = setInterval(poll, pollInterval);
    };

    const isElectron = !!(typeof window !== 'undefined' && window.electron && window.electron.secureStore);
    if (isElectron && tokenStore.getAccessToken()) {
      startPolling();
    }

    window.addEventListener('auth:login', startPolling);
    window.addEventListener('auth:logout', stopPolling);

    return () => {
      stopPolling();
      window.removeEventListener('auth:login', startPolling);
      window.removeEventListener('auth:logout', stopPolling);
    };
  }, [processEvent, pollInterval]);

  return {
    connected,
    lastEvent,
    reconnect: () => {
      sinceRef.current = Date.now();
    },
  };
}

export default useRealtime;
