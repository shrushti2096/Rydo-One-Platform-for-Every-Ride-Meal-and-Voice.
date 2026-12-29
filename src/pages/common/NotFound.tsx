import { ArrowLeft, Compass, Home } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { ROLE_LABELS } from '../../types';

interface NotFoundProps {
  onGoHome: () => void;
  onGoBack?: () => void;
}

export default function NotFound({ onGoHome, onGoBack }: NotFoundProps) {
  const { user } = useAuth();
  const currentPath =
    typeof window !== 'undefined' ? window.location.pathname : '';

  return (
    <section className="mx-auto flex min-h-[calc(100vh-12rem)] max-w-lg items-center justify-center py-10">
      <div className="w-full space-y-6 rounded-xl border border-slate-200 bg-white p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
          <Compass className="h-6 w-6" aria-hidden="true" />
        </div>

        <div className="space-y-2">
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-indigo-700">
            404 · Page Not Found
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            We couldn&apos;t find that page
          </h1>
          <p className="text-sm leading-relaxed text-slate-600">
            {currentPath ? (
              <>
                No Rydo screen matches{' '}
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800">
                  {currentPath}
                </span>
                . It may have been moved or typed incorrectly.
              </>
            ) : (
              'The page you tried to open may have been moved or typed incorrectly.'
            )}
          </p>
        </div>

        <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
          <button
            type="button"
            onClick={onGoHome}
            className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 sm:w-auto"
          >
            <Home className="h-4 w-4" aria-hidden="true" />
            <span>
              {user ? `Go to ${ROLE_LABELS[user.role]} Home` : 'Back to Sign in'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onGoBack) {
                onGoBack();
              } else {
                window.history.back();
              }
            }}
            className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 sm:w-auto"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Go back</span>
          </button>
        </div>
      </div>
    </section>
  );
}
