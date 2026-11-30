import { useEffect, useState } from 'react';
import { Route, Routes } from 'react-router-dom';
import { ProjectListPage } from './pages/ProjectListPage.js';
import { ProjectEditorPage } from './pages/ProjectEditorPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { getToken, getUser, type SessionUser } from './lib/user.js';

export function App() {
  const [user, setUser] = useState<SessionUser | null>(() => getToken() ? getUser() : null);

  useEffect(() => {
    const onUnauthorized = (): void => setUser(null);
    window.addEventListener('eventlab:unauthorized', onUnauthorized);
    return () => window.removeEventListener('eventlab:unauthorized', onUnauthorized);
  }, []);

  if (!user) return <LoginPage onAuthed={setUser} />;

  return (
    <Routes>
      <Route path="/" element={<ProjectListPage />} />
      <Route path="/projects/:projectId" element={<ProjectEditorPage />} />
      <Route path="/projects/:projectId/code" element={<ProjectEditorPage initialView="code" />} />
      <Route path="*" element={<ProjectListPage />} />
    </Routes>
  );
}
