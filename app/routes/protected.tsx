import { getAuth } from "@clerk/react-router/server";
import { Outlet, redirect } from "react-router";

import type { Route } from "./+types/protected";

const requireAuth: Route.MiddlewareFunction = async (args) => {
  if (process.env["NODE_ENV"] === "development") return;

  const auth = await getAuth(args);

  if (!auth.isAuthenticated) {
    throw redirect("/sign-in");
  }
};

export const middleware: Route.MiddlewareFunction[] = [requireAuth];

export async function loader(): Promise<null> {
  return null;
}

export default function ProtectedLayout() {
  return <Outlet />;
}
