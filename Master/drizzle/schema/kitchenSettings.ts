import { bigint, boolean, int, mysqlEnum, mysqlTable, varchar } from "drizzle-orm/mysql-core";
import { KITCHEN_MODES } from "../../shared/kitchenTv";

/** Autorização da TV da cozinha e modalidade, por restaurante. Sem linha = não autorizado, só impressora. */
export const restaurantKitchenSettings = mysqlTable("restaurant_kitchen_settings", {
  restaurantId: int("restaurantId").primaryKey(),
  tvAuthorized: boolean("tvAuthorized").notNull().default(false),
  /** Autorizado mesmo com um plano que não inclui a cozinha: exige justificativa. */
  isException: boolean("isException").notNull().default(false),
  justification: varchar("justification", { length: 500 }),
  mode: mysqlEnum("mode", KITCHEN_MODES).notNull().default("PRINT"),
  authorizedAt: bigint("authorizedAt", { mode: "number", unsigned: true }),
  authorizedByAdminId: int("authorizedByAdminId"),
  updatedAt: bigint("updatedAt", { mode: "number", unsigned: true }).notNull(),
});
