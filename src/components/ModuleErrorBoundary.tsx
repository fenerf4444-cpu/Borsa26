import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { isChunkLoadError, recordClientError, reloadOnceForChunkError } from '../utils/errorLog';

interface Props {
  name: string;
  children: React.ReactNode;
  /** When any of these change (e.g. symbol / timeframe), a crashed module retries automatically. */
  resetKeys?: unknown[];
  /** Full-page variant used at the app root. */
  fullPage?: boolean;
}

interface State {
  hasError: boolean;
  message: string;
  retries: number;
}

export class ModuleErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '', retries: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, message: error?.message || 'Beklenmeyen modül hatası' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    if (isChunkLoadError(error)) {
      recordClientError(error, 'chunk', this.props.name);
      reloadOnceForChunkError();
      return;
    }
    recordClientError(
      Object.assign(new Error(error?.message || 'Render hatası'), {
        stack: `${error?.stack || ''}\n${info?.componentStack || ''}`.slice(0, 1500),
      }),
      'render',
      this.props.name
    );
    // eslint-disable-next-line no-console
    console.error(`[${this.props.name}]`, error);
  }

  componentDidUpdate(prev: Props) {
    if (!this.state.hasError) return;
    const a = prev.resetKeys || [];
    const b = this.props.resetKeys || [];
    if (a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]))) {
      this.setState({ hasError: false, message: '' });
    }
  }

  private retry = () => this.setState((s) => ({ hasError: false, message: '', retries: s.retries + 1 }));

  render() {
    if (!this.state.hasError) return this.props.children;
    const { fullPage, name } = this.props;
    return (
      <div
        role="alert"
        className={`${
          fullPage ? 'min-h-[100dvh] flex items-center justify-center p-6 bg-[#090d16]' : ''
        }`}
      >
        <div className="w-full max-w-xl mx-auto rounded-xl border border-rose-500/30 bg-rose-500/5 p-5 text-xs space-y-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <div className="font-bold text-rose-500">{name} modülü bir hatayla karşılaştı</div>
              <div className="font-mono text-[11px] text-rose-400/90 break-words">{this.state.message}</div>
              <div className="text-slate-500 dark:text-slate-400">
                Diğer sekmeler çalışmaya devam ediyor. Hata, Ayar → Sistem Durumu altındaki günlüğe kaydedildi.
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {this.state.retries < 3 && (
              <button
                type="button"
                onClick={this.retry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Yeniden Dene
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-500/40 text-slate-400 hover:bg-slate-500/10 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Sayfayı Yenile
            </button>
          </div>
        </div>
      </div>
    );
  }
}
