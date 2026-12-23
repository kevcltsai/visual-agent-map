import { Menu } from "obsidian";

/** One thing to do about a tag. `off`: why it cannot run now. */
export interface TagStep {
  title: string;
  icon: string;
  run: () => void;
  hint?: string;
  off?: string | null;
}

/** What a press on a tag opens: why the tag is there, and below it what to do about it. */
export function openTagMenu(at: HTMLElement, why: string, steps: readonly TagStep[]): void {
  const menu = new Menu();
  menu.addItem(item => item.setTitle(why).setIsLabel(true));
  for (const step of steps)
    menu.addItem(item => {
      item
        .setTitle(step.off || step.hint ? `${step.title}（${step.off || step.hint}）` : step.title)
        .setIcon(step.icon);
      if (step.off) item.setDisabled(true);
      else item.onClick(step.run);
    });
  const box = at.getBoundingClientRect();
  menu.showAtPosition({ x: box.left, y: box.bottom });
}

/** Makes a drawn tag open its menu, without the press reaching the card below it. */
export function pressable(tag: HTMLElement, open: (at: HTMLElement) => void): void {
  for (const type of ["pointerdown", "keydown", "dblclick"])
    tag.addEventListener(type, event => event.stopPropagation());
  tag.addEventListener("click", event => {
    event.stopPropagation();
    open(tag);
  });
}
