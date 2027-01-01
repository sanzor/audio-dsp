import type { QueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '@/shared/api/queryKeys';

// A copy brings everything below it, graphs included. Reading the workspace
// again is what puts all of that in the stores.
export const reloadWorkspace = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: QUERY_KEYS.workspace.all() });
