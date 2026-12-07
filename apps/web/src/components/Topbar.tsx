import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { getUser } from '../lib/user.js';

interface TopbarProps {
  title?: string;
  inline?: ReactNode;
  actions?: ReactNode;
}

export function Topbar({ title, inline, actions }: TopbarProps) {
  async function logout() {
    try {
      await api.logout();
    } catch {
      // Local logout still succeeds if the server is unreachable.
    } finally {
      window.dispatchEvent(new Event('eventlab:unauthorized'));
    }
  }

  return (
    <header className="topbar">
      <Link className="topbar__brand" to="/">
        <span className="topbar__title">EventLab</span>
      </Link>
      {inline ?? <span className="topbar__subtitle">{title ?? 'дискретно-событийное моделирование ЯГТУ лучший'}</span>}
      <div className="topbar__actions">
        {actions}
        {getUser() ? (
          <>
            <span className="topbar__user" title={getUser()?.email}>{getUser()?.name}</span>
            <button className="button topbar__logout" type="button" onClick={() => void logout()}>Выйти</button>
          </>
        ) : null}
      </div>
    </header>
  );
}
