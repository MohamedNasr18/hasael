export declare const TEST_DATABASE_MARKER: string;
export declare const UNCONFIGURED_DATABASE_URL: string;

export declare class TestDatabaseGuardError extends Error {}

export interface TestDatabaseOptions {
  /** Suite-specific database name prefix, e.g. `hasael_farm_test_`. */
  prefix: string;
  /** Defaults to server/.env DATABASE_URL plus HASAEL_PROTECTED_DATABASE_URLS. */
  protectedUrls?: string[];
  /** Test seam replacing the live marker query. */
  query?: (sql: string) => Promise<{ name: string; marker: string | null }>;
}

export declare function readEnvFileDatabaseUrl(
  file?: string,
): string | undefined;
export declare function protectedDatabaseUrls(options?: {
  envFile?: string;
  extra?: string;
}): string[];
export declare function checkTestDatabaseUrl(
  raw: string | undefined,
  options: Omit<TestDatabaseOptions, 'query'>,
): { host: string; loopback: boolean; port: string; database: string };
export declare function verifyTestDatabase(
  raw: string | undefined,
  options: TestDatabaseOptions,
): Promise<string>;
export declare function requireTestDatabase(
  variable: string,
  options: TestDatabaseOptions,
): Promise<string>;
