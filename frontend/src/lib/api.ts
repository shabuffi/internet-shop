import type { Product, ProductListResponse, Category, PromoCategory } from "@/types/product";
import { cleanProductName, cleanCategoryName, isChestnyZnak } from "@/lib/format";

// Чистим отображаемые имена в одной точке — на границе API, чтобы префиксы
// (код склада в товаре, числовой код в категории) исчезли везде: плитка, список,
// карточка товара и корзина (она сохраняет имя при добавлении). Админка ходит
// через adminFetch и видит «сырые» имена МойСклад — это намеренно.
function cleanCategory<T extends { name: string } | null>(c: T): T {
  return c ? { ...c, name: cleanCategoryName(c.name) } : c;
}
function cleanProduct(p: Product): Product {
  // Флаг «Честный знак» определяем по СЫРОМУ имени (до очистки префикса).
  return {
    ...p,
    chestnyZnak: isChestnyZnak(p.name),
    name: cleanProductName(p.name),
    category: cleanCategory(p.category),
  };
}

// Внутри Docker-сети frontend обращается к backend по имени сервиса.
// Снаружи (браузер) — через localhost:8000.
const API_BASE =
  typeof window === "undefined"
    ? "http://backend:8000/api/v1"   // server-side (SSR/RSC)
    : "/api/v1";                      // client-side (через nginx)


// Таймаут на серверные запросы к backend: без него зависший fetch (медленный
// бэкенд во время ночного обмена МойСклад, моргнувшая сеть) ждёт вечно. Под
// постоянным трафиком ботов такие подвисшие SSR-запросы накапливаются и в итоге
// вешают весь Next.js-сервер (healthcheck падает → nginx отдаёт 504).
const SERVER_FETCH_TIMEOUT_MS = 8000;

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string>) };
  // По умолчанию для гостей кешируем на 60с (цена общая, +10%).
  let cacheOpt: RequestInit = { next: { revalidate: 60 } };

  if (typeof window === "undefined") {
    // SSR: пробрасываем куку покупателя в backend, чтобы цены пришли персональные.
    // Если покупатель вошёл — НЕ кешируем (иначе его цена «утечёт» другим).
    const { cookies } = await import("next/headers");
    const token = (await cookies()).get("customer_token")?.value;
    if (token) {
      headers["cookie"] = `customer_token=${token}`;
      cacheOpt = { cache: "no-store" };
    }
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(SERVER_FETCH_TIMEOUT_MS),
    ...cacheOpt,
  });
  if (!res.ok) throw new Error(`API error ${res.status}: ${path}`);
  return res.json();
}

export async function getProducts(params?: {
  page?: number;
  page_size?: number;
  search?: string;
  category_id?: string;
  exclude_category_id?: string;   // всё, КРОМЕ этих категорий («в других категориях»)
  sort?: string;          // name | price_asc | price_desc
  with_photo?: boolean;   // только товары с фото
  featured?: string;      // slug активной промо-категории (hot / novinki / special / …)
}): Promise<ProductListResponse> {
  const query = new URLSearchParams();
  if (params?.page) query.set("page", String(params.page));
  if (params?.page_size) query.set("page_size", String(params.page_size));
  if (params?.search) query.set("search", params.search);
  if (params?.category_id) query.set("category_id", params.category_id);
  if (params?.exclude_category_id) query.set("exclude_category_id", params.exclude_category_id);
  if (params?.sort) query.set("sort", params.sort);
  if (params?.with_photo) query.set("with_photo", "1");
  if (params?.featured) query.set("featured", params.featured);
  const qs = query.toString();
  const res = await apiFetch<ProductListResponse>(`/products${qs ? `?${qs}` : ""}`);
  return { ...res, items: res.items.map(cleanProduct) };
}

export async function getProduct(id: string): Promise<Product> {
  return cleanProduct(await apiFetch<Product>(`/products/${id}`));
}

export async function getCartStock(productIds: string[], signal: AbortSignal): Promise<Record<string, number>> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const timeout = setTimeout(abort, SERVER_FETCH_TIMEOUT_MS);
  try {
    const requests = [];
    for (let offset = 0; offset < productIds.length; offset += 500) {
      const batch = productIds.slice(offset, offset + 500);
      requests.push(fetch("/api/v1/products/cart-stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product_ids: batch }),
        cache: "no-store",
        signal: controller.signal,
      }).then(async (response) => {
        if (!response.ok) throw new Error(`Cart stock API error ${response.status}`);
        return await response.json() as Record<string, number>;
      }));
    }
    return Object.assign({}, ...await Promise.all(requests));
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
    abort();
  }
}

export async function getCategories(): Promise<Category[]> {
  const cats = await apiFetch<Category[]>("/products/categories");
  return cats.map((c) => ({ ...c, name: cleanCategoryName(c.name) }));
}

/** Активные промо-категории для витрины (меню, ленты главной, страницы разделов). */
export async function getPromoCategories(): Promise<PromoCategory[]> {
  return apiFetch<PromoCategory[]>("/promo-categories");
}

/** Один слот блока «Топ категорий» главной (уже резолвлен для витрины). */
export interface TopCategory {
  category_id: string;
  name: string;
  icon: string | null;   // имя файла своей иконки в media_storage; null — плитка без картинки
}

/** Заполненные слоты «Топ категорий» в порядке слотов (пустые/битые бэкенд не отдаёт). */
export async function getTopCategories(): Promise<TopCategory[]> {
  const cats = await apiFetch<TopCategory[]>("/products/top-categories");
  return cats.map((c) => ({ ...c, name: cleanCategoryName(c.name) }));
}

/** Одна активная промо-категория по слагу (или null). */
export async function getPromoCategory(slug: string): Promise<PromoCategory | null> {
  const cats = await getPromoCategories();
  return cats.find((c) => c.slug === slug) ?? null;
}

export interface StoreInfo {
  shop_name: string; contact_phone: string; contact_email: string; contact_hours: string;
  company_legal_name: string; company_inn: string; company_ogrn: string; warehouse_address: string;
  warehouse_coords?: string;
  delivery_info: string;
  has_logo?: boolean;
  // Чат с менеджером
  chat_mode?: string; // off | button | vk_widget
  chat_enabled?: boolean; chat_service?: string; chat_value?: string; chat_label?: string;
  chat_vk_api_id?: string; chat_vk_group_id?: string;
  // Соцсети
  social_vk?: string; social_telegram?: string; social_whatsapp?: string; social_instagram?: string;
  // SEO
  seo_title?: string; seo_description?: string; seo_og_title?: string; seo_og_description?: string;
  seo_robots_index?: boolean;
  seo_yandex_verification?: string; seo_google_verification?: string;
  // Тема
  theme_primary?: string;
  // Баннеры слайдера (в каталоге) — редактируется в dev-настройках
  banners_enabled?: boolean;
  home_banners?: string;
  // Логотипы брендов для слайдера на главной (JSON-массив [{id, image}])
  brands?: string;
  // Показ остатка: true — «N шт.», false — только «В наличии» (по умолчанию true)
  show_stock_qty?: boolean;
  // Единый поиск: true — поиск только на «Каталоге» (по умолчанию), false — своя строка на каждой странице
  unified_search?: boolean;
  // Источник блока «Топ категорий» на главной: true — новая система из админки (по умолчанию),
  // false — старые встроенные (захардкоженные) плитки.
  top_categories_admin?: boolean;
}

export async function getStoreInfo(): Promise<StoreInfo> {
  return apiFetch<StoreInfo>("/admin/store-info");
}
