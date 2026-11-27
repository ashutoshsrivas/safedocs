import { requirePageAuth } from "@/server/auth/guard";

/** Full-screen workspace (template designer) without the navigation shell. */
export default async function EditorLayout({ children }: { children: React.ReactNode }) {
  await requirePageAuth();
  return children;
}
