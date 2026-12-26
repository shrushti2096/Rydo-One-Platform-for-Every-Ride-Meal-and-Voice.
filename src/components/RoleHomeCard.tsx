import { LogOut, MessageSquareText, User } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { ROLE_LABELS } from '../types';

interface RoleHomeCardProps {
  title: string;
  description: string;
  onOpenProfile?: () => void;
  onOpenBoard?: () => void;
  onSignOut?: () => void;
}

export function RoleHomeCard({
  title,
  description,
  onOpenProfile,
  onOpenBoard,
  onSignOut,
}: RoleHomeCardProps) {
  const { user, signOut } = useAuth();

  async function handleLogout() {
    await signOut();
    onSignOut?.();
  }

  if (!user) {
    return null;
  }

  const details: Array<{ label: string; value: string; tabular?: boolean }> = [
    { label: 'Role', value: ROLE_LABELS[user.role] },
    { label: 'Email', value: user.email },
  ];

  if (user.studentId) {
    details.push({ label: 'Student ID', value: user.studentId, tabular: true });
  }
  if (user.hostel || user.hostelBlock) {
    details.push({ label: 'Hostel', value: user.hostel ?? user.hostelBlock ?? '' });
  }
  if (user.roomNumber) {
    details.push({ label: 'Room', value: user.roomNumber, tabular: true });
  }
  if (user.phone) {
    details.push({ label: 'Phone', value: user.phone, tabular: true });
  }

  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
              {ROLE_LABELS[user.role]}
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
              {title}
            </h1>
            <p className="mt-1 text-sm text-slate-600">{description}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Log out</span>
          </button>
        </div>

        <div className="mt-6">
          <p className="text-sm font-medium text-slate-900">
            Welcome, {user.fullName}
          </p>
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            {details.map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3"
              >
                <dt className="text-xs font-medium text-slate-500">
                  {item.label}
                </dt>
                <dd
                  className={`mt-0.5 truncate text-sm font-medium text-slate-900 ${
                    item.tabular ? 'tabular-nums' : ''
                  }`}
                >
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          {onOpenProfile && (
            <button
              type="button"
              onClick={onOpenProfile}
              className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <User className="h-4 w-4" aria-hidden="true" />
              <span>My Profile</span>
            </button>
          )}
          {onOpenBoard && (
            <button
              type="button"
              onClick={onOpenBoard}
              className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <MessageSquareText className="h-4 w-4" aria-hidden="true" />
              <span>Complaint Board</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
