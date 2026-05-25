'use client';

import { Component, ReactNode } from 'react';

/**
 * Top-level error boundary for the K-Patrol PWA.
 *
 * Without this, an uncaught render error in any view (a corrupt MQTT payload,
 * a missing-field crash in a chart, a stale store schema after a hot reload)
 * blanks the whole app to a white screen and the operator has no path back
 * other than refreshing the tab. This catches it, shows a Vietnamese-language
 * recovery card, and lets the user either retry the render (which re-mounts
 * the subtree) or full-reload.
 *
 * Class component is intentional — React's error boundary contract requires
 * `getDerivedStateFromError` / `componentDidCatch`, which have no functional
 * equivalent yet.
 */
interface State {
  error: Error | null;
}

export class RootErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    // Don't ship to Sentry yet — surface to console with a clear tag so
    // operators investigating in DevTools can tell this is the boundary
    // firing, not a stray runtime warning.
    // eslint-disable-next-line no-console
    console.error('[K-Patrol] uncaught render error', error, info);
  }

  reset = () => {
    this.setState({ error: null });
  };

  reload = () => {
    if (typeof window !== 'undefined') window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="min-h-screen flex items-center justify-center bg-dark-bg px-4">
        <div className="max-w-md w-full bg-dark-card border border-status-error/40 rounded-2xl p-6 shadow-xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-status-error/20 flex items-center justify-center">
              <span className="text-status-error text-xl">!</span>
            </div>
            <div>
              <h2 className="text-lg font-bold text-dark-text">Ứng dụng gặp lỗi</h2>
              <p className="text-xs text-dark-muted">K-Patrol PWA — Render error</p>
            </div>
          </div>

          <p className="text-sm text-dark-text">
            Đã xảy ra lỗi không mong muốn khi hiển thị giao diện. Hãy thử mở lại
            khu vực hoặc làm mới trang. Robot vẫn tiếp tục hoạt động bình thường.
          </p>

          {this.state.error.message && (
            <pre className="text-[10px] text-dark-muted bg-dark-surface border border-dark-border rounded-md p-2 overflow-x-auto max-h-32">
              {this.state.error.message}
            </pre>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={this.reset}
              className="flex-1 px-4 py-2 rounded-lg text-sm font-medium bg-dark-surface text-dark-text border border-dark-border hover:bg-dark-border transition-colors"
            >
              Thử lại
            </button>
            <button
              type="button"
              onClick={this.reload}
              className="flex-1 px-4 py-2 rounded-lg text-sm font-medium bg-kpatrol-500 text-white hover:bg-kpatrol-400 transition-colors"
            >
              Làm mới trang
            </button>
          </div>
        </div>
      </div>
    );
  }
}
