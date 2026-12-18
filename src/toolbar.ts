import type { Sheet } from "./sheet";

// Use the selected page's own coordinates. A range may also contain rectangles
// for hidden columns, or start above the viewport in scrolling mode.
export function placeToolbar(pop: HTMLElement, stage: HTMLElement, sheet: Sheet, range: Range) {
  const frame = sheet.frame.getBoundingClientRect();
  const area = stage.getBoundingClientRect();
  const visible = Array.from(range.getClientRects()).filter(
    (r) =>
      r.width > 0 &&
      r.height > 0 &&
      r.bottom > 0 &&
      r.right > 0 &&
      r.left < frame.width &&
      r.top < frame.height,
  );
  if (!visible.length || !sheet.frame.isConnected) {
    pop.hidden = true;
    return;
  }
  const first = visible[0];
  const last = visible[visible.length - 1];
  const width = pop.offsetWidth,
    height = pop.offsetHeight;
  const above = frame.top - area.top + first.top - height - 9;
  const below = frame.top - area.top + last.bottom + 9;
  const maxY = stage.clientHeight - height - 4;
  const top = above >= 4 ? above : below <= maxY ? below : maxY;
  const anchor = above >= 4 ? first : last;
  const x = frame.left - area.left + anchor.left + (anchor.width - width) / 2;
  pop.style.left = Math.max(6, Math.min(stage.clientWidth - width - 6, x)) + "px";
  pop.style.top = Math.max(4, top) + "px";
}

export function keyboardToolbar(pop: HTMLElement, close: () => void) {
  pop.onkeydown = (event) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const buttons = Array.from(pop.querySelectorAll("button")).filter(
      (b) => !b.disabled && b.offsetWidth,
    );
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0 && event.key !== "Escape") return;
    let next: number;
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      case "Home":
        next = 0;
        break;
      case "End":
        next = buttons.length - 1;
        break;
      case "ArrowUp":
      case "ArrowLeft":
        next = (index + buttons.length - 1) % buttons.length;
        break;
      case "ArrowDown":
      case "ArrowRight":
        next = (index + 1) % buttons.length;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    buttons[next].focus();
  };
}
