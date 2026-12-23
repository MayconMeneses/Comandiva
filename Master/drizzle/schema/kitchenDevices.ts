import { bigint, index, int, mysqlEnum, mysqlTable, varchar } from "drizzle-orm/mysql-core";

/**
 * Código que a TV mostra. O restaurante vem da chave de API de quem pediu, então um código nunca serve para outra loja.
 * Só o HMAC do código fica gravado. "Expirado" não é um estado gravado: é `pending` com `expiresAt` no passado.
 */
export const kitchenPairingRequests = mysqlTable("kitchen_pairing_requests", {
  id: int("id").autoincrement().primaryKey(),
  restaurantId: int("restaurantId").notNull(),
  codeHash: varchar("codeHash", { length: 64 }).notNull().unique(),
  status: mysqlEnum("status", ["pending", "approved", "rejected", "cancelled"]).default("pending").notNull(),
  deviceInfo: varchar("deviceInfo", { length: 200 }),
  deviceId: int("deviceId"),
  expiresAt: bigint("expiresAt", { mode: "number", unsigned: true }).notNull(),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number", unsigned: true }).notNull(),
}, table => [
  index("kitchen_pairing_restaurant_status_idx").on(table.restaurantId, table.status),
  index("kitchen_pairing_expires_idx").on(table.expiresAt),
]);

/** Aparelho autorizado. A credencial fica só no restaurante; aqui ficam o cadastro e a revogação. */
export const kitchenDevices = mysqlTable("kitchen_devices", {
  id: int("id").autoincrement().primaryKey(),
  restaurantId: int("restaurantId").notNull(),
  name: varchar("name", { length: 60 }).notNull(),
  station: varchar("station", { length: 60 }),
  deviceInfo: varchar("deviceInfo", { length: 200 }),
  pairedAt: bigint("pairedAt", { mode: "number", unsigned: true }).notNull(),
  pairedByAdminId: int("pairedByAdminId").notNull(),
  lastSeenAt: bigint("lastSeenAt", { mode: "number", unsigned: true }),
  revokedAt: bigint("revokedAt", { mode: "number", unsigned: true }),
  /** Desvinculado: além de revogado, sai da lista. O histórico continua na auditoria. */
  unlinkedAt: bigint("unlinkedAt", { mode: "number", unsigned: true }),
  updatedAt: bigint("updatedAt", { mode: "number", unsigned: true }).notNull(),
}, table => [
  index("kitchen_devices_restaurant_idx").on(table.restaurantId, table.unlinkedAt),
]);
