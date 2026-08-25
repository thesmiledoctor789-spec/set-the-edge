import { Clapperboard } from "lucide-react";
import { useAdminAccess } from "@/hooks/useAdminAccess";

export function AdminVideoNavLink() {
  const { isAdmin } = useAdminAccess();
  if (!isAdmin) return null;

  return (
    <a
      href={`${import.meta.env.BASE_URL}admin/video`}
      data-testid="nav-video"
      className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/10"
    >
      <Clapperboard className="h-4 w-4" />
      <span className="hidden sm:inline">Video</span>
    </a>
  );
}