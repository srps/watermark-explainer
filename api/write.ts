import { waitUntil } from "@vercel/functions";
import { createLiveWriter } from "../server/live.ts";

const { handle } = createLiveWriter(waitUntil);

export default { fetch: handle };
