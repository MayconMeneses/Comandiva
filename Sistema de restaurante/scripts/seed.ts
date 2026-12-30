import { eq } from "drizzle-orm";
import { addonGroups, addonOptions, categories, products, restaurantSettings, users } from "../drizzle/schema";
import { createRestaurantAccessAccount, getDb, getUserByOpenId, listRestaurantAccessAccounts } from "../server/db";
import { ENV } from "../server/_core/env";

const now = Date.now();

async function createCategory(name: string, description: string, sortOrder: number) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const result = await db.insert(categories).values({ name, description, sortOrder, active: true, createdAt: now, updatedAt: now });
  return Number(result[0].insertId);
}

async function createProduct(input: {
  categoryId: number;
  name: string;
  description: string;
  imageUrl?: string;
  priceCents: number;
  featured?: boolean;
  sortOrder: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const result = await db.insert(products).values({
    ...input,
    available: true,
    preparationMinutes: 20,
    featured: input.featured ?? false,
    createdAt: now,
    updatedAt: now,
  });
  return Number(result[0].insertId);
}

async function createAddonGroup(productId: number, name: string, minSelections: number, maxSelections: number, sortOrder: number) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const result = await db.insert(addonGroups).values({
    productId,
    name,
    required: minSelections > 0,
    minSelections,
    maxSelections,
    sortOrder,
    active: true,
    createdAt: now,
    updatedAt: now,
  });
  return Number(result[0].insertId);
}

async function createAddonOptions(groupId: number, options: Array<{ name: string; priceCents: number }>) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  for (let index = 0; index < options.length; index += 1) {
    const option = options[index];
    await db.insert(addonOptions).values({
      groupId,
      name: option.name,
      priceCents: option.priceCents,
      available: true,
      sortOrder: index,
      createdAt: now,
      updatedAt: now,
    });
  }
}

// Senha que vem escrita em config/env.example: quem lê o repositório a conhece.
const EXAMPLE_ADMIN_PASSWORD = "troque-por-uma-senha-forte";

// Roda em todo boot, separado do cardápio: se um seed anterior gravou as
// configurações e parou antes do administrador, ele é criado agora.
async function ensureAdmin() {
  await createInitialAdmin();
  // Separado da criação: marcar o principal não precisa de senha no .env.
  await linkPrimaryAdmin();
}

async function createInitialAdmin() {
  const bootstrapName = ENV.bootstrapAdminName.trim();
  const bootstrapUsername = ENV.bootstrapAdminUsername.trim().toLowerCase();
  const bootstrapPassword = ENV.bootstrapAdminPassword;
  if (!bootstrapName || !bootstrapUsername || !bootstrapPassword) {
    console.warn("BOOTSTRAP_ADMIN_* incompleto: nenhum administrador inicial será criado.");
    return;
  }
  const accounts = await listRestaurantAccessAccounts();
  // Só cria quando não há administrador nenhum: não recria uma conta removida de propósito.
  if (accounts.some(account => account.role === "admin")) return;
  if (accounts.some(account => account.username === bootstrapUsername)) {
    console.warn(`Não há administrador, e o usuário "${bootstrapUsername}" já é de outra conta. Troque BOOTSTRAP_ADMIN_USERNAME no .env.`);
    return;
  }
  if (ENV.isProduction && bootstrapPassword.trim() === EXAMPLE_ADMIN_PASSWORD) {
    throw new Error("BOOTSTRAP_ADMIN_PASSWORD ainda é a senha de exemplo do env.example. Defina uma senha própria no .env e suba de novo.");
  }
  await createRestaurantAccessAccount({ name: bootstrapName, username: bootstrapUsername, password: bootstrapPassword, role: "admin" });
  console.info(`Administrador local inicial criado: ${bootstrapUsername}`);
}

// A proteção da conta principal (server/db/users.ts) a reconhece pelo openId de
// PRIMARY_ADMIN_OPEN_ID. Contas nascem com openId aleatório, então o
// administrador do .env precisa receber esse valor, inclusive em instalação antiga.
async function linkPrimaryAdmin() {
  const openId = ENV.primaryAdminOpenId;
  const username = ENV.bootstrapAdminUsername.trim().toLowerCase();
  const warnUnmarked = (reason: string) => console.warn(`Nenhuma conta marcada como administrador principal: ${reason}.`);
  if (!openId || openId.length > 64) return warnUnmarked("defina PRIMARY_ADMIN_OPEN_ID (até 64 caracteres) no .env");
  const accounts = await listRestaurantAccessAccounts();
  const activeAdmins = accounts.filter(item => item.role === "admin" && item.active);
  if (activeAdmins.some(item => item.isOwner)) return;
  if (await getUserByOpenId(openId)) return warnUnmarked("o PRIMARY_ADMIN_OPEN_ID já é de um usuário que não é um administrador ativo");
  const account = activeAdmins.find(item => item.username === username);
  if (!account) return warnUnmarked("BOOTSTRAP_ADMIN_USERNAME não é o usuário de um administrador ativo");
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ openId }).where(eq(users.id, account.userId));
  console.info(`Conta "${username}" marcada como administrador principal (se estava logada, entre de novo).`);
}

async function seed() {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  await ensureAdmin();
  const [existing] = await db.select().from(restaurantSettings).limit(1);
  if (existing) {
    console.info("Seed já aplicado; nenhum dado foi alterado.");
    return;
  }

  await db.insert(restaurantSettings).values({
    storeName: "Comandiva",
    shortDescription: "Hambúrgueres artesanais, pizzas e porções para aproveitar o melhor da noite.",
    phone: "85999999999",
    address: "Rua do Mercado, 120 — Centro",
    deliveryFeeCents: 700,
    minimumOrderCents: 1500,
    estimatedDeliveryMin: 30,
    estimatedDeliveryMax: 50,
    isAcceptingOrders: true,
    openingHours: "Hoje, 18h às 23h",
    createdAt: now,
    updatedAt: now,
  });

  const burgers = await createCategory("Hambúrgueres", "Artesanais, feitos na brasa e preparados na hora.", 1);
  const pizzas = await createCategory("Pizzas", "Massa de fermentação lenta, ingredientes selecionados.", 2);
  const portions = await createCategory("Porções", "Para dividir — ou não.", 3);
  const drinks = await createCategory("Bebidas", "Geladas para acompanhar.", 4);
  const desserts = await createCategory("Sobremesas", "Um final intenso e memorável.", 5);

  const pxBacon = await createProduct({ categoryId: burgers, name: "Bacon da Casa", description: "Blend bovino de 160g, cheddar cremoso, bacon crocante, picles e molho da casa.", imageUrl: "/assets/pubx/hero-brand-burger-v2.jpg", priceCents: 3990, featured: true, sortOrder: 1 });
  await createProduct({ categoryId: burgers, name: "Duplo da Casa", description: "Dois blends de 120g, queijo prato, cebola caramelizada e maionese defumada.", imageUrl: "/assets/pubx/hero-brand-burger-v2.jpg", priceCents: 4590, featured: true, sortOrder: 2 });
  await createProduct({ categoryId: burgers, name: "Veggie Brasa", description: "Burger vegetal, queijo, cogumelos grelhados, rúcula e aioli de limão.", priceCents: 3590, sortOrder: 3 });
  await createProduct({ categoryId: pizzas, name: "Marguerita", description: "Molho de tomate, mozzarella, manjericão fresco e azeite extravirgem. 8 fatias.", imageUrl: "/assets/pubx/promo-pizza-tradicional.jpg", priceCents: 5490, featured: true, sortOrder: 1 });
  await createProduct({ categoryId: pizzas, name: "Calabresa Artesanal", description: "Calabresa artesanal, cebola roxa, mozzarella e orégano. 8 fatias.", priceCents: 5790, sortOrder: 2 });
  await createProduct({ categoryId: portions, name: "Fritas da Casa", description: "Batatas rústicas, páprica defumada e maionese de ervas.", imageUrl: "/assets/pubx/hero-brand-burger-v2.jpg", priceCents: 1890, sortOrder: 1 });
  await createProduct({ categoryId: portions, name: "Croquetes de Costela", description: "Seis croquetes cremosos de costela bovina com barbecue artesanal.", priceCents: 2490, sortOrder: 2 });
  await createProduct({ categoryId: drinks, name: "Coca-Cola 350ml", description: "Lata gelada.", priceCents: 700, sortOrder: 1 });
  await createProduct({ categoryId: drinks, name: "Guaraná Zero 350ml", description: "Lata gelada, sem açúcar.", priceCents: 700, sortOrder: 2 });
  await createProduct({ categoryId: desserts, name: "Brownie Intenso", description: "Chocolate 70%, calda quente e uma colher de creme gelado.", priceCents: 1490, sortOrder: 1 });

  const burgerExtras = await createAddonGroup(pxBacon, "Deixe do seu jeito", 0, 3, 1);
  await createAddonOptions(burgerExtras, [
    { name: "Bacon extra", priceCents: 500 },
    { name: "Queijo extra", priceCents: 350 },
    { name: "Cebola crispy", priceCents: 250 },
  ]);
  const burgerPoint = await createAddonGroup(pxBacon, "Ponto da carne", 1, 1, 2);
  await createAddonOptions(burgerPoint, [
    { name: "Ao ponto", priceCents: 0 },
    { name: "Bem passada", priceCents: 0 },
  ]);

  console.info("Seed do cardápio concluído.");
}

seed()
  .then(() => process.exit(0))
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
