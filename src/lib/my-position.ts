/**
 * The signed-in person's job title in the company they are working in.
 *
 * A person can be in several companies with a different title in each, so it
 * is read from their membership in this company, never from the shared
 * profile (which holds no company's details).
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

export function useMyPosition(): string | null {
  const { user, company } = useAuth();
  const q = useQuery({
    queryKey: ["my-position", user?.id, company?.id],
    enabled: !!user?.id && !!company?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("company_memberships")
        .select("position")
        .eq("user_id", user!.id)
        .eq("company_id", company!.id)
        .maybeSingle();
      if (error) throw error;
      return (data?.position as string | null) ?? null;
    },
  });
  return q.data ?? null;
}
