import AuthSplitLayout from "@/shared/auth/components/AuthSplitLayout";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { useVerify } from "@/shared/auth/hooks/useVerify";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

export default function Verify() {
  const [searchParams] = useSearchParams();
  const { verify, isVerifying, verifyError, verifySuccess } = useVerify();
  const [token, setToken] = useState(searchParams.get("token") ?? "");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    verify({ token });
  }

  if (verifySuccess) {
    return (
      <AuthSplitLayout title="Email verified" subtitle="Your account is now active.">
        <p className="mt-4 text-sm text-muted-foreground">
          You can now <a href="/dashboard" className="text-blue-400! underline">go to the dashboard</a>.
        </p>
      </AuthSplitLayout>
    );
  }

  return (
    <AuthSplitLayout title="Verify your email" subtitle="Enter the token from your verification email.">
      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="token">Verification token</Label>
          <Input
            className="border-white/20 bg-white/5"
            id="token"
            type="text"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            required
          />
        </div>
        {verifyError && (
          <p className="text-sm text-red-400">{verifyError.message}</p>
        )}
        <Button type="submit" disabled={isVerifying} className="w-full bg-primary!">
          {isVerifying ? "Verifying…" : "Verify"}
        </Button>
      </form>
    </AuthSplitLayout>
  );
}
