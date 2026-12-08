import { useMutation } from "@tanstack/react-query";
import { verifyEmail } from "../services/authService";
import { useAuthStore } from "../stores/authStore";

export function useVerify() {
  const setVerified = useAuthStore((state) => state.setVerified);

  const verifyMutation = useMutation({
    mutationFn: verifyEmail,
    onSuccess: () => {
      setVerified();
    },
  });

  return {
    verify: verifyMutation.mutate,
    isVerifying: verifyMutation.isPending,
    verifyError: verifyMutation.error,
    verifySuccess: verifyMutation.isSuccess
  };
}
