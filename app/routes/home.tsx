import { data } from "react-router";
import type { UNSAFE_DataWithResponseInit } from "react-router";
import {
  privateNoStoreHeaders,
  serverTimingHeaders,
  type ServerTimingEntry,
} from "~/lib/routing/server-timing.server";
import type { Route } from "./+types/home";
import { AmazonRevenueDashboardView } from "./home/components/AmazonRevenueDashboardView/AmazonRevenueDashboardView";
import { loadAmazonRevenueDashboardData } from "./home.loader.server";
import type { AmazonRevenueLoaderData } from "./home.types";

export function meta(_: Route.MetaArgs): Array<{ title: string }> {
  return [{ title: "Amazon Revenue Dashboard" }];
}

export function headers({
  loaderHeaders,
}: Route.HeadersArgs): Record<string, string> {
  return privateNoStoreHeaders(loaderHeaders);
}

export async function loader(
  _: Route.LoaderArgs,
): Promise<UNSAFE_DataWithResponseInit<AmazonRevenueLoaderData>> {
  const timings: ServerTimingEntry[] = [];
  const loaderData = await loadAmazonRevenueDashboardData({ timings });
  return data(loaderData, { headers: serverTimingHeaders(timings) });
}

export default function AmazonRevenueDashboard({
  loaderData,
}: Route.ComponentProps) {
  return <AmazonRevenueDashboardView loaderData={loaderData} />;
}

export { AmazonRevenueDashboardView };
