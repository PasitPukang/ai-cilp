import { lazy, Suspense, type ReactNode } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './toast';
import { Today } from './pages/Today';
import { Settings } from './pages/Settings';

const icon = (d: ReactNode) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

// The editor pulls in the video player; load it only when an episode is opened.
const EpisodeEditor = lazy(() => import('./pages/EpisodeEditor').then((m) => ({ default: m.EpisodeEditor })));

const NAV: { to: string; label: string; icon: ReactNode }[] = [
  { to: '/', label: 'วันนี้', icon: icon(<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>) },
  { to: '/series', label: 'ซีรีส์', icon: icon(<><rect x="3" y="4" width="18" height="14" rx="2" /><path d="M8 21h8M12 18v3" /></>) },
  { to: '/characters', label: 'ตัวละคร', icon: icon(<><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></>) },
  { to: '/backgrounds', label: 'ฉากหลัง', icon: icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 16l5-5 4 4 3-3 6 6" /></>) },
  { to: '/settings', label: 'ตั้งค่า', icon: icon(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>) },
];

function ComingSoon({ title }: { title: string }) {
  return (
    <div className="page">
      <h1>{title}</h1>
      <div className="card empty">หน้านี้กำลังสร้าง</div>
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <div className="shell">
        <nav className="sidebar" aria-label="เมนูหลัก">
          <div className="brand">🎬 สตูดิโอทำคลิป</div>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              {n.icon}
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <main className="content">
          <Routes>
            <Route path="/" element={<Today />} />
            <Route
              path="/episodes/:id"
              element={
                <Suspense fallback={<div className="page muted">กำลังโหลด…</div>}>
                  <EpisodeEditor />
                </Suspense>
              }
            />
            <Route path="/series" element={<ComingSoon title="ซีรีส์" />} />
            <Route path="/characters" element={<ComingSoon title="ตัวละคร" />} />
            <Route path="/backgrounds" element={<ComingSoon title="ฉากหลัง" />} />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </main>
      </div>
    </ToastProvider>
  );
}
