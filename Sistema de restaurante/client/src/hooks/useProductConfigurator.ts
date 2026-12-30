import { CartItem, useCart } from "@/contexts/CartContext";
import { useCartDiscount } from "@/hooks/useCartDiscount";
import type { MenuProduct } from "@/lib/menuTypes";
import { useEffect, useState } from "react";

/** Quantidade, adicionais, observação e valor de um produto sendo montado. Usado na janela da equipe e na do cliente. */
export function useProductConfigurator(product: MenuProduct | null, editingItem?: CartItem | null) {
  const { items, addItem, updateItem } = useCart();
  const { discountOf } = useCartDiscount(items);
  const [quantity, setQuantity] = useState(1); const [selected, setSelected] = useState<number[]>([]); const [note, setNote] = useState("");
  useEffect(() => { if (product) { setQuantity(editingItem?.quantity ?? 1); setSelected(editingItem?.addons.map(addon => addon.id) ?? []); setNote(editingItem?.note ?? ""); } }, [product, editingItem]);
  const groups = product?.addonGroups ?? [];
  const invalid = groups.some(group => { const count = selected.filter(id => group.options.some(option => option.id === id)).length; return count < group.minSelections || count > group.maxSelections; });
  const toggle = (optionId: number, group: MenuProduct["addonGroups"][number]) => { setSelected(current => { if (current.includes(optionId)) return current.filter(id => id !== optionId); const currentInGroup = current.filter(id => group.options.some(option => option.id === id)); if (group.maxSelections === 1) return [...current.filter(id => !group.options.some(option => option.id === id)), optionId]; return currentInGroup.length >= group.maxSelections ? current : [...current, optionId]; }); };
  const chosen = groups.flatMap(group => group.options.filter(option => selected.includes(option.id)).map(option => ({ id: option.id, groupId: group.id, groupName: group.name, name: option.name, priceCents: option.priceCents })));
  const unit = (product?.priceCents ?? 0) + chosen.reduce((sum, addon) => sum + addon.priceCents, 0);
  // Valor real que esta linha acrescenta à sacola: descontada a promoção que ela ativa (ou desfaz).
  const others = items.filter(item => item.id !== editingItem?.id);
  const candidate = product ? [{ id: "novo", productId: product.id, name: product.name, basePriceCents: product.priceCents, quantity, addons: chosen } as CartItem] : [];
  const payable = unit * quantity - (discountOf([...others, ...candidate]) - discountOf(others));
  const save = () => {
    if (!product) return;
    const item = { productId: product.id, name: product.name, imageUrl: product.imageUrl, basePriceCents: product.priceCents, quantity, note: note.trim() || undefined, addons: chosen };
    if (editingItem) updateItem(editingItem.id, item); else addItem(item);
  };
  return { quantity, setQuantity, selected, toggle, note, setNote, invalid, payable, save };
}
