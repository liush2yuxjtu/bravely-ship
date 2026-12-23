import { webSearch } from "eve/tools/web_search";

/** Built-in provider-managed web search configuration (Parallel fallback). */
export default webSearch({ provider: "parallel" });
