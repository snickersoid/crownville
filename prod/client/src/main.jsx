import { trx } from './i18n/tx.js';
import React from 'react';
import ReactDOM from 'react-dom/client';
import TelegramAnalytics from '@telegram-apps/analytics';
import App from './App';
import { I18nProvider } from './i18n';
import './styles/index.css';
import './styles/restored.css';
import { startEmojiImages } from './emojiImages';
import { installTapHaptics } from './utils/haptic';

try {
  TelegramAnalytics.init({
    token: 'eyJhcHBfbmFtZSI6ImNyb3dudmlsbGUiLCJhcHBfdXJsIjoiaHR0cHM6Ly90Lm1lL0Nyb3dudmlsbGVib3QiLCJhcHBfZG9tYWluIjoiaHR0cHM6Ly9jcm93bnZpbGxlLm9ubGluZSJ9!h/sz5i2ZoYgjdmrn7QWIUkWgi2aLopsFJjIxHYTsIr8=',
    appName: 'crownville',
  });
} catch (e) {
  console.warn('[TelegramAnalytics] init failed:', e?.message || e);
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          justifyContent: 'center', height: '100vh', background: '#0a1a0a',
          color: '#e2d5a0', fontFamily: 'Rubik, sans-serif', padding: 24,
          textAlign: 'center',
        }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>⚠️</div>
          <h2 style={{ margin: '0 0 8px' }}>{trx('Something went wrong')}</h2>
          <p style={{ opacity: 0.7, fontSize: 14, marginBottom: 20 }}>
            {this.state.error?.message || trx('Unknown error')}
          </p>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: '10px 24px', borderRadius: 10, border: 'none',
              background: 'linear-gradient(135deg, #d4a017, #b8860b)',
              color: '#fff', fontWeight: 700, fontSize: 15, cursor: 'pointer',
            }}
          >
            {trx('Reload')}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <I18nProvider>
        <App />
      </I18nProvider>
    </ErrorBoundary>
  </React.StrictMode>
);

// Рисованные иконки вместо системных эмодзи (выключатель: localStorage.cv_emoji_off = '1').
startEmojiImages();

// Лёгкая вибрация на нажатия кнопок (выключатель: localStorage.cv_haptic_off = '1').
installTapHaptics();
