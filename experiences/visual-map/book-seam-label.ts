import { t } from "../../i18n";

/** 接縫需看 on a chapter's card. `press` makes it a button and gives it its menu; without it the label only says why on hover. */
export function drawSeamLabel(header: HTMLElement, press?: (seam: HTMLElement) => void): void {
  const seam = header.createEl(press ? "button" : "span", {
    cls: "vam-status vam-book-state is-seam",
    text: t("ui.book_seam_label"),
    attr: {
      title: t("ui.book_seam_reason"),
      ...(press ? { type: "button", "aria-haspopup": "menu" } : {})
    }
  });
  press?.(seam);
}
