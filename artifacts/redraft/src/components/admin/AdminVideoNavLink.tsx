import { Clapperboard } from "lucide-react";
import { useAdminAccess } from "@/hooks/useAdminAccess";

export function AdminVideoNavLink() {
  const { isAdmin } = useAdminAccess();
  if (!isAdmin) return null;

  return (
    <a
      href={`${import.meta.env.BASE_URL}admin/video`}
      data-testid="nav-video"
      className="brand-nav__link"
    >
      <Clapperboard className="h-4 w-4" />
      <span className="hidden sm:inline">Video</span>
    </a>
  );
}