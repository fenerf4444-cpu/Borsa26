import React from 'react';
import { RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ModuleErrorBoundary extends React.Component<
  { name: string; children: React.ReactNode },
  State
> {
  constructor(props: { name: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Beklenmeyen modül hatası' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-5 text-xs space-y-3">
          <div className="font-bold text-rose-500">
            {this.props.name} Hatası: {this.state.message}
          </div>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Yeniden Dene
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
