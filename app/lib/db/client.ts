import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { getServerEnv } from "../env/env.server";
import * as schema from "./schema";

/**
 * Server-only Drizzle client.
 *
 * Uses the Neon HTTP driver, which works in serverless / edge runtimes on
 * Vercel without persistent connections. Each query is a single HTTPS round
 * trip, so there is no pool to manage. Do not import this module from client
 * components.
 */
export const db = drizzle(neon(getServerEnv().DATABASE_URL), { schema });

export type Database = typeof db;

/**
 * The same schema and dialect as `db`, with the driver left open.
 *
 * Every statement in this repository is built by `drizzle-orm/pg-core`, so
 * anything satisfying this type emits identical SQL and differs only in how it
 * puts that SQL on the wire. `seedDatabase` accepts one so the merge gate can
 * apply the committed seed to a plain Postgres container: the Neon HTTP driver
 * above speaks Neon's SQL-over-HTTP protocol and cannot reach one. Application
 * code should keep taking `Database`; this is for callers that supply their own
 * connection.
 */
export type AnyDriverDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;
