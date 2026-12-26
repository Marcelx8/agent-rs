import { Component, type ReactNode } from "react";
import { APP } from "../name";

/** Catches a render error so the window never goes blank: shows what broke and a way back. */
export class CrashGuard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error("agent-rs window error", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="h-full grid place-items-center p-8 bg-base text-text">
        <div className="max-w-xl w-full space-y-3 rounded-xl border border-line bg-panel p-5">
          <h1 className="text-[16px] font-semibold">This window hit an error</h1>
          <p className="text-sm text-muted">Your sessions are safe: they're saved on disk and keep running. Reload the window to carry on.</p>
          <pre className="text-xs whitespace-pre-wrap break-words rounded-md bg-base border border-line p-3 max-h-60 overflow-auto">
            {`${error.name}: ${error.message}\n\n${error.stack ?? ""}`}
          </pre>
          <button
            className="rounded-md bg-accent text-base px-3 py-1.5 text-sm"
            onClick={() => {
              this.setState({ error: null });
              location.reload();
            }}
          >
            Reload window
          </button>
        </div>
      </div>
    );
  }
}

/** Keeps one broken piece (a chart, a message, a viewer) from taking the window with it. */
export class PieceGuard extends Component<{ children: ReactNode; what?: string; resetKey?: unknown }, { error: Error | null; key: unknown }> {
  state = { error: null as Error | null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  // Showing something else gives the piece a fresh start.
  static getDerivedStateFromProps(props: { resetKey?: unknown }, state: { error: Error | null; key: unknown }) {
    return props.resetKey === state.key ? null : { error: null, key: props.resetKey };
  }

  componentDidCatch(error: Error) {
    console.error("agent-rs could not draw a piece", error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <p className="my-1 rounded-lg border border-line px-3 py-2 text-[13px] text-muted">
        {APP} couldn't show {this.props.what ?? "this part"}: {this.state.error.message}
      </p>
    );
  }
}
