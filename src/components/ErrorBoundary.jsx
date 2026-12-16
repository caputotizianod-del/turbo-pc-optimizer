import React from 'react';
import { AlertTriangle, RotateCcw, Home } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'Error inesperado al renderizar la sección.',
    };
  }

  componentDidCatch(error, info) {
    console.error('[TURBO PC ErrorBoundary]:', error, info);
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl bg-obsidian-900 border border-rose-500/40 p-8 text-center space-y-4 max-w-xl mx-auto my-8">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6 text-rose-400" />
          </div>
          <h2 className="text-lg font-extrabold text-white">
            Se detectó un error en esta vista
          </h2>
          <p className="text-xs text-slate-400 break-words">
            {this.state.errorMessage}
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-4 py-2 rounded-xl text-xs font-extrabold text-white bg-electric-600 hover:bg-electric-500 transition flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reintentar vista
            </button>
            {this.props.onGoHome && (
              <button
                type="button"
                onClick={() => {
                  this.handleRetry();
                  this.props.onGoHome();
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-200 bg-obsidian-800 hover:bg-obsidian-700 border border-slate-700 transition flex items-center gap-1.5"
              >
                <Home className="w-3.5 h-3.5" />
                Volver al Inicio
              </button>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
