import type { Route } from "./+types/protected.url-mappings";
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

import { UrlMappingAdminView } from "./protected.url-mappings/components/UrlMappingAdminView/UrlMappingAdminView";
import { runUrlMappingAdminAction } from "./protected.url-mappings.action.server";
import { loadUrlMappingAdminData } from "./protected.url-mappings.loader.server";
import { validateUrlMappingMutationOrigin } from "./protected.url-mappings.mutation";
import { shouldRevalidateUrlMappingsRoute } from "./protected.url-mappings.revalidation";
import type {
  UrlMappingAdminActionData,
  UrlMappingAdminLoaderData,
} from "./protected.url-mappings.types";

export function meta(_: Route.MetaArgs): Array<{ title: string }> {
  return [{ title: "URL Mappings · Admin" }];
}

export function headers({
  loaderHeaders,
}: Route.HeadersArgs): Record<string, string> {
  return privateNoStoreHeaders(loaderHeaders);
}

export function shouldRevalidate(args: ShouldRevalidateFunctionArgs): boolean {
  return shouldRevalidateUrlMappingsRoute(args);
}

export async function loader(
  args: Route.LoaderArgs,
): Promise<UNSAFE_DataWithResponseInit<UrlMappingAdminLoaderData>> {
  const timings: ServerTimingEntry[] = [];
  const loaderData = await loadUrlMappingAdminData(args, { timings });
  return data(loaderData, { headers: serverTimingHeaders(timings) });
}

export async function action(
  args: Route.ActionArgs,
): Promise<UrlMappingAdminActionData> {
  return runUrlMappingAdminAction(args);
}

export { UrlMappingAdminView, validateUrlMappingMutationOrigin };

export default function UrlMappingAdminRoute({
  loaderData,
}: Route.ComponentProps) {
  return <UrlMappingAdminView loaderData={loaderData} />;
}
