// Entry of the ebook reader. Must not import viewer/main.ts, reading.ts, layouts/* or map-*: the ebook file carries no map
// code. Types come from the plugin side by `import type` only.
import { startEbook } from "./main";

startEbook(document);
