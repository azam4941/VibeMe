import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationContext';
import { Flame, Heart, MessageCircle, User, Bell } from 'lucide-react';
import './Layout.css';

export default function Layout() {
  const { user } = useAuth();
  const { unreadChatCount, unreadNotifCount } = useNotifications();
  const location = useLocation();

  const hideNav = ['/video-call'].some(p => location.pathname.startsWith(p)) || location.pathname.startsWith('/chat/');

  return (
    <div className="app-layout">
      <main className="main-content">
        <Outlet />
      </main>

      {!hideNav && (
        <nav className="bottom-nav">
          <NavLink to="/discover" className={({ isActive }) => `bnav-item ${isActive ? 'active' : ''}`}>
            <Flame size={20} />
            <span>Discover</span>
            {location.pathname === '/discover' && <div className="bnav-dot" />}
          </NavLink>
          <NavLink to="/matches" className={({ isActive }) => `bnav-item ${isActive ? 'active' : ''}`}>
            <Heart size={20} />
            <span>Matches</span>
          </NavLink>
          <NavLink to="/chat" className={({ isActive }) => `bnav-item ${isActive ? 'active' : ''}`} style={{ position: 'relative' }}>
            <MessageCircle size={20} />
            <span>Chats</span>
            {unreadChatCount > 0 && <span className="nav-badge">{unreadChatCount > 9 ? '9+' : unreadChatCount}</span>}
          </NavLink>
          <NavLink to="/notifications" className={({ isActive }) => `bnav-item ${isActive ? 'active' : ''}`} style={{ position: 'relative' }}>
            <Bell size={20} />
            <span>Alerts</span>
            {unreadNotifCount > 0 && <span className="nav-badge">{unreadNotifCount > 9 ? '9+' : unreadNotifCount}</span>}
          </NavLink>
          <NavLink to="/profile" className={({ isActive }) => `bnav-item ${isActive ? 'active' : ''}`}>
            <User size={20} />
            <span>Profile</span>
          </NavLink>
        </nav>
      )}

      {/* Incoming call overlay is now handled globally in App.jsx */}
    </div>
  );
}
