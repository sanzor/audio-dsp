import { useQuery } from "@tanstack/react-query";
import { listMyInvoices } from "@/app/account/services/invoices/invoicesService";
import { QUERY_KEYS } from "@/shared/api/queryKeys";

export function useMyInvoices(offset = 0) {
  return useQuery({
    queryKey: QUERY_KEYS.invoices.mine(offset),
    queryFn: () => listMyInvoices(offset),
    staleTime: 1000 * 60 * 5,
  });
}
