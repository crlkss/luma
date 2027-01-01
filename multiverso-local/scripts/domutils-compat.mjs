// css-select 5 and cheerio-select expect isTag to be re-exported by domutils.
// domutils 4 keeps the patched traversal implementation but removed that re-export.
export * from "../node_modules/domutils/dist/index.js";
export {isTag} from "domhandler";
