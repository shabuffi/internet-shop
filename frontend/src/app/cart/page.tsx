"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useCart, type CartItem } from "@/context/CartContext";
import { getCartStock } from "@/lib/api";
import { formatPrice } from "@/lib/format";
import { MIN_ORDER_AMOUNT } from "@/lib/site";
import { IconArrowDown, IconCart, IconMinus, IconPlus, IconTrash } from "@/components/icons";
import NoPhoto from "@/components/NoPhoto";
import ChestnyZnakBadge from "@/components/ChestnyZnakBadge";
import ChestnyZnakNotice from "@/components/ChestnyZnakNotice";
import QtyField from "@/components/QtyField";
import StockWarningHint from "@/components/StockWarningHint";
import { productImageUrl } from "@/lib/productImage";
import SaveLayer from "@/components/SaveLayer";

type StockCheck = { key: string; stock: Record<string, number> | null };

export default function CartPage() {
  const router = useRouter();
  const { items, totalItems, removeItem, updateQuantity, clearCart } = useCart();
  const stockKey = JSON.stringify(items.map((item) => item.id));
  const [stockCheck, setStockCheck] = useState<StockCheck | null>(null);
  const [retry, setRetry] = useState(0);
  const [checkoutKey, setCheckoutKey] = useState<string | null>(null);
  const [dismissedUnavailableKey, setDismissedUnavailableKey] = useState<string | null>(null);
  const [unavailableOpen, setUnavailableOpen] = useState(true);
  const checkingForCheckout = checkoutKey === stockKey;

  useEffect(() => {
    const productIds: string[] = JSON.parse(stockKey);
    if (productIds.length === 0) return;

    const controller = new AbortController();
    let checking = false;
    async function refreshStock() {
      if (checking) return;
      checking = true;
      try {
        const stock = await getCartStock(productIds, controller.signal);
        if (!controller.signal.aborted) setStockCheck({ key: stockKey, stock });
      } catch {
        if (!controller.signal.aborted) setStockCheck({ key: stockKey, stock: null });
      } finally {
        checking = false;
      }
    }

    void refreshStock();
    const refreshVisible = () => {
      if (document.visibilityState === "visible") void refreshStock();
    };
    const interval = window.setInterval(refreshVisible, 30_000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [stockKey, retry, checkingForCheckout]);

  const currentCheck = stockCheck?.key === stockKey ? stockCheck : null;
  const stock = currentCheck?.stock;
  const isInStock = (item: CartItem) => (stock?.[item.id] ?? 0) > 0;
  const availableItems = stock ? items.filter(isInStock) : items;
  const unavailableItems = stock ? items.filter((item) => !isInStock(item)) : [];
  const hasUnavailable = unavailableItems.length > 0;
  const unavailableKey = JSON.stringify(unavailableItems.map((item) => item.id));
  const showUnavailableNotice = hasUnavailable && dismissedUnavailableKey !== unavailableKey;
  const availableQuantity = availableItems.reduce((sum, item) => sum + item.quantity, 0);
  const totalAmount = availableItems.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0);
  const belowMin = totalAmount < MIN_ORDER_AMOUNT;
  const checkoutBlocked = !stock || hasUnavailable || belowMin;
  // Уведомление о маркировке — только если в корзине есть хоть один маркированный товар.
  const markedCount = availableItems.filter((i) => i.chestnyZnak).length;

  useEffect(() => {
    if (checkoutKey === null || (checkingForCheckout && !currentCheck)) return;
    setCheckoutKey(null);
    if (checkingForCheckout && !checkoutBlocked) router.push("/checkout");
  }, [checkoutKey, checkingForCheckout, currentCheck, checkoutBlocked, router]);

  if (items.length === 0) {
    return (
      <div className="container">
        <div className="empty">
          <div className="empty__icon"><IconCart width="1em" height="1em" /></div>
          <h3>В корзине пока пусто</h3>
          <p>Загляните в каталог — там есть на что посмотреть.</p>
          <Link href="/catalog" className="btn btn--primary">Перейти в каталог</Link>
        </div>
      </div>
    );
  }

  function renderItem(item: CartItem, unavailable = false) {
    const availableStock = stock?.[item.id];
    const over = availableStock !== undefined && item.quantity > availableStock;
    return (
      <div className={unavailable ? "lineitem lineitem--unavailable" : "lineitem"} key={item.id}>
        <Link href={`/products/${item.id}`} className="lineitem__media">
          <div className="photo" style={{ position: "relative" }}>
            <NoPhoto style={{ position: "absolute", inset: 0 }} />
            <img src={productImageUrl(item.id, "thumb")} alt={item.name}
              style={{ position: "relative", zIndex: 1 }}
              onError={(e) => { e.currentTarget.style.display = "none"; }} />
            <SaveLayer src={productImageUrl(item.id, "thumb_save")} alt={item.name} />
          </div>
        </Link>

        <div>
          <div className="lineitem__name" style={{ display: "flex", alignItems: "flex-start", gap: 7 }}>
            {item.chestnyZnak && <ChestnyZnakBadge variant="icon" size={20} />}
            <span style={{ minWidth: 0 }}>{item.name}</span>
          </div>
          {item.article && <div className="lineitem__sku">Арт. {item.article}</div>}
          <div className="lineitem__controls">
            {!unavailable && (
              <>
                <div className="qty qty--sm">
                  <button onClick={() => updateQuantity(item.id, item.quantity - 1)} disabled={item.quantity <= 1} aria-label="Меньше"><IconMinus /></button>
                  <QtyField value={item.quantity} onCommit={(n) => updateQuantity(item.id, n)} />
                  <button onClick={() => updateQuantity(item.id, item.quantity + 1)} aria-label="Больше"><IconPlus /></button>
                </div>
                <StockWarningHint over={over} />
              </>
            )}
            <button type="button" className="linkbtn" onClick={() => removeItem(item.id)} aria-label={`Удалить: ${item.name}`}>
              <IconTrash width={17} height={17} aria-hidden="true" />
              Удалить
            </button>
          </div>
        </div>

        <div className="lineitem__right">
          <div className="lineitem__price">{formatPrice(Number(item.price) * item.quantity)}</div>
          {!unavailable && item.quantity > 1 && (
            <div className="lineitem__unit-price">{formatPrice(item.price)} / шт.</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="container section" style={{ paddingTop: "var(--s-8)" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "var(--s-4)", flexWrap: "wrap" }}>
        <h1 className="section-title" style={{ marginBottom: 0 }}>
          Корзина <span style={{ color: "var(--graphite)", fontWeight: 400 }}>· {totalItems}</span>
        </h1>
        <button className="linkbtn" onClick={() => { if (confirm("Очистить корзину?")) clearCart(); }}>
          Очистить корзину
        </button>
      </div>
      <div style={{ height: "var(--s-6)" }} />

      <div className="cart__notices">
        {markedCount > 0 && <ChestnyZnakNotice variant="cart" count={markedCount} />}
        {showUnavailableNotice && (
          <div className="cart__stock-notice">
            <div className="cart__stock-copy" id="cart-unavailable-message" role="status">
              <strong>В корзине есть товары, которых сейчас нет в наличии · {unavailableItems.length}</strong>
              <p>Удалите их, чтобы оформить заказ, или дождитесь поступления.</p>
            </div>
            <a className="btn btn--outline cart__stock-jump" href="#cart-unavailable"
              onClick={() => setUnavailableOpen(true)}>
              Показать товары <IconArrowDown width={16} height={16} />
            </a>
            <button type="button" className="cart__stock-close" aria-label="Скрыть уведомление о наличии"
              onClick={() => setDismissedUnavailableKey(unavailableKey)}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
        )}
      </div>

      <div className="cart">
        <div className="cart__list">
          {availableItems.map((item) => renderItem(item))}
          {hasUnavailable && (
            <section id="cart-unavailable" className="cart__unavailable" aria-labelledby="cart-unavailable-title" tabIndex={-1}>
              <h2 id="cart-unavailable-title">
                <button type="button" className="cart__unavailable-toggle" aria-expanded={unavailableOpen}
                  aria-controls="cart-unavailable-items" onClick={() => setUnavailableOpen((open) => !open)}>
                  <span>Нет в наличии <span className="cart__unavailable-count">· {unavailableItems.length}</span></span>
                  <span className="cart__unavailable-chevron" aria-hidden="true" />
                </button>
              </h2>
              <div id="cart-unavailable-items" className="cart__unavailable-items" hidden={!unavailableOpen}>
                {unavailableItems.map((item) => renderItem(item, true))}
              </div>
            </section>
          )}
        </div>

        <aside className="summary">
          <h3>Итого</h3>
          <div className="summary__row"><span>Товары ({availableQuantity})</span><b>{formatPrice(totalAmount)}</b></div>
          <div className="summary__row"><span>Доставка</span><b>Бесплатно</b></div>
          <div className="summary__total"><span>К оплате</span><b>{formatPrice(totalAmount)}</b></div>
          <div id="cart-checkout-status" role="status">
            {hasUnavailable && !showUnavailableNotice && (
              <p className="cart__stock-status">Удалите товары, которых нет в наличии, чтобы оформить заказ.</p>
            )}
            {!currentCheck && <p className="cart__stock-status">Проверяем наличие товаров…</p>}
            {currentCheck?.stock === null && (
              <p className="cart__stock-status">
                Не удалось проверить наличие товаров.{" "}
                <button type="button" className="linkbtn" onClick={() => {
                  setStockCheck(null);
                  setRetry((attempt) => attempt + 1);
                }}>Повторить</button>
              </p>
            )}
            {stock && availableItems.length > 0 && belowMin && (
              <p className="form-error" style={{ marginTop: "var(--s-4)" }}>
                Минимальная сумма заказа — {formatPrice(MIN_ORDER_AMOUNT)}.
                Добавьте товаров ещё на {formatPrice(MIN_ORDER_AMOUNT - totalAmount)}.
              </p>
            )}
          </div>
          <button type="button" className="btn btn--cta btn--lg btn--block"
            disabled={checkoutBlocked || checkingForCheckout}
            aria-describedby={showUnavailableNotice ? "cart-unavailable-message cart-checkout-status" : "cart-checkout-status"}
            style={{ marginTop: "var(--s-4)" }}
            onClick={() => {
              setStockCheck(null);
              setCheckoutKey(stockKey);
            }}>
            Оформить заказ
          </button>
          <Link href="/catalog" className="btn btn--ghost btn--block" style={{ marginTop: "var(--s-3)", justifyContent: "center" }}>
            Продолжить покупки
          </Link>
        </aside>
      </div>
    </div>
  );
}
