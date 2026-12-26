import React from 'react';
import { Button } from '@/src/components/ui/button';

interface State {
  hasError: boolean;
  message: string;
}

function formatUnknownError(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name || 'Unexpected error';
  }
  if (typeof error === 'object' && error !== null) {
    const obj = error as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name : '';
    const msg = typeof obj.message === 'string' ? obj.message : '';
    const inner = obj.inner instanceof Error ? obj.inner.message : '';
    const combined = [name, msg, inner].filter(Boolean).join(': ');
    if (combined) return combined;
    try {
      return JSON.stringify(obj);
    } catch {
      return 'An unexpected runtime error occurred.';
    }
  }
  return String(error);
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): State {
    return {
      hasError: true,
      message: formatUnknownError(error),
    };
  }

  componentDidCatch(error: unknown) {
    console.error('STONELEDGER runtime boundary caught:', formatUnknownError(error), error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-background p-6">
          <div className="max-w-md space-y-4 rounded-lg border border-border bg-card p-6 text-center">
            <h1 className="font-display text-xl font-bold text-navy-900">
              Something went wrong
            </h1>
            <p className="text-sm text-muted-foreground break-words">
              {this.state.message}
            </p>
            <div className="flex justify-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  window.location.hash = '#/dashboard';
                  this.setState({ hasError: false, message: '' });
                }}
              >
                Go to Dashboard
              </Button>
              <Button type="button" onClick={() => window.location.reload()}>
                Reload App
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
