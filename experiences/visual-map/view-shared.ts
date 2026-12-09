import { type Repository } from "../../repository";

export interface Action {
  undo: (scope?: Repository) => Promise<void>;
  redo: (scope?: Repository) => Promise<void>;
  label?: string;
}
