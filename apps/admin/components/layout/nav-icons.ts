import {
  Activity,
  Bell,
  BookOpen,
  BookOpenCheck,
  CloudOff,
  Flag,
  Image,
  LayoutDashboard,
  type LucideIcon,
  Mail,
  RadioTower,
  RefreshCw,
  Server,
  ShieldEllipsis,
  ShieldX,
  SlidersHorizontal,
  Smartphone,
  Star,
  ToggleRight,
  Users,
  UsersRound,
} from "lucide-react";

/** Per-route icons — kept in sync with each page's PageShell icon (sidebar + command palette). */
export const NAV_ICONS: Record<string, LucideIcon> = {
  "/dashboard": LayoutDashboard,
  "/users": Users,
  "/reports": Flag,
  "/feedback": Star,
  "/contact-messages": Mail,
  "/oss-failures": CloudOff,
  "/versions": Smartphone,
  "/notifications": Bell,
  "/delivery": RadioTower,
  "/media": Image,
  "/sync": RefreshCw,
  "/quran-practice": BookOpenCheck,
  "/engagement": Activity,
  "/settings-mix": SlidersHorizontal,
  "/circles": UsersRound,
  "/auth-abuse": ShieldX,
  "/platform": Server,
  "/remote-config": ToggleRight,
  "/administration": ShieldEllipsis,
  "/playbooks": BookOpen,
};

/** Human label for an admin role ("super_admin" → "Super admin"). */
export function adminRoleLabel(role: string): string {
  const words = role.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
