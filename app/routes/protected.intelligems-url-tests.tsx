import type { Route } from "./+types/protected.intelligems-url-tests";
import { data } from "react-router";
import type {
  ShouldRevalidateFunctionArgs,
  UNSAFE_DataWithResponseInit,
} from "react-router";

import {
  privateNoStoreHeaders,
  serverTimingHeaders,
  type ServerTimingEntry,
} from "~/lib/routing/server-timing.server";

import { IntelligemsUrlTestReviewView } from "./protected.intelligems-url-tests/components/IntelligemsUrlTestReviewView/IntelligemsUrlTestReviewView";
import { runIntelligemsUrlTestReviewAction } from "./protected.intelligems-url-tests.action.server";
import { loadIntelligemsUrlTestReviewData } from "./protected.intelligems-url-tests.loader.server";
import { shouldRevalidateIntelligemsUrlTestsRoute } from "./protected.intelligems-url-tests.revalidation";
import type {
  IntelligemsUrlTestReviewActionData,
  IntelligemsUrlTestReviewLoaderData,
} from "./protected.intelligems-url-tests.types";

export function meta(_: Route.MetaArgs): Array<{ title: string }> {
  return [{ title: "Intelligems URL Tests · Admin" }];
}

export function headers({
  loaderHeaders,
}: Route.HeadersArgs): Record<string, string> {
  return privateNoStoreHeaders(loaderHeaders);
}

export function shouldRevalidate(args: ShouldRevalidateFunctionArgs): boolean {
  return shouldRevalidateIntelligemsUrlTestsRoute(args);
}

export async function loader(
  args: Route.LoaderArgs,
): Promise<UNSAFE_DataWithResponseInit<IntelligemsUrlTestReviewLoaderData>> {
  const timings: ServerTimingEntry[] = [];
  const loaderData = await loadIntelligemsUrlTestReviewData(args, { timings });
  return data(loaderData, { headers: serverTimingHeaders(timings) });
}

export async function action(
  args: Route.ActionArgs,
): Promise<IntelligemsUrlTestReviewActionData> {
  return runIntelligemsUrlTestReviewAction(args);
}

export { IntelligemsUrlTestReviewView };

export default function IntelligemsUrlTestReviewRoute({
  loaderData,
}: Route.ComponentProps) {
  return <IntelligemsUrlTestReviewView loaderData={loaderData} />;
}
