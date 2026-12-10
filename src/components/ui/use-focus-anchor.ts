import { useCallback, useLayoutEffect, useRef } from "react";
import { scrollParent } from "@/components/ui/textarea";

/**
 * 選んでいる入力欄を、画面上の同じ位置に保つ。
 * 上に何かが出る・伸びる変更の直前に keep() を呼ぶと、その描画の後でスクロールを補正する。
 * （iOS Safari にはスクロールアンカーがなく、Chrome でも入力欄の高さの測り直しで効かないことがある）
 */
export function useFocusAnchor() {
  const anchor = useRef<{ element: HTMLElement; top: number; at: number } | null>(null);
  useLayoutEffect(() => {
    const saved = anchor.current;
    if (!saved) return;
    anchor.current = null;
    const { element, top, at } = saved;
    // 描画が起きなかった keep() の古い位置で、後の無関係な描画を動かさない。
    if (performance.now() - at > 500) return;
    if (!element.isConnected || document.activeElement !== element) return;
    const delta = element.getBoundingClientRect().top - top;
    const scroller = scrollParent(element);
    if (scroller && Math.abs(delta) >= 1) scroller.scrollTop += delta;
  });
  return useCallback(() => {
    if (typeof document === "undefined") return;
    const element = document.activeElement;
    if (!(element instanceof HTMLElement) || element === document.body) return;
    anchor.current = { element, top: element.getBoundingClientRect().top, at: performance.now() };
  }, []);
}
