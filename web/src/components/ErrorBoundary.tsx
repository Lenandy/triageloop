import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Card } from './ui';
import { routeHref } from '../lib/router';

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // 仅输出非敏感错误信息到控制台，便于本地排障；不包含任何 Token
    console.error('[TriageLoop UI ErrorBoundary]', error.name, error.message, info.componentStack);
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  override render() {
    if (this.state.error) {
      return (
        <Card title="当前页面渲染出现异常">
          <p className="text-sm text-slate-600">
            页面组件遇到未预期的渲染错误（{this.state.error.message || this.state.error.name}）。您可以重试当前页面，或返回总览继续使用其他功能。
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              onClick={() => this.setState({ error: null })}
            >
              重试当前页
            </Button>
            <a
              href={routeHref('/overview')}
              className="inline-flex items-center justify-center rounded-lg font-medium transition-all duration-200 border border-gray-300 bg-white px-3.5 py-2 text-sm text-gray-700 shadow-sm hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]"
            >
              返回总览
            </a>
          </div>
        </Card>
      );
    }
    return this.props.children;
  }
}
