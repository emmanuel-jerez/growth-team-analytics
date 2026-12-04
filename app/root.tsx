import { ClerkProvider, useAuth } from "@clerk/react-router";
import { clerkMiddleware, rootAuthLoader } from "@clerk/react-router/server";
import React from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useNavigation,
} from "react-router";

import type { Route } from "./+types/root";
import { AccountMenu } from "~/components/AccountMenu/AccountMenu";
import { ThemeToggle } from "~/components/ThemeToggle/ThemeToggle";
import { captureClientException } from "~/lib/observability/sentry";
import "./app.css";

const DARK_MODE_SCRIPT = `
(function(){
  var theme = 'system';
  try {
    var stored = localStorage.getItem('theme-preference');
    theme = (stored === 'light' || stored === 'dark' || stored === 'system') ? stored : 'system';
  } catch (error) {
    theme = 'system';
  }
  var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  var isDark = theme === 'dark' || (theme === 'system' && prefersDark);
  document.documentElement.classList.toggle('dark', isDark);
})();
`;

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://*.clerk.accounts.dev https://challenges.cloudflare.com https://vercel.live",
    "connect-src 'self' https://*.clerk.accounts.dev https://clerk-telemetry.com https://vercel.live https://*.ingest.us.sentry.io wss://ws-us3.pusher.com",
    "img-src 'self' data: https://img.clerk.com https://vercel.live https://vercel.com",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' https://vercel.live https://assets.vercel.com",
    "frame-src 'self' https://challenges.cloudflare.com https://vercel.live",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; "),
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=()",
  "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
};

const securityHeadersMiddleware: Route.MiddlewareFunction = async (
  _args,
  next,
) => {
  const response = await next();
  for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(header, value);
  }
  return response;
};

export const middleware: Route.MiddlewareFunction[] = [
  securityHeadersMiddleware,
  clerkMiddleware(),
];

export function loader(
  args: Route.LoaderArgs,
): ReturnType<typeof rootAuthLoader> {
  return rootAuthLoader(args);
}

export function links(): ReturnType<Route.LinksFunction> {
  return [];
}

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow, noarchive, nosnippet" />
        <script dangerouslySetInnerHTML={{ __html: DARK_MODE_SCRIPT }} />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

function AppHeader() {
  const { isSignedIn } = useAuth();

  return (
    <header className="flex items-center justify-end gap-4 py-4 px-6">
      <ThemeToggle isVisible={isSignedIn === true} />
      <AccountMenu isVisible={isSignedIn === true} />
    </header>
  );
}

function GlobalNavigationProgress() {
  const navigation = useNavigation();
  const isNavigating = navigation.state === "loading";

  if (!isNavigating) return null;

  return (
    <div
      aria-label="Loading"
      aria-live="polite"
      className="fixed inset-x-0 top-0 z-50 h-1 bg-primary/20"
      role="status"
    >
      <div className="h-full w-1/3 animate-pulse bg-primary shadow-sm" />
    </div>
  );
}

export default function App({ loaderData }: Route.ComponentProps) {
  return (
    <ClerkProvider loaderData={loaderData} prefetchUI={true}>
      <GlobalNavigationProgress />
      <AppHeader />
      <Outlet />
    </ClerkProvider>
  );
}

interface ErrorStackTraceProps {
  isVisible: boolean;
  stack: string | undefined;
}

function ErrorStackTrace({ isVisible, stack }: ErrorStackTraceProps) {
  if (!isVisible || stack === undefined) return null;
  return (
    <pre className="w-full p-4 overflow-x-auto">
      <code>{stack}</code>
    </pre>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "Oops!";
  let details = "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    details =
      error.status === 404
        ? "The requested page could not be found."
        : error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  if (error && error instanceof Error) {
    captureClientException(error);
  }

  return (
    <main className="pt-16 p-4 container mx-auto">
      <h1>{message}</h1>
      <p>{details}</p>
      <ErrorStackTrace isVisible={stack !== undefined} stack={stack} />
    </main>
  );
}
