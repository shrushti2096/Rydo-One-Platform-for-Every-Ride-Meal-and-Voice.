import type { ComplaintStatus } from '../types';

const STATUS_STYLES: Record<ComplaintStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200/80',
  in_progress: 'bg-blue-50 text-blue-700 border-blue-200/80',
  resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  escalated: 'bg-rose-50 text-rose-700 border-rose-200/80',
};

export function StatusBadge({ status }: { status: ComplaintStatus }) {
  return (
    <span
      className={`inline-block rounded-md border px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLES[status]}`}
    >
      {status.replace('_', ' ')}
    </span>
  );
}
