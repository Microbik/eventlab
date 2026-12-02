import { useState, type FormEvent } from 'react';
import { ApiError, api } from '../lib/api.js';
import type { SessionUser } from '../lib/user.js';

export function LoginPage({ onAuthed }: { onAuthed: (user: SessionUser) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = mode === 'login'
        ? await api.login({ email: email.trim(), password })
        : await api.register({ name: name.trim(), email: email.trim(), password });
      onAuthed(user);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Не удалось выполнить вход');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app">
      <main className="page page--tint">
        <form className="card stack auth-card" onSubmit={submit}>
          <div>
            <h1 className="section-title">EventLab</h1>
            <p className="muted">Войдите, чтобы увидеть свои проекты моделирования.</p>
          </div>

          <div className="row">
            <button className={`button ${mode === 'login' ? 'button--active' : 'button--ghost'}`} type="button" onClick={() => setMode('login')}>Вход</button>
            <button className={`button ${mode === 'register' ? 'button--active' : 'button--ghost'}`} type="button" onClick={() => setMode('register')}>Регистрация</button>
          </div>

          {mode === 'register' ? (
            <div>
              <label className="label" htmlFor="auth-name">Имя</label>
              <input id="auth-name" className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Как вас зовут" />
            </div>
          ) : null}

          <div>
            <label className="label" htmlFor="auth-email">Почта</label>
            <input id="auth-email" className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
          </div>

          <div>
            <label className="label" htmlFor="auth-password">Пароль</label>
            <input id="auth-password" className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>

          {error ? <p className="error-text">{error}</p> : null}

          <button className="button button--primary" type="submit" disabled={busy || !email.trim() || !password || (mode === 'register' && (password.length < 8 || name.trim().length < 2))}>
            {busy ? 'Подождите...' : mode === 'login' ? 'Войти' : 'Создать аккаунт'}
          </button>
          <p className="auth-demo">Демо-доступ: demo@eventlab.local / demo1234</p>
        </form>
      </main>
    </div>
  );
}
