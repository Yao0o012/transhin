import { createRoot } from 'react-dom/client';
import languages from '../../assets/languages.svg';
import { Brand } from '../../ui/Brand';
import '../../ui/styles.css';

function Popup() {
  return (
    <div className="w-[352px] bg-surface">
      <header className="border-b border-line px-5 py-4">
        <Brand />
      </header>
      <main className="bg-linear-to-b from-tint/60 to-surface px-6 pt-4 pb-6 text-center">
        <img className="mx-auto" src={languages} width="224" height="108" alt="" />
        <h1 className="mt-2 text-xl font-bold tracking-tight">Read in two languages</h1>
        <p className="mt-2 leading-relaxed text-muted">
          Connect your own model to see a translation below each original paragraph.
        </p>
        <button className="primary mt-5 w-full" onClick={() => chrome.runtime.openOptionsPage()}>
          Set up a model
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 12h15m-6-6 6 6-6 6" />
          </svg>
        </button>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Popup />);
