import { renderTemplate } from "../../step-runner";
import disputedEn from "./disputed.en.md";
import disputedZh from "./disputed.zh.md";
import nearEn from "./disputed-near.en.md";
import nearZh from "./disputed-near.zh.md";

/**
 * What counts as disputed in a full research (Kevin 2026-12-25: there, and only there, both sides are looked for). Every step that
 * looks for the two sides says it in these words. `nearCards`: a doubt the cards beside this one raise counts too.
 */
export const disputedText = ({ nearCards }: { nearCards?: boolean }, zh: boolean): string =>
  renderTemplate(zh ? disputedZh : disputedEn, { near: nearCards ? (zh ? nearZh : nearEn).trimEnd() : "" }).trimEnd();
