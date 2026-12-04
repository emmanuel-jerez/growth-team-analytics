import { data } from "react-router";
import type { UNSAFE_DataWithResponseInit } from "react-router";

import {
  privateNoStoreHeaders,
  serverTimingHeaders,
  type ServerTimingEntry,
} from "~/lib/routing/server-timing.server";
import type { Route } from "./+types/protected.unit-demand";
import { UnitDemandDashboardView } from "./protected.unit-demand/components/UnitDemandDashboardView/UnitDemandDashboardView";
import { runUnitDemandForecastAction } from "./protected.unit-demand.action.server";
import { loadUnitDemandDashboardData } from "./protected.unit-demand.loader.server";
import type {
  UnitDemandDashboardLoaderData,
  UnitDemandForecastActionData,
} from "./protected.unit-demand.types";

export function meta(_: Route.MetaArgs): Array<{ title: string }> {
  return [{ title: "Unit Demand Dashboard" }];
}

export function headers({
  loaderHeaders,
}: Route.HeadersArgs): Record<string, string> {
  return privateNoStoreHeaders(loaderHeaders);
}

export async function loader(
  args: Route.LoaderArgs,
): Promise<UNSAFE_DataWithResponseInit<UnitDemandDashboardLoaderData>> {
  const timings: ServerTimingEntry[] = [];
  const loaderData = await loadUnitDemandDashboardData(args, { timings });
  return data(loaderData, { headers: serverTimingHeaders(timings) });
}

export async function action(
  args: Route.ActionArgs,
): Promise<UnitDemandForecastActionData> {
  return runUnitDemandForecastAction(args);
}

export { UnitDemandDashboardView };

export default function UnitDemandDashboardRoute({
  loaderData,
}: Route.ComponentProps) {
  return <UnitDemandDashboardView loaderData={loaderData} />;
}
