export function decideMigrations(env: Record<string, string | undefined>): {
  run: boolean;
  reason: string;
};
export function shouldRunMigrations(env: Record<string, string | undefined>): boolean;
