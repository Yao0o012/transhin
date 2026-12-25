import { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Brand } from '../../ui/Brand';
import languages from '../../assets/languages.svg';
import '../../ui/styles.css';

const sections = [
  { id: 'models', title: 'Models', icon: 'm12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5' },
  { id: 'privacy', title: 'Privacy', icon: 'm12 3 8 3v5q0 6-8 10-8-4-8-10V6z M9 12l2 2 4-5' },
];

function Models() {
  return (
    <div className="panel px-8 py-10 text-center">
      <img className="mx-auto" src={languages} width="224" height="108" alt="" />
      <h2 className="mt-3 text-lg font-semibold">No models configured</h2>
      <p className="mx-auto mt-2 max-w-sm leading-relaxed text-muted">
        To connect a model, you’ll need its service URL, model ID and an API key if your provider requires one.
      </p>
    </div>
  );
}

function Privacy() {
  return (
    <div className="panel space-y-6 p-7 leading-relaxed">
      <section>
        <h2 className="font-semibold">When text leaves your browser</h2>
        <p className="mt-1 text-muted">
          Opening the panel or browsing a page sends no text. When you start a translation,
          Transhin sends the text directly to your chosen model provider.
        </p>
      </section>
      <section>
        <h2 className="font-semibold">Local storage</h2>
        <p className="mt-1 text-muted">
          Model settings and API keys stay in this Chrome profile. Keys are stored unencrypted
          and aren’t synced across devices.
        </p>
      </section>
    </div>
  );
}

function Settings() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const current = sections.find(section => '#' + section.id === hash) ?? sections[0]!;

  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-6 py-10 sm:grid-cols-[190px_1fr] lg:gap-16 lg:py-16">
      <aside>
        <div className="px-3"><Brand /></div>
        <nav aria-label="Settings" className="mt-8 flex flex-wrap gap-1 sm:flex-col">
          {sections.map(({ id, title, icon }) => (
            <a key={id} href={'#' + id} aria-current={current.id === id ? 'page' : undefined}
              className="flex items-center gap-3 rounded-xl px-3 py-3 font-medium text-muted hover:bg-surface
                aria-[current]:bg-tint aria-[current]:text-accent">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"
                stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={icon} />
              </svg>
              {title}
            </a>
          ))}
        </nav>
      </aside>
      <main className="min-w-0">
        <h1 className="mb-7 text-2xl font-bold tracking-tight">{current.title}</h1>
        {current.id === 'models' ? <Models /> : <Privacy />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Settings />);
