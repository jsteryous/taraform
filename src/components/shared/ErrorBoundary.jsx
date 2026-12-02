import { Component } from 'react';
import { AlertTriangle } from 'lucide-react';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          justifyContent: 'center', height: '100vh', gap: 'var(--space-4)',
          color: 'var(--text)', background: 'var(--bg)',
        }}>
          <div style={{ color: 'var(--warning)' }}><AlertTriangle size={32} /></div>
          <div style={{ fontSize: 'var(--text-md)', fontWeight: 600 }}>Something went wrong</div>
          <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', maxWidth: '400px', textAlign: 'center' }}>
            {this.state.error.message}
          </div>
          <button
            onClick={() => this.setState({ error: null })}
            style={{ marginTop: 'var(--space-2)', padding: 'var(--space-2) var(--space-5)', fontSize: 'var(--text-base)', cursor: 'pointer', borderRadius: 'var(--radius)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)' }}
          >
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
