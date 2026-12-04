import clsx from "clsx";
import React from "react";
import { NavLink } from "react-router";

const linkBaseClass: string =
  "cursor-pointer whitespace-nowrap rounded-md border px-3 py-1.5 text-sm font-medium transition-colors";
const inactiveLinkClass: string =
  "border-border bg-background text-foreground hover:bg-accent hover:text-accent-foreground";
const activeLinkClass: string =
  "border-primary bg-primary text-primary-foreground shadow-sm";
const pendingLinkClass: string = "opacity-70 ring-2 ring-primary/30";

interface DashboardNavLinkClassArgs {
  isActive: boolean;
  isPending: boolean;
}

interface DashboardNavDestination {
  end?: boolean;
  label: string;
  to: string;
}

const analyticsDestinations: ReadonlyArray<DashboardNavDestination> = [
  { label: "Revenue", to: "/", end: true },
  { label: "Attribution", to: "/attribution" },
  { label: "Unit demand", to: "/unit-demand" },
];

const operationsDestinations: ReadonlyArray<DashboardNavDestination> = [
  { label: "URL mappings", to: "/admin/url-mappings" },
  { label: "Intelligems", to: "/admin/intelligems-url-tests" },
];

function dashboardNavLinkClass({
  isActive,
  isPending,
}: DashboardNavLinkClassArgs): string {
  return clsx(linkBaseClass, {
    [activeLinkClass]: isActive,
    [inactiveLinkClass]: !isActive,
    [pendingLinkClass]: isPending,
  });
}

function DashboardNavGroup({
  destinations,
  id,
  label,
}: {
  destinations: ReadonlyArray<DashboardNavDestination>;
  id: string;
  label: string;
}): React.ReactElement {
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-1"
    >
      <span
        id={id}
        className="px-1 text-[0.6875rem] font-semibold tracking-wider text-muted-foreground uppercase"
      >
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {destinations.map((destination: DashboardNavDestination) => (
          <NavLink
            key={destination.to}
            to={destination.to}
            end={destination.end === true}
            className={dashboardNavLinkClass}
          >
            {destination.label}
          </NavLink>
        ))}
      </div>
    </div>
  );
}

export function DashboardNav() {
  return (
    <nav
      aria-label="Primary"
      className="mb-6 flex flex-wrap items-start gap-x-5 gap-y-3"
    >
      <DashboardNavGroup
        id="dashboard-nav-analytics"
        label="Analytics"
        destinations={analyticsDestinations}
      />
      <DashboardNavGroup
        id="dashboard-nav-operations"
        label="Operations"
        destinations={operationsDestinations}
      />
    </nav>
  );
}
