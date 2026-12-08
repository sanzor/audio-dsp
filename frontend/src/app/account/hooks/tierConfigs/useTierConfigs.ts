import { useQuery } from "@tanstack/react-query";
import { listTierConfigs } from "@/app/account/services/tierConfigs/tierConfigsService";
import { QUERY_KEYS } from "@/shared/api/queryKeys";

export function useTierConfigs() {
  return useQuery({
    queryKey: QUERY_KEYS.tierConfigs.all(),
    queryFn: listTierConfigs,
    staleTime: 1000 * 60 * 10,
  });
}
