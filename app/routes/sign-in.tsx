import { SignIn } from "@clerk/react-router";

export default function SignInPage() {
  return (
    <main className="flex items-center justify-center min-h-[calc(100vh-64px)]">
      <SignIn path="/sign-in" routing="path" />
    </main>
  );
}
