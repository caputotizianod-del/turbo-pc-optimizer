import React, { Suspense, lazy } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import TitleBar from './components/TitleBar';
import Sidebar from './components/Sidebar';
import ToastContainer from './components/ToastContainer';
import ErrorBoundary from './components/ErrorBoundary';
import HomeView from './components/views/HomeView';

const GameProfilesView = lazy(() => import('./components/views/GameProfilesView'));
const DiagnosticsView = lazy(() => import('./components/views/DiagnosticsView'));
const HistoryRestoreView = lazy(() => import('./components/views/HistoryRestoreView'));
const SafeTrashView = lazy(() => import('./components/views/SafeTrashView'));

function ViewFallback() {
  return (
    <div className="py-16 flex items-center justify-center text-xs font-bold text-slate-400">
      Cargando sección...
    </div>
  );
}

function MainWorkspace() {
  const { activeTab, setActiveTab } = useApp();

  const renderActiveView = () => {
    switch (activeTab) {
      case 'games':
        return <GameProfilesView />;
      case 'diagnostics':
        return <DiagnosticsView />;
      case 'history':
        return <HistoryRestoreView />;
      case 'trash':
        return <SafeTrashView />;
      case 'dashboard':
      default:
        return <HomeView />;
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-obsidian-950 cyber-grid-bg text-slate-100 overflow-hidden">
      <TitleBar />
      <div className="flex-1 flex min-h-0">
        <Sidebar />
        <main className="flex-1 overflow-y-auto p-6">
          <div className="max-w-7xl mx-auto pb-8">
            <ErrorBoundary key={activeTab} onGoHome={() => setActiveTab('dashboard')}>
              <Suspense fallback={<ViewFallback />}>{renderActiveView()}</Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>
      <ToastContainer />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <MainWorkspace />
    </AppProvider>
  );
}
