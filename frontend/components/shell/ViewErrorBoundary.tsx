"use client";

import { Component, type ReactNode } from "react";
import { ErrorSurface } from "./ErrorSurface";

type ViewErrorBoundaryProps = {
  children: ReactNode;
  resetKey: string;
  onHome: () => void;
};

type ViewErrorBoundaryState = {
  hasError: boolean;
};

export class ViewErrorBoundary extends Component<ViewErrorBoundaryProps, ViewErrorBoundaryState> {
  state: ViewErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ViewErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error(error);
  }

  componentDidUpdate(prevProps: ViewErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <ErrorSurface
          compact
          title="This view ran into an error"
          detail="The rest of the workbench is still running. Try loading the view again, or head back to chat."
          onRetry={() => this.setState({ hasError: false })}
          homeLabel="Back to chat"
          onHome={this.props.onHome}
        />
      );
    }
    return this.props.children;
  }
}
