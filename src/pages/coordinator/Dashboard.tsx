import { RoleHomeCard } from '../../components/RoleHomeCard';

interface RolePageProps {
  onOpenProfile?: () => void;
  onOpenBoard?: () => void;
  onSignOut?: () => void;
}

export default function CoordinatorDashboard({
  onOpenProfile,
  onOpenBoard,
  onSignOut,
}: RolePageProps) {
  return (
    <RoleHomeCard
      title="Coordinator Home"
      description="Your coordinator account is active. Complaint triage and feedback views will be added in a later stage."
      onOpenProfile={onOpenProfile}
      onOpenBoard={onOpenBoard}
      onSignOut={onSignOut}
    />
  );
}
