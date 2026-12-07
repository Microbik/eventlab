import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, api, type Project } from '../lib/api.js';
import { Topbar } from '../components/Topbar.js';
import { getUserId } from '../lib/user.js';

const dateFormatter = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });

export function ProjectListPage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  async function load() {
    setLoading(true);
    try {
      setProjects(await api.listProjects());
      setError(null);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Не удалось загрузить проекты.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const project = await api.createProject({ name: name.trim(), description: description.trim() });
    navigate(`/projects/${project.id}`);
  }

  async function remove(project: Project) {
    if (!window.confirm(`Удалить проект "${project.name}"?`)) return;
    try {
      await api.deleteProject(project.id);
      setProjects((current) => current.filter((item) => item.id !== project.id));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Не удалось удалить проект.');
    }
  }

  return (
    <div className="app">
      <Topbar />
      <main className="page page--tint">
        <form className="card stack" onSubmit={submit} style={{ marginBottom: 20, maxWidth: 620 }}>
          <h1 className="section-title" style={{ margin: 0 }}>Новый проект</h1>
          <div>
            <label className="label" htmlFor="project-name">Название</label>
            <input id="project-name" className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Например: касса магазина" />
          </div>
          <div>
            <label className="label" htmlFor="project-description">Описание</label>
            <input id="project-description" className="input" value={description} onChange={(event) => setDescription(event.target.value)} />
          </div>
          <div className="row">
            <button className="button button--primary" type="submit" disabled={!name.trim()}>Создать</button>
            <span className="muted">Будет создан пример рабочей модели.</span>
          </div>
        </form>

        <h1 className="section-title">Проекты моделирования</h1>
        {loading ? <p className="muted">Загрузка...</p> : null}
        {error ? <p className="error-text">{error}</p> : null}
        {!loading && !projects.length && !error ? (
          <div className="card" style={{ maxWidth: 620 }}>
            <p>Проектов пока нет. Создайте первый — система добавит рабочую модель «Источник → Очередь → Сервер → Завершение».</p>
          </div>
        ) : null}

        <div className="project-grid">
          {projects.map((project) => (
            <article className="project-card" key={project.id}>
              <div>
                <h3>{project.name}</h3>
                <p>{project.description || 'Без описания'}</p>
              </div>
              <div className="metric-strip">
                <div><strong>{project.graph.nodes.length}</strong><span>блоков</span></div>
                <div><strong>{project.latestMetrics?.completed ?? '—'}</strong><span>обработано</span></div>
                <div><strong>{project.latestMetrics ? `${Math.round(project.latestMetrics.utilization * 100)}%` : '—'}</strong><span>загрузка</span></div>
              </div>
              <div className="row">
                <Link className="button" to={`/projects/${project.id}`}>Модель</Link>
                <Link className="button button--ghost" to={`/projects/${project.id}/code`}>Код</Link>
                <span className="spacer" />
                {project.ownerId === getUserId() ? <button className="button button--small button--danger" type="button" onClick={() => void remove(project)}>Удалить</button> : null}
              </div>
              <span className="muted">Изменён: {dateFormatter.format(new Date(project.updatedAt))}</span>
            </article>
          ))}
        </div>
      </main>
    </div>
  );
}
