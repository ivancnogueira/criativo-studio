import React from "react";

interface StudioAppErrorBoundaryProps {
  children: React.ReactNode;
}

interface StudioAppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * ErrorBoundary global para evitar tela branca em caso de falha inesperada de renderização.
 */
export class StudioAppErrorBoundary extends React.Component<
  StudioAppErrorBoundaryProps,
  StudioAppErrorBoundaryState
> {
  public state: StudioAppErrorBoundaryState = { hasError: false, errorMessage: "" };

  public static getDerivedStateFromError(error: unknown): StudioAppErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error ?? "Erro inesperado");
    return { hasError: true, errorMessage: message.slice(0, 240) };
  }

  public componentDidCatch(error: unknown): void {
    console.error("[StudioAppErrorBoundary] Erro não tratado capturado na interface:", error);
  }

  public render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="min-h-screen w-full flex items-center justify-center p-6 bg-studio-bg text-studio-text"
        >
          <div className="max-w-md w-full rounded-2xl border border-studio-border bg-studio-panel p-6 space-y-4 shadow-lg">
            <h1 className="text-base font-semibold text-studio-text">
              Ocorreu um erro inesperado na interface
            </h1>
            <p className="text-xs text-studio-muted leading-relaxed">
              O painel foi protegido contra travamento. Você pode tentar recuperar a visualização sem perder seus dados.
            </p>
            {this.state.errorMessage ? (
              <pre className="text-[11px] rounded-lg border border-studio-danger/30 bg-studio-danger/10 text-studio-danger p-2.5 overflow-x-auto whitespace-pre-wrap">
                {this.state.errorMessage}
              </pre>
            ) : null}
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, errorMessage: "" })}
                className="px-3.5 py-2 rounded-xl text-xs font-medium border border-studio-border bg-studio-surface text-studio-text hover:opacity-90 transition-opacity"
              >
                Tentar novamente
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-3.5 py-2 rounded-xl text-xs font-medium bg-studio-accent text-studio-bg hover:opacity-90 transition-opacity"
              >
                Recarregar painel
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
