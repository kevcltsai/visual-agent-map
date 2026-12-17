import { prepareStep, renderTemplate, type PreparedStep, type StepDefinition } from "../../step-runner";
import { type ImageCandidate } from "../../image-candidates";
import { MAX_PICTURE_SLOTS, type PictureSlot } from "../../picture-slots";
import { imageSearchStep, parseImageCandidates, type ImageSearchInput } from "../image-search/step";
import template from "./prompt.md";

export interface PictureSearchInput {
  query: string;
  slots: readonly PictureSlot[];
}

/** One search for all the pictures a researched note asked for; each candidate says which picture it is for. */
export const pictureSearchStep: StepDefinition<PictureSearchInput, ImageCandidate[]> = {
  id: "research-image.slots",
  version: 1,
  render: ({ query, slots }) =>
    renderTemplate(template, {
      query: JSON.stringify(query),
      slots: JSON.stringify(slots.map((slot, i) => ({ slot: i + 1, want: slot.want })))
    }),
  parse: raw => parseImageCandidates(raw, MAX_PICTURE_SLOTS * 3)
};

/** The prepared image search: by the note's picture slots when it has them, else by the query alone. */
export const prepareImageSearch = (
  query: string,
  slots?: readonly PictureSlot[],
  request?: string
): PreparedStep<ImageSearchInput, ImageCandidate[]> =>
  slots?.length ? prepareStep(pictureSearchStep, { query, slots }) : prepareStep(imageSearchStep, { query, request });
