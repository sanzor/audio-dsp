import AuthSplitLayout from "@/shared/auth/components/AuthSplitLayout";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { useRegister } from "@/shared/auth/hooks/useRegister";
import { useState } from "react";
import { Link } from "react-router-dom";

export default function SignUp() {
  const { signUp, isSigningUp, registerError, isRegistered } = useRegister();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    signUp({ name, email, password });
  }

  return (
    <AuthSplitLayout title="Create an account" subtitle="Get started for free">
      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="name">Name</Label>
          <Input
            className="border-white/20 bg-white/5"
            id="name"
            type="text"
            placeholder="Your name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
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
        {registerError && (
          <p className="text-sm text-red-400">{registerError.message}</p>
        )}
        <Button type="submit" disabled={isSigningUp} className="w-full bg-primary!">
          {isSigningUp ? "Creating account…" : isRegistered ? "Redirecting…" : "Sign up"}
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-blue-400! underline underline-offset-4">
            Sign in
          </Link>
        </p>
      </form>
    </AuthSplitLayout>
  );
}
