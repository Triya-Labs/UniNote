import { Component, type ReactNode } from 'react';
import { recordCrash, errorText } from '../boot';

interface Props {
  children: ReactNode;
  /** 'app' wraps the whole tree (fallback must work without the store rendering); 'view' wraps one main view. */
  scope: 'app' | 'view';
  /** Changing the key resets the boundary (e.g. the route). */
  resetKey?: string;
}
interface State { error: unknown | null }

/** Catches render errors so one broken block or page never blanks the whole app. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State { return { error }; }

  componentDidCatch(error: unknown, info: { componentStack?: string }) {
    console.error('[UniNote] render error', error, info?.componentStack);
    if (this.props.scope === 'app') recordCrash();
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const msg = errorText(this.state.error);
    if (this.props.scope === 'view') return <ViewCrash message={msg} retry={() => this.setState({ error: null })} />;
    return <AppCrash message={msg} />;
  }
}

function ViewCrash({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="crash crash-view" role="alert">
      <h2>This page could not be displayed</h2>
      <p className="small muted">Your notes are safe on this device. The error was: <code>{message}</code></p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn outline" onClick={retry}>Try again</button>
        <button className="btn outline" onClick={() => import('../store').then((s) => s.goBack())}>Back</button>
        <button className="btn primary" onClick={() => import('../store').then((s) => s.openJournal())}>Open today's Journal</button>
      </div>
    </div>
  );
}

function AppCrash({ message }: { message: string }) {
  const exportBackup = async () => {
    try {
      const { exportVault } = await import('../features/export/archive');
      await exportVault();
    } catch (e) {
      alert('The backup could not be made: ' + errorText(e));
    }
  };
  return (
    <div className="crash crash-app" role="alert">
      <div className="crash-card">
        <span className="boot-logo" style={{ animation: 'none' }} aria-hidden>U</span>
        <h1>Something went wrong</h1>
        <p className="small">UniNote hit an error it could not recover from. Your notes are stored on this device and are not affected. The error was:</p>
        <pre className="crash-msg">{message}</pre>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn primary" onClick={() => location.reload()}>Reload</button>
          <button className="btn outline" onClick={exportBackup}>Export a backup first</button>
        </div>
        <p className="xs muted">If this keeps happening, the next launch opens today's Journal instead of the last page, so you can reach Settings → Backup.</p>
      </div>
    </div>
  );
}
