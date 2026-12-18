import { bigint, boolean, mysqlTable, varchar } from "drizzle-orm/mysql-core";

/**
 * Configuração de cada sistema atendido pelo Master (Comandiva, Tecnocel...). A lista de chaves válidas fica em
 * shared/systems.ts; aqui ficam só os caminhos que o Master usa na instância de cada sistema.
 */
export const systems = mysqlTable("systems", {
  key: varchar("key", { length: 32 }).primaryKey(),
  name: varchar("name", { length: 80 }).notNull(),
  active: boolean("active").notNull().default(true),
  supportEntryPath: varchar("supportEntryPath", { length: 120 }).notNull().default("/suporte/entrar"),
  planReturnPath: varchar("planReturnPath", { length: 120 }).notNull().default("/admin/plano"),
  licenseRefreshPath: varchar("licenseRefreshPath", { length: 120 }).notNull().default("/api/webhooks/license-refresh"),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number", unsigned: true }).notNull(),
});

export type SystemRow = typeof systems.$inferSelect;
