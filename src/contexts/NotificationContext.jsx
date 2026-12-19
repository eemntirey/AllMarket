// src/contexts/NotificationContext.jsx

import React, { createContext, useState, useContext, useEffect, useCallback } from 'react';
import { notificationService } from '../services/api';
import { useAuth } from './AuthContext';

const NotificationContext = createContext();

export const useNotifications = () => {
    const context = useContext(NotificationContext);
    if (!context) {
        throw new Error('useNotifications must be used within a NotificationProvider');
    }
    return context;
};

export const NotificationProvider = ({ children }) => {
    const { isAuthenticated } = useAuth();
    const [notifications, setNotifications] = useState([]);
    const [loading, setLoading] = useState(false);

    const load = useCallback(async () => {
        if (!isAuthenticated) {
            setNotifications([]);
            setLoading(false);
            return;
        }
        setLoading(true);
        try {
            const res = await notificationService.getAll();
            const data = res?.data?.notifications || res?.data?.items || res?.data || [];
            setNotifications(Array.isArray(data) ? data : []);
        } catch {
            setNotifications([]);
        } finally {
            setLoading(false);
        }
    }, [isAuthenticated]);

    useEffect(() => {
        const handleLogout = () => {
            setNotifications([]);
            setLoading(false);
        };
        window.addEventListener('auth:logout', handleLogout);

        if (isAuthenticated) {
            load();
        } else {
            setNotifications([]);
            setLoading(false);
        }

        return () => {
            window.removeEventListener('auth:logout', handleLogout);
        };
    }, [isAuthenticated, load]);

    // Polling léger (30s) uniquement lorsque l'utilisateur est authentifié.
    useEffect(() => {
        if (!isAuthenticated) return undefined;
        const interval = setInterval(() => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                load();
            }
        }, 30000);
        return () => clearInterval(interval);
    }, [isAuthenticated, load]);

    const addNotification = useCallback(async (notification) => {
        try {
            const res = await notificationService.create(notification);
            const created = res?.data || notification;
            setNotifications((prev) => [created, ...prev]);
            return created;
        } catch {
            const fallback = {
                id: Date.now(),
                title: notification.title || 'Notification',
                message: notification.message || '',
                type: notification.type || 'info',
                read: false,
                read_at: null,
                link: notification.link || null,
                user_id: notification.user_id || null,
                tenant_id: notification.tenant_id || null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                is_active: true,
            };
            setNotifications((prev) => [fallback, ...prev]);
            return fallback;
        }
    }, []);

    const markAsRead = useCallback(async (id) => {
        setNotifications((prev) =>
            prev.map((n) =>
                n.id === id ? { ...n, read: true, read_at: n.read_at || new Date().toISOString() } : n
            )
        );
        try {
            await notificationService.markAsRead(id);
        } catch {
            // silent fallback
        }
    }, []);

    const markAllAsRead = useCallback(async () => {
        setNotifications((prev) =>
            prev.map((n) => ({ ...n, read: true, read_at: n.read_at || new Date().toISOString() }))
        );
        try {
            await notificationService.markAllAsRead();
        } catch {
            // silent fallback
        }
    }, []);

    const removeNotification = useCallback(async (id) => {
        setNotifications((prev) => prev.filter((n) => n.id !== id));
        try {
            await notificationService.delete(id);
        } catch {
            // silent fallback
        }
    }, []);

    const unreadCount = notifications.filter((n) => !n.read).length;

    const value = {
        notifications,
        loading,
        unreadCount,
        addNotification,
        markAsRead,
        markAllAsRead,
        removeNotification,
        refresh: load,
    };

    return (
        <NotificationContext.Provider value={value}>
            {children}
        </NotificationContext.Provider>
    );
};
