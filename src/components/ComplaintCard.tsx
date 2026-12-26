import type { Complaint } from '../types';
import { StatusBadge } from './StatusBadge';

interface ComplaintCardProps {
  complaint: Complaint;
}

export function ComplaintCard({ complaint }: ComplaintCardProps) {
  return (
    <article className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-4">
        <h3 className="text-sm font-semibold text-slate-900">{complaint.title}</h3>
        <StatusBadge status={complaint.status} />
      </div>
      <p className="mt-2 text-sm text-slate-600">{complaint.description}</p>
    </article>
  );
}
