import { sleep } from "eve/tools/sleep";

/** Durable workflow sleep (does not hold an application runtime open; new messages interrupt early). */
export default sleep;
