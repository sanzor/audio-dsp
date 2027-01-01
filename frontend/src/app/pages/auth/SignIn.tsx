import AuthSplitLayout from "@/shared/auth/components/AuthSplitLayout";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { useLogin } from "@/shared/auth/hooks/useLogin";
import { useState } from "react";
import { Link } from "react-router-dom";

export default function SignIn() {
  const { signIn, isSigningIn, loginError } = useLogin();
  const [email, setEmail] = useState("test@gmail.com");
  const [password, setPassword] = useState("test");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await signIn({ email, password });
    } catch {
      // The mutation error is rendered from loginError.
    }
  }

  return (
    <AuthSplitLayout title="Welcome back" subtitle="Sign in to your account">
      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            className="border-white/20 bg-white/5"
            id="email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            className="border-white/20 bg-white/5"
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {loginError && (
          <p className="text-sm text-red-400">{loginError.message}</p>
        )}
        <Button type="submit" disabled={isSigningIn} className="w-full bg-primary!">
          {isSigningIn ? "Signing in…" : "Sign in"}
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          No account?{" "}
          <Link to="/register" className="font-medium text-blue-400! underline underline-offset-4">
            Sign up
          </Link>
        </p>
      </form>
    </AuthSplitLayout>
  );
}
